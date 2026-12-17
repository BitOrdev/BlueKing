import { modeState } from "../../domain/game/modes.js";
import { PUBLIC_CONFIG } from "../../config/public.js";
import { settlementPresentation } from "../game/pawn-motion.js";
import { isSettledMatch } from "./settlement-return.js";
import { ensureWalletNetwork, networkForMode } from "../wallet/network.js";
import { sessionState } from "../game/state.js";
import {
  $,
  assign,
  el,
  enter,
  key,
  leave,
  modal,
  myIndex,
  nickname,
  render,
  request,
  reset,
  returnFromSettledMatch,
  toast,
  updatePrize,
} from "../game/controller.js";
import {
  connecting,
  openWalletModal,
  showWallet,
} from "../wallet/controller.js";
import { reducedMotion } from "../game/board-controller.js";
import { routePage } from "../leaderboard/controller.js";
import MAINNET_REFERENCES from "../../../artifacts/MainnetRuntimeReference.json" with { type: "json" };
const WALLET_MAINNET_REFERENCES = MAINNET_REFERENCES;
import {
  COLORS,
  LABELS,
  ROUTE,
  SAFE,
  LANES,
  BASES,
  paletteFor,
  makePlayer,
  createGame,
  addLog,
  legal,
  routeIndex,
  pawnCoord,
  activePlayer,
  next,
  randomDie,
  roll,
  move,
  autoMove,
  forfeit,
} from "../../domain/game/engine.js";
import {
  TESTNET_ID,
  MAINNET_ID,
  MAINNET_ESCROW,
  MAINNET_TOKEN,
  TESTNET_TOKEN,
  PLATFORM_FEE_WALLET,
  paidMode,
  paymentNetwork,
  PAYMENT_ABI,
  TOKEN_ABI,
  JOIN_TYPES,
  RESULT_TYPES,
  domainFor,
  units,
  walletProof,
  sameWallet,
  MATCH_FEE_BPS,
  POINTS_PER_FEE_USDC,
  POINTS_PER_ENTRY_USDC,
  matchPointAllocation,
  earnedMatchPoints,
} from "../../domain/payments/index.js";
import {
  createPublicClient,
  createWalletClient,
  custom,
  http,
  getAddress,
} from "viem";
import { base, baseSepolia } from "viem/chains";
import { Attribution } from "ox/erc8021";
import { verifyRuntimeCode } from "../../domain/payments/mainnet-verification.js";
import {
  bindMainnetApprovalProof,
  hasVerifiedMainnetHash,
  verifyMainnetApprovalBytecode,
} from "./mainnet-approval-verification.js";

function paidPending() {
  const p = sessionState.room?.payment;
  return (
    !!p &&
    (p.status === "closed" ||
      (sessionState.game?.phase === "finished" &&
        p.status === "awaiting_settlement") ||
      (p.status === "refundable" &&
        p.funded?.some((w) => sameWallet(w, p.wallet)) &&
        !p.refundClaimed))
  );
}
function paidClientFunded() {
  const p = sessionState.room?.payment,
    players = sessionState.game?.players || [],
    funded = p?.funded || [];
  return (
    !!p &&
    players.length === sessionState.game.size &&
    funded.length === sessionState.game.size &&
    new Set(funded.map((x) => x.toLowerCase())).size ===
      sessionState.game.size &&
    players.every(
      (x) => x.funded === true && funded.some((w) => sameWallet(w, x.wallet)),
    )
  );
}
function paidClientReady() {
  return (
    sessionState.game?.phase === "playing" &&
    sessionState.room?.payment?.status === "funded" &&
    paidClientFunded()
  );
}
function updateFundingClock() {
  const p = sessionState.room?.payment,
    time = $("gateTimer");
  if (!p || $("fundingGate").hidden) return;
  const seconds = Math.max(
    0,
    Math.ceil(
      (p.status === "closed"
        ? p.refundAvailableAt || p.joinDeadline
        : p.joinDeadline) -
        Date.now() / 1000,
    ),
  );
  const clock =
    seconds >= 3600
      ? Math.floor(seconds / 3600) +
        "h " +
        String(Math.floor(seconds / 60) % 60).padStart(2, "0") +
        "m"
      : String(Math.floor(seconds / 60)).padStart(2, "0") +
        ":" +
        String(seconds % 60).padStart(2, "0");
  const text =
    p.status === "refundable"
      ? "Closed"
      : seconds === 0
        ? "Checking expiry…"
        : clock;
  if (time.textContent !== text) time.textContent = text;
  time.classList.toggle("urgent", seconds <= 60);
}
function renderFundingGate() {
  const p = sessionState.room?.payment;
  const gate = $("fundingGate");
  const closed =
    sessionState.game?.phase === "cancelled" &&
    ["closed", "refundable"].includes(p?.status);
  const locked =
    !!p &&
    (sessionState.game.phase === "waiting" ||
      (sessionState.game.phase === "playing" && !paidClientReady()) ||
      closed);
  gate.hidden = !locked;
  $("board").classList.toggle("board-locked", locked);
  if (!locked) return;
  const funded = p.funded || [],
    meFunded = funded.some((w) => sameWallet(w, p.wallet)),
    refundable =
      closed && p.status === "refundable" && meFunded && !p.refundClaimed;
  $("gateTitle").textContent = closed
    ? p.refundClaimed
      ? "Refund confirmed"
      : refundable
        ? "Refund available"
        : p.closedReason
          ? "Room closed"
          : "Room expired"
    : meFunded
      ? "Deposit confirmed"
      : "Match locked";
  $("gateDescription").textContent = closed
    ? p.refundClaimed
      ? "Your " +
        p.entry +
        " " +
        paidCurrency(p) +
        " is back in your wallet. Create another room with the same entry amount."
      : refundable
        ? "Your full " +
          p.entry +
          " " +
          paidCurrency(p) +
          " deposit is refundable. Refund it or use the recovered funds in a new room."
        : meFunded
          ? "The room will not start. Your deposit remains recoverable when the contract refund window opens. Keep this room open until you can refund."
          : "No confirmed deposit to refund. You can return to the lobby now."
    : meFunded
      ? "Your deposit is secured. Waiting for every player to confirm."
      : "Pay the entry in " +
        paidCurrency(p) +
        ", or leave without depositing. The board unlocks after all deposits confirm.";
  $("gateCount").textContent =
    funded.length + " / " + sessionState.game.size + " paid";
  $("gateEntry").textContent = p.entry + " " + paidCurrency(p) + " each";
  const progress = $("gateProgress");
  progress.replaceChildren();
  for (let i = 0; i < sessionState.game.size; i++)
    progress.append(el("i", i < funded.length ? "filled" : ""));
  const seats = $("gateSeats");
  seats.replaceChildren();
  for (let i = 0; i < sessionState.game.size; i++) {
    const player = sessionState.game.players[i],
      confirmed =
        !!player &&
        player.funded &&
        funded.some((w) => sameWallet(w, player.wallet));
    const seat = el(
      "div",
      "gate-seat " + (confirmed ? "paid" : player ? "reserved" : "open"),
    );
    seat.append(
      el("span", "gate-seat-icon", confirmed ? "✓" : player ? "…" : "–"),
      el(
        "span",
        "gate-seat-label",
        player ? (i === myIndex() ? "You" : player.name) : "Open seat",
      ),
    );
    seat.title = confirmed
      ? "Deposit confirmed"
      : player
        ? "Deposit pending"
        : "Seat available";
    seats.append(seat);
  }
  const action = $("gateAction");
  action.textContent = sessionState.paymentBusy
    ? sessionState.paymentStep || "Wallet request pending…"
    : closed
      ? refundable
        ? "Refund"
        : meFunded && !p.refundClaimed
          ? "Waiting for refund window"
          : "Return to lobby"
      : meFunded
        ? "Waiting for other deposits"
        : !sessionState.wallet
          ? "Connect wallet"
          : !sameWallet(sessionState.wallet, p.wallet)
            ? "Switch to seat wallet"
            : p.canDeposit
              ? "Approve & deposit " + p.entry + " " + paidCurrency(p)
              : "Refresh deposit status";
  action.disabled =
    sessionState.busy ||
    sessionState.paymentBusy ||
    sessionState.fundingCheckBusy ||
    (closed && meFunded && !p.refundClaimed && !refundable) ||
    (!closed && (meFunded || Date.now() / 1000 >= p.joinDeadline));
  $("gateLeave").hidden = closed || !p.canLeave;
  $("gateLeave").disabled =
    sessionState.busy ||
    sessionState.paymentBusy ||
    sessionState.fundingCheckBusy;
  $("gateReuse").hidden = !(refundable || (closed && p.refundClaimed));
  $("gateReuse").disabled =
    sessionState.busy ||
    sessionState.paymentBusy ||
    sessionState.fundingCheckBusy;
  $("gateReuse").textContent = p.refundClaimed
    ? "Create new room"
    : "Refund & create new room";
  $("gateRefresh").hidden = closed && p.status === "refundable";
  $("gateRefresh").disabled =
    sessionState.fundingCheckBusy || sessionState.paymentBusy;
  $("gateRefresh").textContent = sessionState.fundingCheckBusy
    ? "Checking escrow…"
    : "Refresh deposit status";
  updateFundingClock();
}
async function checkFunding() {
  if (
    !sessionState.room?.payment ||
    sessionState.fundingCheckBusy ||
    sessionState.paymentBusy
  )
    return;
  sessionState.fundingCheckBusy = true;
  render();
  try {
    await refreshPaid();
    if (sessionState.game?.phase === "waiting")
      toast(
        "Escrow checked: " +
          sessionState.room.payment.funded.length +
          " / " +
          sessionState.game.size +
          " deposits confirmed.",
        "info",
      );
  } catch (e) {
    toast(
      e.message || "Could not verify escrow. Match remains locked.",
      "error",
    );
  } finally {
    sessionState.fundingCheckBusy = false;
    render();
  }
}
function gateAction() {
  const p = sessionState.room?.payment;
  if (!p) return;
  if (sessionState.game.phase === "cancelled") {
    if (
      p.status === "refundable" &&
      p.funded?.some((w) => sameWallet(w, p.wallet)) &&
      !p.refundClaimed
    )
      paymentAction("refund");
    else if (!p.funded?.some((w) => sameWallet(w, p.wallet)) || p.refundClaimed)
      reset();
    return;
  }
  if (!sessionState.wallet || !sameWallet(sessionState.wallet, p.wallet)) {
    if (sessionState.wallet)
      toast("Connect the wallet that reserved this seat.", "warning");
    openWalletModal();
    return;
  }
  if (!p.canDeposit) {
    checkFunding();
    return;
  }
  paymentAction("deposit");
}
function paidRoomWallet() {
  return sessionState.room?.payment?.wallet || null;
}
async function loadPaymentConfig() {
  await Promise.all([
    request("/api/testnet/config")
      .then((x) => {
        sessionState.paymentConfig = x;
        render();
      })
      .catch(() => {
        sessionState.paymentConfig = { enabled: false };
        render();
      }),
    request("/api/mainnet/config")
      .then((x) => {
        sessionState.mainnetPaymentConfig = x;
        render();
      })
      .catch(() => {
        sessionState.mainnetPaymentConfig = { enabled: false };
        render();
      }),
  ]);
}
// Wallet checks are independent, read-only diagnostics, never admission/funding evidence.
async function checkWalletMainnet() {
  if (
    !sessionState.provider ||
    !sessionState.wallet ||
    sessionState.walletChain !== MAINNET_ID
  )
    return;
  const active = sessionState.provider,
    account = sessionState.wallet;
  try {
    const reader = createPublicClient({
      chain: base,
      transport: custom(active, { retryCount: 0 }),
    });
    if ((await reader.getChainId()) !== MAINNET_ID)
      throw Error("Wrong wallet chain");
    const net = paymentNetwork("mainnet"),
      read = (functionName) =>
        reader.readContract({
          address: net.escrow,
          abi: PAYMENT_ABI,
          functionName,
        });
    const [code, token, oracle, fee, bps, declared, domain] = await Promise.all(
      [
        reader.getBytecode({ address: net.escrow }),
        read("TOKEN"),
        read("ORACLE"),
        read("FEE_RECIPIENT"),
        read("FEE_BPS"),
        read("CHAIN_ID"),
        read("eip712Domain"),
      ],
    );
    if (
      !sameWallet(token, net.token) ||
      !sameWallet(oracle, sessionState.mainnetPaymentConfig?.oracle) ||
      !sameWallet(fee, PLATFORM_FEE_WALLET) ||
      bps !== BigInt(MATCH_FEE_BPS) ||
      declared !== 8453n ||
      domain[0] !== "0x0f" ||
      domain[1] !== "BlueKing" ||
      domain[2] !== "1" ||
      domain[3] !== 8453n ||
      !sameWallet(domain[4], net.escrow)
    )
      throw Error("Mainnet escrow configuration mismatch");
    verifyRuntimeCode(code, WALLET_MAINNET_REFERENCES, {
      escrow: net.escrow,
      token,
      oracle,
      chainId: MAINNET_ID,
    });
    if (
      sessionState.provider === active &&
      sameWallet(sessionState.wallet, account) &&
      sessionState.walletChain === MAINNET_ID
    )
      sessionState.mainnetWalletCheck = {
        provider: active,
        account,
        text: "Connected wallet: contract verified. Server connection still required for deposits.",
      };
  } catch {
    if (
      sessionState.provider === active &&
      sameWallet(sessionState.wallet, account) &&
      sessionState.walletChain === MAINNET_ID
    )
      sessionState.mainnetWalletCheck = {
        provider: active,
        account,
        text: "Connected wallet could not verify the deployed contract. No funds requested.",
      };
  }
}
async function checkMainnet() {
  if (sessionState.mainnetConnectionBusy) return;
  sessionState.mainnetConnectionBusy = true;
  sessionState.mainnetWalletCheck = null;
  render();
  try {
    sessionState.mainnetPaymentConfig = await request("/api/mainnet/config");
    if (!sessionState.mainnetPaymentConfig.enabled) await checkWalletMainnet();
    toast(
      sessionState.mainnetPaymentConfig.enabled
        ? "Mainnet is available."
        : sessionState.mainnetPaymentConfig.reason || "Mainnet is unavailable.",
      sessionState.mainnetPaymentConfig.enabled ? "success" : "warning",
    );
  } catch {
    await checkWalletMainnet();
    toast("Could not connect to Mainnet. Try again.", "error");
  } finally {
    sessionState.mainnetConnectionBusy = false;
    render();
  }
}
function paymentEnabled(selected = "testnet") {
  return (
    (selected === "mainnet"
      ? !!$("entryLabel") &&
        !!$("mainnetEscrow") &&
        sessionState.mainnetPaymentConfig?.enabled
      : sessionState.paymentConfig?.enabled) === true
  );
}
function paidCurrency(p = sessionState.room?.payment) {
  return paymentNetwork(p ? paidMode(p) : sessionState.mode).currency;
}

async function ensurePaidWallet(expected, selected) {
  const chain = selected === "mainnet" ? base : baseSepolia;
  if (!sessionState.provider || !sessionState.wallet) {
    throw Error("Connect an Ethereum wallet using the top-right button first.");
  }
  const activeProvider = sessionState.provider;
  const result = await ensureWalletNetwork(
    activeProvider,
    selected,
    (step, chain) =>
      toast(
        (step === "add" ? "Add " : "Switch to ") +
          chain.chainName +
          " in your wallet.",
        "info",
      ),
  );
  if (sessionState.provider !== activeProvider || !sessionState.wallet)
    throw Error("Wallet disconnected while switching networks.");
  sessionState.walletChain = result.chainId;
  const accounts = await activeProvider.request({ method: "eth_accounts" });
  const account = accounts[0] ? getAddress(accounts[0]) : null;
  if (!account) throw Error("Wallet is disconnected.");
  if (expected && !sameWallet(expected, account))
    throw Error("Connect the wallet that reserved this seat.");
  sessionState.wallet = account;
  showWallet();
  return {
    account,
    activeProvider,
    reader: createPublicClient({ chain, transport: custom(activeProvider) }),
    writer: createWalletClient({
      chain,
      transport: custom(activeProvider),
      account,
    }),
  };
}
async function paidReservation(priv, code) {
  const selected = sessionState.mode;
  if (!paymentEnabled(selected))
    throw Error("Escrow is awaiting verification and configuration.");
  const { account, writer } = await ensurePaidWallet(null, selected);
  const expires = Math.floor(Date.now() / 1000) + 300;
  const signature = await writer.signMessage({
    account,
    message: walletProof(key, account, expires, selected),
  });
  return request("/api/" + selected + "/match", {
    mode: selected,
    name: nickname(),
    size: sessionState.size,
    entry: sessionState.entry,
    private: priv,
    code,
    wallet: account,
    expires,
    signature,
  });
}
async function mainnetPaymentProof(payment, forDeposit) {
  if (hasVerifiedMainnetHash(payment)) {
    return bindMainnetApprovalProof(payment, null, { forDeposit });
  }
  const verifiedConfig = await request("/api/mainnet/config");
  sessionState.mainnetPaymentConfig = verifiedConfig;
  return bindMainnetApprovalProof(payment, verifiedConfig, { forDeposit });
}
async function verifyEscrowWallet(reader, p) {
  const net = paymentNetwork(paidMode(p));
  if (
    (await reader.getChainId()) !== net.chainId ||
    p.chainId !== net.chainId ||
    !sameWallet(p.token, net.token) ||
    (net.escrow && !sameWallet(p.escrow, net.escrow))
  )
    throw Error("Wrong network or escrow.");
  const read = (functionName) =>
    reader.readContract({ address: p.escrow, abi: PAYMENT_ABI, functionName });
  const [token, oracle, fee, bps] = await Promise.all([
    read("TOKEN"),
    read("ORACLE"),
    read("FEE_RECIPIENT"),
    read("FEE_BPS"),
  ]);
  if (
    !sameWallet(token, net.token) ||
    !sameWallet(oracle, p.oracle) ||
    !sameWallet(fee, PLATFORM_FEE_WALLET) ||
    bps !== BigInt(MATCH_FEE_BPS)
  )
    throw Error("Escrow verification failed. No payment will be sent.");
  if (net.mode === "mainnet") {
    await verifyMainnetApprovalBytecode({
      walletReader: reader,
      fallbackReader: createPublicClient({
        chain: base,
        transport: http(PUBLIC_CONFIG.mainnet.rpcUrl, { timeout: 8000, retryCount: 0 }),
      }),
      payment: p,
      chainId: net.chainId,
    });
  }
}
async function refreshPaid() {
  if (!sessionState.room) return;
  const id = sessionState.room.id;
  const data = await request("/api/room/" + id, {
    action: "payment_sync",
    version: sessionState.room.version,
  });
  if (sessionState.room?.id === id) assign(data);
}
async function paymentAction(action) {
  if (
    sessionState.paymentBusy ||
    sessionState.busy ||
    !sessionState.room?.payment
  )
    return;
  if (!sessionState.wallet || !sessionState.provider) {
    openWalletModal();
    return;
  }
  let p = sessionState.room.payment;
  const roomId = sessionState.room.id,
    matchSize = sessionState.game.size;
  sessionState.paymentBusy = true;
  sessionState.paymentStep = "Checking wallet…";
  render();
  try {
    const selected = paidMode(p),
      net = paymentNetwork(selected);
    const { account, activeProvider, reader, writer } = await ensurePaidWallet(
      action === "settle" ? null : paidRoomWallet(),
      selected,
    );
    // Refresh the room from the trusted server before using any Mainnet approval
    // or settlement data. Never approve using a stale or missing runtime hash.
    if (selected === "mainnet") {
      const fresh = await request("/api/room/" + roomId, {
        action: "payment_sync",
        version: sessionState.room.version,
      });
      if (
        sessionState.room?.id !== roomId ||
        fresh.id !== roomId ||
        fresh.payment?.matchId !== p.matchId ||
        !sameWallet(fresh.payment?.escrow, p.escrow) ||
        paidMode(fresh.payment) !== selected
      ) throw Error("The match or escrow changed. Refresh before sending any payment.");
      assign(fresh);
      p = await mainnetPaymentProof(fresh.payment, action === "deposit");
      if (
        sessionState.room?.id !== roomId ||
        sessionState.room.payment?.matchId !== p.matchId ||
        !sameWallet(sessionState.room.payment?.escrow, p.escrow)
      ) throw Error("The match changed while checking the escrow. No payment will be sent.");
    }
    await verifyEscrowWallet(reader, p);

    const dataSuffix = PUBLIC_CONFIG.builderCode ? Attribution.toDataSuffix({  codes: [PUBLIC_CONFIG.builderCode], }) : undefined;

    const send = async (address, abi, functionName, args) => {
      const { request: tx } = await reader.simulateContract({
        account,
        address,
        abi,
        functionName,
        args,
        dataSuffix,
      });
      // Verify network again immediately before each wallet prompt.
      if (
        sessionState.room?.id !== roomId ||
        sessionState.provider !== activeProvider ||
        !sameWallet(sessionState.wallet, account) ||
        Number(await activeProvider.request({ method: "eth_chainId" })) !==
          net.chainId ||
        !(await activeProvider.request({ method: "eth_accounts" })).some((x) =>
          sameWallet(x, account),
        )
      )
        throw Error(
          "Wallet or chain changed. Switch back to " + net.network + ".",
        );
      sessionState.paymentStep =
        functionName === "approve"
          ? "Approve " + net.currency + " in wallet"
          : functionName === "joinMatch"
            ? "Confirm deposit in wallet"
            : "Confirm in wallet";
      render();
      const hash = await writer.writeContract({
        ...tx,
        dataSuffix,
      });
      sessionState.paymentStep =
        functionName === "approve"
          ? "Confirming token approval…"
          : functionName === "joinMatch"
            ? "Verifying deposit on-chain…"
            : "Confirming transaction…";
      render();
      toast(
        functionName === "approve"
          ? "Token approval submitted. The board stays locked until the deposit confirms."
          : net.network +
              " transaction submitted. Waiting for on-chain confirmation…",
      );
      const receipt = await reader.waitForTransactionReceipt({
        hash,
        confirmations: 2,
        timeout: 120000,
      });
      if (receipt.status !== "success")
        throw Error(net.network + " transaction reverted.");
      return hash;
    };
    if (action === "deposit") {
      if (
        !p.canDeposit ||
        p.status !== "funding" ||
        Math.floor(Date.now() / 1000) >= p.joinDeadline
      )
        throw Error("Funding window has expired or already completed.");
      const amount = units(p.entry);
      const [balance, allowance] = await Promise.all([
        reader.readContract({
          address: net.token,
          abi: TOKEN_ABI,
          functionName: "balanceOf",
          args: [account],
        }),
        reader.readContract({
          address: net.token,
          abi: TOKEN_ABI,
          functionName: "allowance",
          args: [account, p.escrow],
        }),
      ]);
      if (balance < amount)
        throw Error(
          selected === "mainnet"
            ? "Insufficient USDC balance."
            : "Insufficient test USDC. Obtain test tokens from the Circle faucet.",
        );
      if (allowance !== amount) {
        toast(
          "Approve exactly " +
            p.entry +
            " " +
            net.currency +
            " in your wallet.",
        );
        await send(net.token, TOKEN_ABI, "approve", [p.escrow, amount]);
        toast(
          "Token approved; entry has not been deposited yet. Confirm the deposit next.",
          "info",
        );
      }
      // Obtain a signed admission only after approval and immediately before the deposit.
      // No signed admission is issued at reservation time.
      const authorized = await request("/api/room/" + roomId, {
        action: "authorize_deposit",
        version: sessionState.room.version,
      });
      if (
        sessionState.room?.id !== roomId ||
        !authorized.payment?.joinSignature ||
        !authorized.payment.canDeposit
      )
        throw Error("The seat is no longer available. Refresh the room.");
      assign(authorized);
      if (
        sessionState.room?.id !== roomId ||
        sessionState.game.phase !== "waiting" ||
        sessionState.room.payment.status !== "funding"
      )
        throw Error(
          "The room closed before the deposit. No entry has been sent.",
        );
      if (selected === "mainnet") {
        const authorizedPayment = await mainnetPaymentProof(authorized.payment, true);
        if (
          authorizedPayment.matchId !== p.matchId ||
          !sameWallet(authorizedPayment.escrow, p.escrow) ||
          !sameWallet(authorizedPayment.token, p.token) ||
          authorizedPayment.codeHash.toLowerCase() !== p.codeHash.toLowerCase()
        ) throw Error("Mainnet escrow or bytecode hash changed after approval. Deposit blocked.");
        // Approval and entry are separate transactions: check the freshly
        // authorized runtime again before asking the wallet to transfer USDC.
        await verifyEscrowWallet(reader, authorizedPayment);
        p = authorizedPayment;
      } else {
        p = authorized.payment;
      }
      await send(p.escrow, PAYMENT_ABI, "joinMatch", [
        p.matchId,
        matchSize,
        amount,
        BigInt(p.joinDeadline),
        p.joinSignature,
      ]);
      toast(net.network + " deposit confirmed.", "success");
    } else if (action === "settle") {
      if (!p.canSettle || !p.resultSignature)
        throw Error("Settlement authorization is not ready.");
      await send(p.escrow, PAYMENT_ABI, "settleMatch", [
        p.matchId,
        p.winner,
        p.resultSignature,
      ]);
      toast(
        "Settlement confirmed. The contract sent the prize and platform fee.",
        "success",
      );
    } else if (action === "refund") {
      if (
        p.status !== "refundable" ||
        p.refundClaimed ||
        !p.funded?.some((w) => sameWallet(w, p.wallet))
      )
        throw Error("Refund not available.");
      await send(p.escrow, PAYMENT_ABI, "refund", [p.matchId]);
      toast(net.currency + " refund confirmed.", "success");
    }
    await refreshPaid();
    return action === "refund"
      ? sessionState.room?.id === roomId &&
          sessionState.room.payment.refundClaimed
      : true;
  } catch (e) {
    toast(
      e.shortMessage ||
        e.message ||
        "Transaction cancelled or unavailable. Check your wallet.",
      "error",
    );
    try {
      await refreshPaid();
    } catch {}
    return (
      action === "refund" &&
      sessionState.room?.id === roomId &&
      !!sessionState.room.payment.refundClaimed
    );
  } finally {
    sessionState.paymentBusy = false;
    sessionState.paymentStep = "";
    render();
  }
}
function renderSettlement() {
  const p = sessionState.room?.payment,
    view = settlementPresentation(p, sessionState.game?.phase);
  if ($("settlementDialog").open && !view) {
    $("settlementDialog").close();
    return;
  }
  if (!view) return;
  const settled = view.state === "settled",
    expired = view.state === "refundable",
    amount = p.entry * sessionState.game.size,
    fmt = (v) => v.toFixed(2) + " " + paidCurrency(p);
  const winner = sessionState.game.players.find(
    (x) => x.color === sessionState.game.winner,
  );
  const state = $("settlementState");
  state.textContent = view.label;
  state.dataset.state = view.state;
  $("settlementIcon").textContent = settled ? "✓" : expired ? "↺" : "◷";
  $("settlementDetail").textContent =
    view.detail + (settled ? " Returning to the lobby shortly." : "");
  $("settlementWinner").textContent = winner?.name || "Verified winner";
  $("settlementWinnerWallet").textContent = winner?.wallet
    ? winner.wallet.slice(0, 8) + "…" + winner.wallet.slice(-6)
    : "";
  $("settlementPot").textContent = fmt(amount);
  $("settlementPrize").textContent = fmt(amount * 0.95);
  $("settlementFee").textContent = fmt(amount * 0.05);
  $("settlementPrizeLabel").textContent = settled
    ? "Prize paid (95%)"
    : expired
      ? "Original winner’s prize (95%)"
      : "Winner’s prize (95%)";
  $("settlementFeeLabel").textContent = settled
    ? "Fee paid (5%)"
    : expired
      ? "Original platform fee (5%)"
      : "Platform fee (5%)";
  const action = $("settlementSubmit");
  action.hidden = !view.canSubmit;
  action.disabled =
    sessionState.busy ||
    sessionState.paymentBusy ||
    sessionState.fundingCheckBusy;
  action.textContent = sessionState.paymentBusy
    ? sessionState.paymentStep || "Confirming settlement…"
    : !sessionState.wallet || !sessionState.provider
      ? "Connect wallet to settle"
      : "Confirm settlement in wallet";
  $("settlementRefresh").hidden = settled;
  $("settlementRefresh").disabled =
    sessionState.paymentBusy ||
    sessionState.fundingCheckBusy ||
    sessionState.busy;
  $("settlementRefresh").textContent = sessionState.fundingCheckBusy
    ? "Checking escrow…"
    : "Refresh status";
  $("settlementClose").textContent = settled
    ? "Return to lobby"
    : expired
      ? "View refund options"
      : "Done";
  const tx = $("settlementTx");
  tx.hidden = !/^0x[0-9a-fA-F]{64}$/.test(p.txHash || "");
  if (!tx.hidden)
    tx.href = paymentNetwork(paidMode(p)).explorer + "/tx/" + p.txHash;
}
function openMatchSettlement() {
  if (
    !settlementPresentation(
      sessionState.room?.payment,
      sessionState.game?.phase,
    )
  )
    return;
  if ($("modal").open) $("modal").close();
  if ($("resultDialog").open) $("resultDialog").close();
  routePage("play");
  $("settlementNotice").replaceChildren();
  renderSettlement();
  if (!$("settlementDialog").open) $("settlementDialog").showModal();
  if (sessionState.room.payment.status !== "settled") checkFunding();
}
async function submitMatchSettlement() {
  if (
    sessionState.busy ||
    sessionState.paymentBusy ||
    sessionState.fundingCheckBusy ||
    !sessionState.room?.payment ||
    sessionState.game?.phase !== "finished"
  )
    return;
  if (!sessionState.wallet || !sessionState.provider) {
    $("settlementDialog").close();
    openWalletModal();
    return;
  }
  const id = sessionState.room.id;
  sessionState.fundingCheckBusy = true;
  render();
  try {
    await refreshPaid();
  } catch (e) {
    toast(e.message || "Unable to verify settlement. Please retry.", "error");
    return;
  } finally {
    sessionState.fundingCheckBusy = false;
    render();
  }
  if (sessionState.room?.id !== id) return;
  const view = settlementPresentation(
    sessionState.room.payment,
    sessionState.game.phase,
  );
  if (view?.canSubmit) await paymentAction("settle");
  else if (view?.state === "settled")
    toast("Match settlement is already confirmed.", "success");
  else toast("Settlement is not ready. Check the latest status.", "warning");
}
function closeMatchSettlement() {
  if (
    isSettledMatch(sessionState.room, sessionState.game) &&
    !sessionState.busy &&
    !sessionState.paymentBusy &&
    !sessionState.fundingCheckBusy
  ) {
    returnFromSettledMatch();
    return;
  }
  const d = $("settlementDialog");
  if (d.open) d.close();
  if (sessionState.room?.payment) {
    $("paymentCard").scrollIntoView({
      behavior: reducedMotion() ? "instant" : "smooth",
      block: "nearest",
    });
  }
}
function renderPayment() {
  const selected = sessionState.mode === "testnet",
    p = sessionState.room?.payment,
    mainnet = sessionState.mode === "mainnet",
    mainnetReady = paymentEnabled("mainnet");
  for (const button of document.querySelectorAll("#networkMenu [data-mode]")) {
    const active = button.dataset.mode === sessionState.mode;
    button.classList.toggle("selected", active);
    button.setAttribute("aria-checked", String(active));
  }
  const modeLabel = modeState(
      sessionState.mode,
      paymentEnabled(),
      mainnetReady,
    ).label,
    networkSwitch = $("networkSwitch");
  const requiredChain = networkForMode(sessionState.mode),
    wrongChain =
      !!sessionState.wallet &&
      !!requiredChain &&
      sessionState.walletChain !== requiredChain.chainId;
  networkSwitch.dataset.selectedMode = sessionState.mode;
  networkSwitch.dataset.walletMismatch = String(wrongChain);
  networkSwitch.disabled = sessionState.networkSwitchBusy || connecting;
  networkSwitch.setAttribute(
    "aria-busy",
    String(sessionState.networkSwitchBusy),
  );
  networkSwitch.setAttribute(
    "aria-label",
    sessionState.networkSwitchBusy
      ? "Switching to " + networkForMode(sessionState.networkTarget)?.chainName
      : "Game mode: " +
          modeLabel +
          (wrongChain ? ", wallet network not confirmed" : ""),
  );
  networkSwitch.title = wrongChain
    ? "Wallet is not on " +
      requiredChain.chainName +
      ". Select this mode to retry."
    : "Select game mode";
  $("networkModeLabel").textContent = sessionState.networkSwitchBusy
    ? "Switching…"
    : modeLabel;
  $("networkModeIcon").src =
    mainnet || selected ? "/base-mark.png" : "/logo.webp";
  $("walletBtn").disabled =
    sessionState.networkSwitchBusy || connecting || sessionState.paymentBusy;
  $("paidPreview").hidden = !(selected || mainnet);
  $("mainnetPreview").hidden = !mainnet || mainnetReady;
  if ($("mainnetModeLabel"))
    $("mainnetModeLabel").textContent = mainnetReady
      ? "Base · real USDC"
      : "Base · verification pending";
  if ($("mainnetReason"))
    $("mainnetReason").textContent =
      sessionState.mainnetPaymentConfig?.reason ||
      "Connecting to the Base Mainnet escrow.";
  const check = $("checkMainnet"),
    walletStatus = $("mainnetWalletStatus"),
    diag = $("mainnetRpcStatus");
  if (check) {
    check.disabled = sessionState.mainnetConnectionBusy;
    check.textContent = sessionState.mainnetConnectionBusy
      ? "Checking connection…"
      : "Retry connection";
  }
  if (walletStatus) {
    const valid =
      sessionState.mainnetWalletCheck &&
      sessionState.provider === sessionState.mainnetWalletCheck.provider &&
      sameWallet(
        sessionState.wallet,
        sessionState.mainnetWalletCheck.account,
      ) &&
      sessionState.walletChain === MAINNET_ID;
    walletStatus.hidden = !valid;
    walletStatus.textContent = valid
      ? sessionState.mainnetWalletCheck.text
      : "";
  }
  if (diag) {
    const failure = sessionState.mainnetPaymentConfig?.rpcDiagnostic;
    diag.hidden = !failure;
    diag.textContent = failure
      ? Array.isArray(failure.attempts)
        ? failure.attempts
            .map(
              (a) =>
                `${a.endpoint}: ${a.kind}${a.detail !== undefined ? " (" + a.detail + ")" : ""}`,
            )
            .join(" · ")
        : `${failure.method}: ${failure.kind}${failure.detail !== undefined ? " (" + failure.detail + ")" : ""}`
      : "";
  }
  if ($("mainnetEscrow"))
    $("mainnetEscrow").href =
      PUBLIC_CONFIG.mainnet.explorer + "/address/" + MAINNET_ESCROW;
  if ($("mainnetEscrow"))
    $("mainnetEscrow").textContent =
      MAINNET_ESCROW.slice(0, 8) + "…" + MAINNET_ESCROW.slice(-6);
  if ($("entryLabel"))
    $("entryLabel").textContent = mainnet
      ? "Entry amount (real USDC)"
      : "Entry amount (test USDC)";
  if ($("prizeLabel"))
    $("prizeLabel").textContent = mainnet
      ? "Winner’s Mainnet prize"
      : "Winner’s testnet prize";
  if ($("prizeFeeLabel"))
    $("prizeFeeLabel").textContent = mainnet
      ? "5% platform fee · real USDC"
      : "5% platform fee · test tokens only";
  $("testnetStatus").textContent = mainnet
    ? "Base Mainnet · real USDC"
    : paymentEnabled()
      ? "Base Sepolia · test USDC only"
      : "Testnet escrow is unavailable";
  $("paidModeLabel").textContent = paymentEnabled()
    ? "Base Sepolia · test USDC"
    : "Contract not yet configured";
  $("paymentCard").hidden = !p;
  const pill = document.querySelector(".free-pill");
  if (pill) {
    pill.dataset.modeStatus = sessionState.mode;
    pill.replaceChildren(
      el("span", "dot"),
      document.createTextNode(
        mainnet
          ? mainnetReady
            ? "Mainnet · real USDC"
            : "Mainnet · pending verification"
          : selected || p
            ? "Testnet · no real funds"
            : "Free Play",
      ),
    );
  }
  if (!p) {
    $("turnBanner").classList.remove("is-locked");
    renderFundingGate();
    renderSettlement();
    return;
  }
  const now = Math.floor(Date.now() / 1000),
    funded = p.funded || [],
    meFunded = funded.some((w) => sameWallet(w, p.wallet));
  if ($("paymentNetworkLabel"))
    $("paymentNetworkLabel").textContent =
      paidMode(p) === "mainnet"
        ? "BASE MAINNET · REAL USDC"
        : "BASE SEPOLIA · TEST ONLY";
  $("paymentState").textContent =
    p.status === "funding"
      ? "Funding lobby"
      : p.status === "funded"
        ? "Escrow funded"
        : p.status === "awaiting_settlement"
          ? "Winner verified · manual settlement required"
          : p.status === "settled"
            ? "Prize and fee settled"
            : p.status === "refundable"
              ? p.refundClaimed
                ? "Refund confirmed"
                : meFunded
                  ? "Refund available"
                  : "Room closed · no deposit"
              : p.status === "closed"
                ? "Room closed · awaiting refund window"
                : p.status;
  $("paymentPot").textContent =
    (p.entry * sessionState.game.size).toFixed(2) + " " + paidCurrency(p);
  $("paymentPrize").textContent =
    (p.entry * sessionState.game.size * 0.95).toFixed(2) +
    " " +
    paidCurrency(p);
  $("paymentFee").textContent =
    (p.entry * sessionState.game.size * 0.05).toFixed(2) +
    " " +
    paidCurrency(p);
  $("paymentFunding").textContent =
    funded.length + " / " + sessionState.game.size + " deposits confirmed";
  $("paymentProgress").style.width =
    Math.min(100, (100 * funded.length) / sessionState.game.size) + "%";
  $("paymentDeadline").textContent =
    p.status === "funding"
      ? "Funding closes " + new Date(p.joinDeadline * 1000).toLocaleTimeString()
      : p.status === "closed"
        ? "Refund window opens " +
          new Date(
            (p.refundAvailableAt || p.joinDeadline) * 1000,
          ).toLocaleString()
        : p.settleDeadline && p.status !== "settled"
          ? "Settlement deadline " +
            new Date(p.settleDeadline * 1000).toLocaleString()
          : "";
  $("paymentWallet").textContent = p.wallet
    ? p.wallet.slice(0, 8) + "…" + p.wallet.slice(-6)
    : "—";
  $("paymentMatchId").textContent = p.matchId;
  $("depositBtn").hidden = !(
    p.status === "funding" &&
    !meFunded &&
    p.canDeposit &&
    now < p.joinDeadline
  );
  $("depositBtn").disabled =
    sessionState.paymentBusy ||
    sessionState.busy ||
    sessionState.fundingCheckBusy;
  $("depositBtn").textContent = sessionState.paymentBusy
    ? sessionState.paymentStep || "Wallet transaction pending…"
    : !sessionState.wallet
      ? "Connect wallet to deposit"
      : !sameWallet(sessionState.wallet, p.wallet)
        ? "Switch to seat wallet"
        : "Approve & deposit " + p.entry + " " + paidCurrency(p);
  $("checkDepositBtn").hidden =
    !["funding", "closed", "refundable"].includes(p.status) || p.refundClaimed;
  $("checkDepositBtn").disabled =
    sessionState.fundingCheckBusy || sessionState.paymentBusy;
  $("checkDepositBtn").textContent = sessionState.fundingCheckBusy
    ? "Checking escrow…"
    : "Refresh deposit status";
  $("settleBtn").hidden = sessionState.game.phase !== "finished";
  $("settleBtn").disabled =
    sessionState.paymentBusy ||
    sessionState.busy ||
    sessionState.fundingCheckBusy;
  $("settleBtn").textContent = "Match Settlement";
  $("refundBtn").hidden = !(
    p.status === "refundable" &&
    meFunded &&
    !p.refundClaimed
  );
  $("refundBtn").disabled = sessionState.paymentBusy || sessionState.busy;
  $("refundBtn").textContent = sessionState.paymentBusy
    ? sessionState.paymentStep || "Confirming…"
    : "Refund " + p.entry + " " + paidCurrency(p);
  $("reuseBtn").hidden = !(p.status === "refundable" && meFunded);
  $("reuseBtn").disabled =
    sessionState.busy ||
    sessionState.paymentBusy ||
    sessionState.fundingCheckBusy;
  $("reuseBtn").textContent = p.refundClaimed
    ? "Create new room"
    : "Refund & create new room";
  $("paymentHint").textContent =
    p.status === "funding"
      ? meFunded
        ? "Your deposit is confirmed. The match starts when all seats are funded."
        : "Approve the exact entry and deposit. Unfilled matches become refundable at the deadline."
      : p.status === "awaiting_settlement"
        ? "Any participant can open Match Settlement and confirm the transaction in their wallet. Prize and fee remain in escrow until confirmed."
        : p.status === "settled"
          ? "Verified on-chain: pot distributed. Returning to the lobby shortly."
          : p.status === "refundable"
            ? p.refundClaimed
              ? "Your refund was confirmed."
              : meFunded
                ? "Claim your full deposit; no fee is charged."
                : "No confirmed deposit to refund."
            : p.status === "closed"
              ? "This room cannot start. Deposits are refundable after the existing contract deadline. Keep the match reference for direct contract refunds."
              : paidCurrency(p) + " is locked until settlement or expiry.";
  $("paymentTx").hidden = !/^0x[0-9a-fA-F]{64}$/.test(p.txHash || "");
  if (!$("paymentTx").hidden)
    $("paymentTx").href =
      paymentNetwork(paidMode(p)).explorer + "/tx/" + p.txHash;
  $("turnBanner").classList.toggle("is-locked", p.status === "funding");
  if (p.status === "funding") {
    const banner = $("turnBanner");
    banner.classList.add("is-locked");
    banner.querySelector("b").textContent =
      "Match locked · " +
      funded.length +
      "/" +
      sessionState.game.size +
      " deposits";
    banner.querySelector("small").textContent =
      "Only confirmed on-chain deposits unlock the match.";
    $("lobbyDescription").textContent =
      "Share this code. Match starts after " +
      sessionState.game.size +
      " confirmed " +
      paidCurrency(p) +
      " deposits.";
    $("leaveRoom").disabled =
      !p.canLeave ||
      sessionState.busy ||
      sessionState.paymentBusy ||
      sessionState.fundingCheckBusy;
    $("leaveRoom").textContent = p.canLeave
      ? "Leave without deposit"
      : "Deposit secured";
  }
  $("returnLobby").hidden = !(
    p.status === "settled" ||
    (["refundable", "closed"].includes(p.status) &&
      (!meFunded || p.refundClaimed))
  );
  $("returnLobby").disabled =
    sessionState.busy ||
    sessionState.paymentBusy ||
    sessionState.fundingCheckBusy;
  renderFundingGate();
  renderSettlement();
}
function choosePaidSettings(n, amount, selected) {
  sessionState.size = n;
  sessionState.entry = amount;
  sessionState.mode = selected;
  $("paidPreview").hidden = false;
  document
    .querySelectorAll("[data-size]")
    .forEach((b) =>
      b.classList.toggle(
        "selected",
        Number(b.dataset.size) === sessionState.size,
      ),
    );
  document
    .querySelectorAll("[data-entry]")
    .forEach((b) =>
      b.classList.toggle(
        "selected",
        Number(b.dataset.entry) === sessionState.entry,
      ),
    );
  document
    .querySelectorAll("[data-mode]")
    .forEach((b) =>
      b.classList.toggle("selected", b.dataset.mode === sessionState.mode),
    );
  updatePrize();
}
async function refundAndCreate() {
  const original = sessionState.room,
    originalSize = sessionState.game?.size,
    p = original?.payment;
  if (
    !p ||
    p.status !== "refundable" ||
    !p.funded?.some((w) => sameWallet(w, p.wallet)) ||
    sessionState.paymentBusy ||
    sessionState.busy
  )
    return;
  if (!sessionState.wallet || !sameWallet(sessionState.wallet, p.wallet)) {
    if (sessionState.wallet)
      toast("Connect the wallet that deposited the entry.", "warning");
    openWalletModal();
    return;
  }
  modal(
    p.refundClaimed ? "Create new ranked room" : "Refund & create new room",
    p.refundClaimed
      ? "Create a new private " +
          originalSize +
          "-player room with the same " +
          p.entry +
          " " +
          paidCurrency(p) +
          " entry. You will confirm a separate deposit."
      : "First your full " +
          p.entry +
          " " +
          paidCurrency(p) +
          " returns to your wallet. Then a new private room is reserved with the same entry and player count. You will confirm a separate deposit into that room.",
    {
      label: p.refundClaimed ? "Create new room" : "Refund & create",
      fn: async () => {
        $("modal").close();
        if (
          sessionState.room?.id !== original.id ||
          sessionState.paymentBusy ||
          sessionState.busy ||
          sessionState.room.payment.status !== "refundable"
        )
          return;
        const refunded =
          sessionState.room.payment.refundClaimed ||
          (await paymentAction("refund"));
        if (
          !refunded ||
          sessionState.room?.id !== original.id ||
          !sessionState.room.payment.refundClaimed
        ) {
          toast(
            "Refund must be confirmed before creating the replacement room. Refresh refund status and retry.",
            "warning",
          );
          return;
        }
        if (!sameWallet(sessionState.wallet, p.wallet)) {
          toast(
            "Refund confirmed. Reconnect the original wallet to reuse the recovered funds.",
            "success",
          );
          return;
        }
        reset();
        choosePaidSettings(originalSize, p.entry, paidMode(p));
        render();
        await enter(true);
        if (sessionState.room?.payment && sessionState.room.id !== original.id)
          toast(
            "New room created. Confirm the deposit using your recovered " +
              paidCurrency(p) +
              ".",
            "success",
          );
      },
    },
  );
}
function initPaymentUI() {
  $("checkMainnet").onclick = checkMainnet;
  $("depositBtn").onclick = gateAction;
  $("gateAction").onclick = gateAction;
  $("gateRefresh").onclick = checkFunding;
  $("checkDepositBtn").onclick = checkFunding;
  $("settleBtn").onclick = openMatchSettlement;
  $("settlementSubmit").onclick = submitMatchSettlement;
  $("settlementRefresh").onclick = checkFunding;
  $("settlementClose").onclick = $("closeSettlement").onclick =
    closeMatchSettlement;
  $("settlementDialog").addEventListener("click", (e) => {
    if (e.target === $("settlementDialog")) closeMatchSettlement();
  });
  $("refundBtn").onclick = () => paymentAction("refund");
  $("returnLobby").onclick = () => {
    if (isSettledMatch(sessionState.room, sessionState.game))
      returnFromSettledMatch();
    else reset();
  };
  $("gateLeave").onclick = leave;
  $("gateReuse").onclick = $("reuseBtn").onclick = refundAndCreate;
}

export {
  initPaymentUI,
  loadPaymentConfig,
  openMatchSettlement,
  paidClientFunded,
  paidClientReady,
  paidPending,
  paidReservation,
  paymentEnabled,
  renderPayment,
  updateFundingClock,
};
