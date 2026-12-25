import {
  createPublicClient,
  createWalletClient,
  custom,
  http,
  formatEther,
  formatUnits,
  getAddress,
  parseAbi,
  decodeEventLog,
  encodeFunctionData,
} from "viem";
import { base } from "viem/chains";
import { publicActionsL2 } from "viem/op-stack";
import { PUBLIC_CONFIG } from "../../config/public.js";
import { sessionState } from "../game/state.js";
import { canonicalChainId, walletErrorCode } from "../wallet/network.js";
import {
  SWAP_CHAIN_ID,
  BASE_USDC,
  UNIVERSAL_ROUTER,
  SLIPPAGE_PERCENT,
  PERMIT2,
  ETH_TO_USDC,
  USDC_TO_ETH,
  pair,
  permitTypedData,
  sameAddress,
  swapAmount,
  remainingForSwap,
  uint,
  routerDeadlineAllowed,
  REVIEW_WINDOW_MS,
} from "../../domain/swap/policy.js";
import {
  withSwapBuilderCode,
  swapGasEstimateRequest,
} from "../../domain/swap/attribution.js";

const $ = (id) => document.getElementById(id);
const abi = parseAbi([
  "function balanceOf(address account) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
]);
const permitAbi = parseAbi([
  "function allowance(address owner, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)",
]);
const PENDING_KEY = "blueking-swap-pending-v2";
let direction = ETH_TO_USDC,
  pendingDirection = ETH_TO_USDC,
  pendingKind = "swap";
const market = () => pair(direction);
const inputBalance = () =>
  balances ? (market().nativeInput ? balances.eth : balances.usdc) : 0n;
const enoughInput = (value) =>
  !!balances &&
  value > 0n &&
  (market().nativeInput
    ? value < balances.eth
    : value <= balances.usdc && balances.eth > 0n);
const approvalNeeded = (value) =>
  !market().nativeInput && !!balances && value > balances.allowance;
let hooks,
  initialized = false;
let quote = null,
  prepared = null,
  pendingHash = null,
  pendingAddress = null,
  completed = false;
let balances = null,
  lastFee = 0n,
  revision = 0,
  timer,
  quoteAbort,
  busy = false,
  quoting = false;
const dialog = () => $("swapDialog");
const connected = () => !!sessionState.wallet && !!sessionState.provider;
const onBase = () => sessionState.walletChain === "0x2105";
const blocked = () => !!hooks?.blocked();
// Display-only shortening: calculations, reviews, and MAX keep exact units.
function compactDecimal(exact, places) {
  const [whole, fraction = ""] = exact.split(".");
  if (fraction.length <= places) return exact;
  const visible = fraction.slice(0, places);
  if (whole === "0" && /^0+$/.test(visible))
    return "<0." + "0".repeat(places - 1) + "1";
  return whole + "." + visible + "…";
}
function renderBalance(id, units, decimals, symbol) {
  const el = $(id);
  const exact = units === null ? "—" : formatUnits(units, decimals);
  el.textContent = compactDecimal(exact, 6) + " " + symbol;
  el.title = exact + " " + symbol;
}
const readerForBase = () =>
  createPublicClient({
    chain: base,
    transport: http(PUBLIC_CONFIG.mainnet.rpcUrl, {
      retryCount: 0,
      timeout: 12_000,
    }),
  }).extend(publicActionsL2());
const action = () => $("swapAction");

function notice(message = "", error = false) {
  const box = $("swapNotice");
  box.hidden = !message;
  box.textContent = message;
  box.dataset.error = String(error);
}

function displayBalance() {
  const p = market();
  renderBalance(
    "swapEthBalance",
    balances ? inputBalance() : null,
    p.inDecimals,
    p.inSymbol
  );
  renderBalance(
    "swapUsdcBalance",
    balances ? (p.nativeInput ? balances.usdc : balances.eth) : null,
    p.outDecimals,
    p.outSymbol
  );
}
function displayPair() {
  const p = market();
  $("swapInputSymbol").textContent = p.inSymbol;
  $("swapOutputSymbol").textContent = p.outSymbol;
  $("swapInputIcon").textContent = p.nativeInput ? "♦" : "$";
  $("swapOutputIcon").textContent = p.nativeInput ? "$" : "♦";
  $("swapInputIcon").className = p.nativeInput
    ? "swap-token-eth"
    : "swap-token-usdc";
  $("swapOutputIcon").className = p.nativeInput
    ? "swap-token-usdc"
    : "swap-token-eth";
  $("swapAmount").setAttribute("aria-label", p.inSymbol + " amount");
  $("swapOutputNote").textContent = p.nativeInput
    ? "Native USDC on Base"
    : "Native ETH on Base";
  $("swapHelp").textContent = p.nativeInput
    ? "Keep ETH for gas. USDC goes directly to your wallet."
    : "Keep ETH for gas. A limited USDC approval and signature may be required.";
  displayBalance();
}

function clearQuote() {
  clearTimeout(timer);
  quoteAbort?.abort();
  quoteAbort = null;
  revision++;
  quote = null;
  prepared = null;
  quoting = false;
  $("swapOutput").textContent = "—";
  $("swapOutput").removeAttribute("title");
  $("swapMinimum").textContent = "—";
  $("swapMinimumLabel").textContent = "Minimum received";
  $("swapGas").textContent = "—";
  $("swapExpiry").textContent = "—";
}

function currentInput() {
  try {
    return swapAmount($("swapAmount").value.trim(), direction);
  } catch {
    return null;
  }
}

function render() {
  if (!initialized) return;
  $("swapBtn").disabled = blocked() || busy;
  $("swapBtn").title = blocked()
    ? "Finish or settle the current match before swapping."
    : "Swap ETH and USDC on Base";
  if (!dialog().open) return;
  $("swapWalletStatus").textContent = !connected()
    ? "Not connected"
    : !onBase()
    ? "Switch network"
    : sessionState.wallet.slice(0, 6) + "…" + sessionState.wallet.slice(-4);
  $("swapWalletStatus").dataset.state = !connected()
    ? "disconnected"
    : !onBase()
    ? "wrong-network"
    : "connected";
  action().dataset.busy = String(busy || quoting);
  action().setAttribute("aria-busy", String(busy || quoting));
  const value = currentInput();
  $("swapAmount").disabled = busy || !!pendingHash || !!prepared;
  $("swapMax").disabled =
    busy || !!pendingHash || !!prepared || !balances || !onBase();
  $("swapReverse").disabled = busy || !!pendingHash || !!prepared;
  $("swapClose").disabled = busy;
  $("swapBack").disabled = busy;
  action().disabled = false;

  if (busy) {
    action().disabled = true;
    return;
  }
  if (pendingHash) {
    action().textContent = completed
      ? pendingKind === "approval"
        ? "Continue"
        : "Done"
      : "Check transaction";
    return;
  }
  if (blocked()) {
    action().textContent = "Finish current match";
    action().disabled = true;
  } else if (!connected()) action().textContent = "Connect wallet";
  else if (!onBase()) action().textContent = "Switch to Base";
  else if (prepared) {
    action().textContent =
      Date.now() < prepared.until ? "Confirm in wallet" : "Refresh quote";
  } else if (!value) {
    action().textContent = "Enter amount";
    action().disabled = true;
  } else if (!balances) {
    action().textContent = "Refresh balances";
  } else if (
    !enoughInput(value) ||
    (quote &&
      (market().nativeInput ? value : 0n) + uint(quote.gasWei) >= balances.eth)
  ) {
    action().textContent = market().nativeInput
      ? "Insufficient ETH (including gas)"
      : value > balances.usdc
      ? "Insufficient USDC"
      : "Insufficient ETH for gas";
    action().disabled = true;
  } else if (approvalNeeded(value)) {
    action().textContent = "Approve USDC";
  } else if (quoting) {
    action().textContent = "Getting quote…";
    action().disabled = true;
  } else if (quote && Date.now() < quote.expiresAt) {
    action().textContent = quote.permitData
      ? "Authorize USDC & review"
      : "Review swap";
  } else action().textContent = "Get quote";
}

function showForm() {
  $("swapForm").hidden = false;
  $("swapReview").hidden = true;
  $("swapExplorer").hidden = true;
  $("swapExplorer").removeAttribute("href");
}

function showReview(p) {
  $("swapForm").hidden = true;
  $("swapReview").hidden = false;
  $("swapBack").hidden = false;
  $("swapReviewTitle").textContent = "Review swap";
  const m = pair(p.direction);
  $("swapReviewDetails").textContent =
    "Pay " +
    formatUnits(p.amount, m.inDecimals) +
    " " +
    m.inSymbol +
    " · Receive about " +
    formatUnits(uint(p.quote.expectedWei), m.outDecimals) +
    " " +
    m.outSymbol +
    ".";
  $("swapReviewWallet").textContent =
    "Recipient: " + p.address + " (Base Mainnet)";
  $("swapReviewGas").textContent =
    "Estimated network fee: " +
    formatEther(p.estimatedFee) +
    " ETH. " +
    (p.quote.minimumIsEstimated
      ? "Estimated minimum: "
      : "Minimum received: ") +
    formatUnits(uint(p.quote.minimumWei), m.outDecimals) +
    " " +
    m.outSymbol +
    ". " +
    "On-chain deadline: " +
    new Date(p.routerDeadline * 1000).toLocaleTimeString() +
    " (local time).";
  notice(
    "Review and request wallet confirmation within 30 seconds. A submitted transaction may remain valid until the on-chain deadline."
  );
}

function setBusy(label) {
  busy = true;
  sessionState.swapBusy = true;
  action().textContent = label;
  hooks.render();
  render();
}
function unsetBusy() {
  busy = false;
  sessionState.swapBusy = false;
  hooks.render();
  render();
}

async function walletSnapshot() {
  if (!connected()) throw new Error("Connect your wallet first.");
  const provider = sessionState.provider;
  const address = getAddress(sessionState.wallet.toLowerCase());
  const [chain, accounts] = await Promise.all([
    provider.request({ method: "eth_chainId" }),
    provider.request({ method: "eth_accounts" }),
  ]);
  if (
    provider !== sessionState.provider ||
    !sameAddress(address, sessionState.wallet) ||
    !sameAddress(accounts?.[0], address) ||
    canonicalChainId(chain) !== "0x2105"
  )
    throw new Error(
      "Wallet account or network changed. Switch to Base and refresh."
    );
  return { provider, address };
}

async function refreshBalances() {
  if (!connected() || !onBase()) {
    balances = null;
    displayBalance();
    render();
    return;
  }
  const originalProvider = sessionState.provider,
    originalAddress = sessionState.wallet;
  try {
    const { address, provider } = await walletSnapshot();
    const reader = readerForBase();
    if ((await reader.getChainId()) !== SWAP_CHAIN_ID)
      throw new Error("Incorrect Base RPC network.");
    const [eth, usdc, allowance] = await Promise.all([
      reader.getBalance({ address }),
      reader.readContract({
        address: BASE_USDC,
        abi,
        functionName: "balanceOf",
        args: [address],
      }),
      reader.readContract({
        address: BASE_USDC,
        abi,
        functionName: "allowance",
        args: [address, PERMIT2],
      }),
    ]);
    if (
      provider === sessionState.provider &&
      sameAddress(address, sessionState.wallet) &&
      onBase()
    )
      balances = { eth, usdc, allowance };
  } catch {
    if (
      originalProvider === sessionState.provider &&
      sameAddress(originalAddress, sessionState.wallet) &&
      onBase()
    ) {
      balances = null;
      notice("Unable to read Base balances. Refresh and try again.", true);
    }
  }
  displayBalance();
  render();
}

async function post(path, body, signal) {
  const res = await fetch("/api/swap/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
    credentials: "same-origin",
    signal: signal || AbortSignal.timeout(18_000),
    body: JSON.stringify(body),
  });
  let result;
  try {
    result = await res.json();
  } catch {
    throw new Error("Swap API returned an invalid response.");
  }
  if (!res.ok) throw new Error(result.error || "Swap service unavailable.");
  return result;
}

function scheduleQuote() {
  clearTimeout(timer);
  if (
    dialog().open &&
    !busy &&
    !blocked() &&
    connected() &&
    onBase() &&
    balances &&
    currentInput() &&
    enoughInput(currentInput()) &&
    !approvalNeeded(currentInput())
  )
    timer = setTimeout(loadQuote, 750);
  render();
}

async function loadQuote() {
  if (
    !dialog().open ||
    busy ||
    blocked() ||
    pendingHash ||
    prepared ||
    !balances ||
    !onBase()
  )
    return;
  const amount = currentInput();
  if (!amount || !enoughInput(amount) || approvalNeeded(amount)) return;
  clearQuote();
  const rev = revision,
    selectedDirection = direction;
  quoteAbort = new AbortController();
  const signal = AbortSignal.any([
    quoteAbort.signal,
    AbortSignal.timeout(18_000),
  ]);
  quoting = true;
  notice("");
  render();
  try {
    const { address } = await walletSnapshot();
    const result = await post(
      "quote",
      { address, amountWei: amount.toString(), direction: selectedDirection },
      signal
    );
    if (
      rev !== revision ||
      !dialog().open ||
      !sameAddress(address, sessionState.wallet)
    )
      return;
    if (
      result.chainId !== SWAP_CHAIN_ID ||
      result.direction !== selectedDirection ||
      result.amountWei !== amount.toString() ||
      !sameAddress(result.address, address) ||
      result.slippage !== SLIPPAGE_PERCENT ||
      !Number.isSafeInteger(result.expiresAt) ||
      Date.now() >= result.expiresAt ||
      typeof result.ticket !== "string" ||
      !uint(result.expectedWei) ||
      !uint(result.minimumWei) ||
      uint(result.minimumWei) > uint(result.expectedWei) ||
      !uint(result.gasWei)
    )
      throw new Error("Invalid or expired swap quote.");
    if (result.permitData) {
      if (market().nativeInput) throw new Error("Unexpected permit request.");
      permitTypedData(result.permitData, amount);
    }
    quote = result;
    lastFee = uint(result.gasWei);
    const exactOutput = formatUnits(
      uint(result.expectedWei),
      market().outDecimals
    );
    $("swapOutput").textContent = compactDecimal(exactOutput, 10);
    $("swapOutput").title = exactOutput + " " + market().outSymbol;
    $("swapMinimum").textContent =
      formatUnits(uint(result.minimumWei), market().outDecimals) +
      " " +
      market().outSymbol;
    $("swapMinimumLabel").textContent = result.minimumIsEstimated
      ? "Minimum (estimated)"
      : "Minimum received";
    $("swapGas").textContent = formatEther(lastFee) + " ETH";
    if ((market().nativeInput ? amount : 0n) + lastFee >= balances.eth)
      notice("Leave enough ETH to pay the network fee.", true);
  } catch (error) {
    if (rev === revision && !signal.aborted)
      notice(error.message || "No swap quote available.", true);
    else if (rev === revision)
      notice("Quote request timed out. Try again.", true);
  } finally {
    if (rev === revision) {
      quoting = false;
      render();
    }
  }
}

function validatePrepared(result, amount, address, selectedDirection) {
  const nativeValue = pair(selectedDirection).nativeInput ? amount : 0n;
  const tx = result?.transaction;
  if (
    tx?.chainId !== SWAP_CHAIN_ID ||
    !sameAddress(tx.to, UNIVERSAL_ROUTER) ||
    !sameAddress(tx.from, address) ||
    tx.value !== nativeValue.toString() ||
    typeof tx.data !== "string" ||
    !/^0x(?:[a-f0-9]{2}){4,}$/i.test(tx.data) ||
    !routerDeadlineAllowed(result.deadline)
  )
    throw new Error("Transaction failed safety checks. No transaction sent.");
  return {
    account: address,
    to: getAddress(tx.to.toLowerCase()),
    value: nativeValue,
    data: tx.data,
  };
}

async function checkCost(reader, tx, apiFee) {
  if ((await reader.getChainId()) !== SWAP_CHAIN_ID)
    throw new Error("Incorrect Base RPC network.");
  // Estimate the exact bytes that Viem will submit, including the builder suffix.
  // RPC gas estimation also fails when the swap would currently revert.
  const estimateRequest = swapGasEstimateRequest(tx);
  const [gas, fees, balance] = await Promise.all([
    reader.estimateGas(estimateRequest),
    reader.estimateFeesPerGas(),
    reader.getBalance({ address: tx.account }),
  ]);
  const l1 = await reader.estimateL1Fee({ ...estimateRequest, gas, ...fees });
  const total = gas * fees.maxFeePerGas + l1;
  const estimatedFee = total > apiFee ? total : apiFee;
  if (balance <= tx.value + estimatedFee)
    throw new Error("Insufficient ETH for swap and network fees.");
  return estimatedFee;
}

async function prepareSwap() {
  if (!quote || Date.now() >= quote.expiresAt) {
    clearQuote();
    await loadQuote();
    return;
  }
  const selected = quote,
    amount = currentInput(),
    rev = revision,
    selectedDirection = direction;
  if (!amount || amount.toString() !== selected.amountWei) return;
  setBusy("Preparing transaction…");
  try {
    const { address, provider } = await walletSnapshot();
    if (!sameAddress(address, selected.address) || blocked())
      throw new Error("Swap is no longer available.");
    let signature;
    if (selectedDirection === USDC_TO_ETH) {
      const reader = readerForBase();
      if ((await reader.getChainId()) !== SWAP_CHAIN_ID)
        throw new Error("Incorrect Base RPC network.");
      const [allowance, permitted, tokenBalance] = await Promise.all([
        reader.readContract({
          address: BASE_USDC,
          abi,
          functionName: "allowance",
          args: [address, PERMIT2],
        }),
        reader.readContract({
          address: PERMIT2,
          abi: permitAbi,
          functionName: "allowance",
          args: [address, BASE_USDC, UNIVERSAL_ROUTER],
        }),
        reader.readContract({
          address: BASE_USDC,
          abi,
          functionName: "balanceOf",
          args: [address],
        }),
      ]);
      if (allowance < amount || tokenBalance < amount)
        throw new Error("USDC approval or balance changed. Refresh.");
      if (selected.permitData) {
        const typed = permitTypedData(selected.permitData, amount);
        if (BigInt(permitted[2]) !== BigInt(typed.message.details.nonce))
          throw new Error("Permit2 nonce changed. Request a new quote.");
        await walletSnapshot();
        if (rev !== revision || blocked() || Date.now() >= selected.expiresAt)
          throw new Error("Quote or wallet changed.");
        action().textContent = "Sign limited USDC authorization…";
        notice(
          "Sign the exact " +
            formatUnits(amount, 6) +
            " USDC Permit2 authorization for Uniswap. No swap transaction is sent yet."
        );
        const wallet = createWalletClient({
          chain: base,
          account: address,
          transport: custom(provider, { retryCount: 0 }),
        });
        signature = await wallet.signTypedData(typed);
      } else if (
        permitted[0] < amount ||
        Number(permitted[1]) <= Math.floor(Date.now() / 1000) + 120
      ) {
        throw new Error(
          "No valid Uniswap Permit2 allowance. Refresh the quote."
        );
      }
    }
    await walletSnapshot();
    if (rev !== revision || blocked() || Date.now() >= selected.expiresAt)
      throw new Error("Quote or wallet changed. Refresh the quote.");
    const result = await post("execute", {
      address,
      amountWei: amount.toString(),
      direction: selectedDirection,
      ticket: selected.ticket,
      ...(signature ? { signature } : {}),
    });
    const tx = withSwapBuilderCode(
      validatePrepared(result, amount, address, selectedDirection),
      PUBLIC_CONFIG.builderCode
    );
    const estimatedFee = await checkCost(
      readerForBase(),
      tx,
      uint(result.gasWei)
    );
    await walletSnapshot();
    if (
      rev !== revision ||
      provider !== sessionState.provider ||
      !sameAddress(address, sessionState.wallet) ||
      blocked()
    )
      throw new Error("Wallet or session changed. Refresh the quote.");
    lastFee = estimatedFee;
    prepared = {
      tx,
      address,
      provider,
      amount,
      direction: selectedDirection,
      quote: selected,
      estimatedFee,
      routerDeadline: result.deadline,
      until: Math.min(
        Date.now() + REVIEW_WINDOW_MS,
        result.deadline * 1000 - 10_000
      ),
    };
    showReview(prepared);
  } catch (error) {
    clearQuote();
    showForm();
    notice(error.message || "Unable to prepare transaction.", true);
  } finally {
    unsetBusy();
  }
}

function storePending(hash, address, kind, selectedDirection) {
  // Best effort: survives a reload in the same browser tab.
  try {
    sessionStorage.setItem(
      PENDING_KEY,
      JSON.stringify({ hash, address, kind, direction: selectedDirection })
    );
  } catch {}
}
function clearPending() {
  try {
    sessionStorage.removeItem(PENDING_KEY);
    sessionStorage.removeItem("blueking-swap-pending-v1");
  } catch {}
}
function restorePending() {
  try {
    const saved = JSON.parse(
      sessionStorage.getItem(PENDING_KEY) ||
        sessionStorage.getItem("blueking-swap-pending-v1") ||
        "null"
    );
    if (
      /^0x[0-9a-f]{64}$/i.test(saved?.hash || "") &&
      sameAddress(saved?.address, saved?.address)
    ) {
      pendingHash = saved.hash;
      pendingAddress = saved.address;
      pendingKind = saved.kind === "approval" ? "approval" : "swap";
      pendingDirection =
        saved.direction === USDC_TO_ETH ? USDC_TO_ETH : ETH_TO_USDC;
      direction = pendingDirection;
    }
  } catch {}
}
function receivedUsdc(receipt, address) {
  let received = 0n;
  for (const log of receipt.logs) {
    if (!sameAddress(log.address, BASE_USDC)) continue;
    try {
      const { eventName, args } = decodeEventLog({
        abi,
        data: log.data,
        topics: log.topics,
      });
      if (eventName === "Transfer") {
        if (sameAddress(args.to, address)) received += args.value;
        if (sameAddress(args.from, address)) received -= args.value;
      }
    } catch {}
  }
  return received;
}
function showPending(hash, status, text) {
  $("swapForm").hidden = true;
  $("swapReview").hidden = false;
  $("swapBack").hidden = true;
  $("swapReviewTitle").textContent = status;
  $("swapReviewDetails").textContent = text;
  $("swapReviewWallet").textContent = "";
  $("swapReviewGas").textContent = "";
  $("swapExplorer").href = "https://basescan.org/tx/" + hash;
  $("swapExplorer").hidden = false;
}
async function waitForSwap(hash) {
  showPending(
    hash,
    "Transaction submitted",
    "Waiting for confirmation on Base. Do not submit a duplicate swap."
  );
  try {
    const receipt = await readerForBase().waitForTransactionReceipt({
      hash,
      confirmations: 1,
      timeout: 60_000,
    });
    completed = true;
    if (receipt.status === "success") {
      if (pendingKind === "approval") {
        showPending(
          hash,
          "USDC approval confirmed",
          "Continue to refresh the allowance and request a new USDC-to-ETH quote. No swap has been submitted."
        );
        notice("Approval confirmed. A separate swap confirmation is required.");
        await refreshBalances();
        return;
      }
      if (pendingDirection === USDC_TO_ETH) {
        showPending(
          hash,
          "Swap transaction confirmed",
          "The transaction succeeded. Check the native ETH received in your wallet or BaseScan; gas reduces the net ETH balance."
        );
        notice(
          "Native ETH receipt amount is not independently measured.",
          false
        );
        await refreshBalances();
        return;
      }
      const received = receivedUsdc(receipt, pendingAddress);
      if (received > 0n) {
        showPending(
          hash,
          "Swap confirmed",
          "Received " + formatUnits(received, 6) + " USDC on Base."
        );
        notice("Swap confirmed on Base.", false);
      } else {
        showPending(
          hash,
          "Transaction confirmed",
          "The transaction succeeded, but a USDC receipt could not be verified. Check BaseScan before trying again."
        );
        notice("USDC transfer not verified.", true);
      }
      await refreshBalances();
    } else {
      showPending(
        hash,
        "Transaction reverted",
        "The transaction reverted. Network fees may still have been charged."
      );
      notice("Transaction did not complete.", true);
    }
  } catch {
    showPending(
      hash,
      "Confirmation pending",
      "Check BaseScan or use Check transaction. Do not submit again while pending."
    );
    notice("Confirmation is not yet available.");
  }
}

async function approveUsdc() {
  const amount = currentInput(),
    rev = revision;
  if (direction !== USDC_TO_ETH || !amount || !enoughInput(amount) || blocked())
    return;
  setBusy("Checking USDC approval…");
  try {
    const { address, provider } = await walletSnapshot();
    const reader = readerForBase();
    if ((await reader.getChainId()) !== SWAP_CHAIN_ID)
      throw new Error("Incorrect Base RPC network.");
    const [allowance, tokenBalance] = await Promise.all([
      reader.readContract({
        address: BASE_USDC,
        abi,
        functionName: "allowance",
        args: [address, PERMIT2],
      }),
      reader.readContract({
        address: BASE_USDC,
        abi,
        functionName: "balanceOf",
        args: [address],
      }),
    ]);
    if (tokenBalance < amount) throw new Error("Insufficient USDC.");
    if (allowance >= amount) {
      await refreshBalances();
      return;
    }
    const tx = withSwapBuilderCode(
      {
        account: address,
        to: BASE_USDC,
        value: 0n,
        data: encodeFunctionData({
          abi,
          functionName: "approve",
          args: [PERMIT2, amount],
        }),
      },
      PUBLIC_CONFIG.builderCode
    );
    const fee = await checkCost(reader, tx, 0n);
    notice(
      "Approve exactly " +
        formatUnits(amount, 6) +
        " USDC for Uniswap Permit2. Estimated approval gas: " +
        formatEther(fee) +
        " ETH. This is not the swap."
    );
    const snapshot = await walletSnapshot();
    if (
      rev !== revision ||
      direction !== USDC_TO_ETH ||
      blocked() ||
      provider !== snapshot.provider ||
      !sameAddress(address, snapshot.address)
    )
      throw new Error("Wallet or amount changed before approval.");
    action().textContent = "Confirm approval in wallet…";
    const wallet = createWalletClient({
      chain: base,
      account: address,
      transport: custom(provider, { retryCount: 0 }),
    });
    const hash = await wallet.sendTransaction({ chain: base, ...tx });
    if (!/^0x[0-9a-f]{64}$/i.test(hash))
      throw new Error(
        "No valid approval hash. Check your wallet before retrying."
      );
    pendingHash = hash;
    pendingAddress = address;
    pendingKind = "approval";
    pendingDirection = direction;
    storePending(hash, address, pendingKind, pendingDirection);
    clearQuote();
    await waitForSwap(hash);
  } catch (error) {
    notice(
      "USDC approval not confirmed. Check your wallet before retrying. " +
        (error.shortMessage || error.message || ""),
      true
    );
  } finally {
    unsetBusy();
  }
}

async function confirmSwap() {
  const p = prepared;
  if (!p) return;
  if (Date.now() >= p.until) {
    prepared = null;
    showForm();
    clearQuote();
    await loadQuote();
    return;
  }
  setBusy("Checking transaction…");
  let sent = false;
  try {
    let snapshot = await walletSnapshot();
    if (
      blocked() ||
      p.provider !== snapshot.provider ||
      !sameAddress(p.address, snapshot.address) ||
      prepared !== p
    )
      throw new Error("Account or network changed. No transaction sent.");
    const reader = readerForBase();
    if (p.direction === USDC_TO_ETH) {
      const [tokenBalance, allowance] = await Promise.all([
        reader.readContract({
          address: BASE_USDC,
          abi,
          functionName: "balanceOf",
          args: [p.address],
        }),
        reader.readContract({
          address: BASE_USDC,
          abi,
          functionName: "allowance",
          args: [p.address, PERMIT2],
        }),
      ]);
      if (tokenBalance < p.amount || allowance < p.amount)
        throw new Error("USDC balance or approval changed.");
    }
    const cost = await checkCost(reader, p.tx, p.estimatedFee);
    if (cost > (p.estimatedFee * 110n) / 100n) {
      p.estimatedFee = cost;
      showReview(p);
      notice("Network fees changed. Review again before confirming.");
      return;
    }
    snapshot = await walletSnapshot();
    if (
      blocked() ||
      prepared !== p ||
      p.provider !== snapshot.provider ||
      !sameAddress(p.address, snapshot.address) ||
      Date.now() >= p.until
    )
      throw new Error("Quote expired or account changed. No transaction sent.");
    action().textContent = "Confirm in your wallet…";
    const wallet = createWalletClient({
      chain: base,
      account: p.address,
      transport: custom(snapshot.provider, { retryCount: 0 }),
    });
    // User signs and broadcasts in their own wallet. BlueKing never holds keys.
    const hash = await wallet.sendTransaction({ chain: base, ...p.tx });
    if (!/^0x[0-9a-f]{64}$/i.test(hash))
      throw new Error(
        "Wallet returned an invalid transaction hash. Check your wallet before retrying."
      );
    sent = true;
    pendingHash = hash;
    pendingAddress = p.address;
    pendingDirection = p.direction;
    pendingKind = "swap";
    storePending(hash, p.address, pendingKind, pendingDirection);
    clearQuote();
    await waitForSwap(hash);
  } catch (error) {
    if (!sent) {
      clearQuote();
      showForm();
      const rejected =
        walletErrorCode(error) === 4001 ||
        error?.name === "UserRejectedRequestError" ||
        error?.walk?.((e) => e.name === "UserRejectedRequestError");
      notice(
        rejected
          ? "Swap cancelled in wallet."
          : "Swap not confirmed. Check your wallet for a pending transaction before retrying. " +
              (error.shortMessage || error.message || ""),
        true
      );
    }
  } finally {
    unsetBusy();
  }
}

async function walletChanged() {
  if (!dialog().open) return;
  clearQuote();
  balances = null;
  displayBalance();
  if (!pendingHash && !busy) {
    showForm();
    notice("Wallet or network changed. Refreshing balances.");
  }
  if (!busy) {
    await refreshBalances();
    scheduleQuote();
  }
  render();
}

function open() {
  if (blocked() || busy) {
    hooks.toast(
      "Finish or settle your current match before swapping.",
      "warning"
    );
    return;
  }
  if (!dialog().open) dialog().showModal();
  displayPair();
  if (pendingHash) {
    showPending(
      pendingHash,
      completed ? "Transaction complete" : "Confirmation pending",
      completed
        ? "Check BaseScan for transaction details."
        : "Check transaction before submitting another swap."
    );
  } else {
    clearQuote();
    showForm();
    notice("");
    refreshBalances().then(scheduleQuote);
  }
  render();
}

export function renderSwapButton() {
  render();
}

export function initSwapUI(options) {
  if (initialized) return;
  hooks = options;
  initialized = true;
  restorePending();
  displayPair();
  $("swapBtn").onclick = open;
  $("swapClose").onclick = () => {
    if (!busy) dialog().close();
  };
  dialog().addEventListener("cancel", (event) => {
    if (busy) event.preventDefault();
  });
  dialog().addEventListener("close", () => {
    clearQuote();
    render();
  });
  $("swapAmount").addEventListener("input", () => {
    clearQuote();
    notice("");
    scheduleQuote();
  });
  $("swapReverse").onclick = () => {
    if (busy || pendingHash || prepared) return;
    direction = direction === ETH_TO_USDC ? USDC_TO_ETH : ETH_TO_USDC;
    $("swapAmount").value = "";
    lastFee = 0n;
    clearQuote();
    displayPair();
    notice("");
    render();
  };
  $("swapMax").onclick = () => {
    if (!balances) return;
    $("swapAmount").value = market().nativeInput
      ? formatEther(remainingForSwap(balances.eth, lastFee))
      : formatUnits(balances.usdc, 6);
    clearQuote();
    notice(
      market().nativeInput
        ? "MAX keeps an ETH reserve for network fees."
        : "MAX selects your USDC balance; ETH is still required for gas."
    );
    scheduleQuote();
  };
  $("swapBack").onclick = () => {
    prepared = null;
    showForm();
    notice("");
    render();
  };
  action().onclick = async () => {
    if (busy) return;
    if (pendingHash) {
      if (completed) {
        const approval = pendingKind === "approval";
        pendingHash = null;
        pendingAddress = null;
        completed = false;
        pendingKind = "swap";
        clearPending();
        clearQuote();
        showForm();
        notice("");
        if (!approval) $("swapAmount").value = "";
        await refreshBalances();
        scheduleQuote();
      } else {
        setBusy("Checking transaction…");
        try {
          await waitForSwap(pendingHash);
        } finally {
          unsetBusy();
        }
      }
      return;
    }
    if (blocked()) return;
    if (!connected()) {
      dialog().close();
      hooks.openWalletModal();
      return;
    }
    if (!onBase()) {
      setBusy("Switching to Base…");
      try {
        const ok = await hooks.requestModeNetwork("mainnet");
        if (!ok) notice("Switch to Base in your wallet and try again.", true);
        else {
          notice("Base Mainnet connected.");
          await refreshBalances();
        }
      } finally {
        unsetBusy();
        scheduleQuote();
      }
      return;
    }
    if (!balances) {
      await refreshBalances();
      scheduleQuote();
      return;
    }
    if (prepared) {
      await confirmSwap();
      return;
    }
    if (approvalNeeded(currentInput() || 0n)) {
      await approveUsdc();
      return;
    }
    if (quote && Date.now() < quote.expiresAt) {
      await prepareSwap();
      return;
    }
    await loadQuote();
  };
  document.addEventListener("blueking:wallet-change", walletChanged);
  setInterval(() => {
    if (!dialog().open) return;
    if (quote) {
      const remaining = Math.max(
        0,
        Math.ceil((quote.expiresAt - Date.now()) / 1000)
      );
      $("swapExpiry").textContent = remaining ? remaining + " sec" : "Expired";
      if (!remaining && !busy && !prepared) {
        clearQuote();
        notice("Quote expired. Request a fresh quote.");
      }
    }
    render();
  }, 1000);
  render();
}
