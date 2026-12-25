import { sessionState } from "../game/state.js";
import {
  $,
  el,
  toast,
  modal,
  render,
  requestModeNetwork,
} from "../game/controller.js";
import { currentPage, loadLeaderboard } from "../leaderboard/controller.js";
import { paymentEnabled } from "../payments/controller.js";
import { networkForMode, canonicalChainId } from "./network.js";

// EIP-6963 wallet discovery, with a fallback for legacy injected providers.
const wallets = [];
let connecting = false,
  walletDialogMode = null,
  walletInfo = null;
function rememberWallet(detail) {
  if (
    detail?.provider &&
    typeof detail.provider.request === "function" &&
    !wallets.some((x) => x.provider === detail.provider)
  ) {
    wallets.push(detail);
    if (walletDialogMode === "choose" && $("modal").open) drawWalletList();
  }
}
function legacyWallets() {
  const legacy = window.ethereum;
  for (const p of legacy?.providers || [legacy])
    if (p?.request && !wallets.some((w) => w.provider === p)) {
      const name = p.isCoinbaseWallet
        ? "Coinbase Wallet"
        : p.isMetaMask
        ? "MetaMask"
        : p.isBraveWallet
        ? "Brave Wallet"
        : p.isRabby
        ? "Rabby Wallet"
        : "Browser wallet";
      wallets.push({ provider: p, info: { name } });
    }
}
function walletIcon(info, cls = "wallet-option-icon") {
  const icon = el("span", cls);
  const uri = info?.icon;
  // Wallet-provided icons are image resources only; never insert provider HTML or SVG markup.
  if (
    typeof uri === "string" &&
    uri.length < 180000 &&
    /^data:image\/(?:png|jpeg|webp|svg\+xml)[;,]/i.test(uri)
  ) {
    const img = el("img");
    img.alt = "";
    img.src = uri;
    img.onerror = () => {
      img.remove();
      icon.classList.add("fallback-wallet");
    };
    icon.append(img);
  } else icon.classList.add("fallback-wallet");
  return icon;
}
function showWallet() {
  const w = $("walletLabel");
  w.textContent = sessionState.wallet
    ? sessionState.wallet.slice(0, 6) + "…" + sessionState.wallet.slice(-4)
    : "Connect wallet";
  const logo = $("walletBrandIcon"),
    generic = $("walletGlyph"),
    uri = walletInfo?.icon;
  const valid =
    !!sessionState.wallet &&
    typeof uri === "string" &&
    uri.length < 180000 &&
    /^data:image\/(?:png|jpeg|webp|svg\+xml)[;,]/i.test(uri);
  logo.hidden = !valid;
  generic.style.display = valid ? "none" : "";
  if (valid) {
    logo.onerror = () => {
      logo.hidden = true;
      generic.style.display = "";
    };
    logo.src = uri;
  } else logo.removeAttribute("src");
  $("walletBtn").classList.toggle("connected", !!sessionState.wallet);
  $("rankWallet").textContent = sessionState.wallet
    ? "Wallet connected"
    : "Connect wallet";
  if (currentPage === "leaderboard") loadLeaderboard();
  document.dispatchEvent(new Event("blueking:wallet-change"));
}
function drawWalletList() {
  const list = $("walletOptions");
  if (!list) return;
  legacyWallets();
  list.replaceChildren();
  if (!wallets.length) {
    const no = el("div", "wallet-empty");
    no.append(
      walletIcon(null),
      el("strong", "", "No wallet detected"),
      el(
        "p",
        "",
        "Open this page in an Ethereum wallet browser or install a browser wallet."
      )
    );
    const scan = el("button", "btn outline wide", "Scan for wallets");
    scan.onclick = () => {
      window.dispatchEvent(new Event("eip6963:requestProvider"));
      drawWalletList();
    };
    no.append(scan);
    list.append(no);
  } else
    for (const w of wallets) {
      const option = el("button", "wallet-option");
      option.type = "button";
      option.disabled = connecting;
      const meta = el("span", "wallet-option-meta");
      meta.append(
        el("strong", "", w.info?.name || "Browser wallet"),
        el("small", "", "Detected on this device")
      );
      option.append(
        walletIcon(w.info),
        meta,
        el("span", "wallet-option-action", "Connect")
      );
      option.onclick = () => connect(w);
      list.append(option);
    }
}
function openWalletModal() {
  if (sessionState.wallet) {
    walletDialogMode = "connected";
    const c = el("div", "wallet-content");
    const profile = el("div", "wallet-profile");
    const meta = el("div", "wallet-profile-meta");
    meta.append(
      el("strong", "", walletInfo?.name || "Connected wallet"),
      el("code", "", sessionState.wallet)
    );
    profile.append(walletIcon(walletInfo), meta);
    c.append(profile);
    const copy = el("button", "btn outline wide", "Copy address");
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(sessionState.wallet);
        toast("Wallet address copied.", "success");
      } catch {
        toast("Could not copy address.", "warning");
      }
    };
    c.append(copy);
    c.append(
      el(
        "p",
        "wallet-info-note",
        "Testnet uses Base Sepolia and test USDC. Free Play never requires a transfer. " +
          (paymentEnabled("mainnet")
            ? "Mainnet uses real USDC."
            : "Mainnet escrow verification and activation are pending.")
      )
    );
    modal("Your wallet", c, {
      label: "Disconnect",
      fn: () => {
        sessionState.wallet = null;
        sessionState.provider = null;
        walletInfo = null;
        sessionState.walletChain = null;
        showWallet();
        $("modal").close();
        render();
      },
    });
    return;
  }
  walletDialogMode = "choose";
  const c = el("div", "wallet-content");
  const intro = el("div", "wallet-intro");
  intro.append(
    walletIcon(null, "wallet-hero-icon"),
    el(
      "p",
      "",
      networkForMode(sessionState.mode)
        ? "Choose a wallet to connect to " +
            networkForMode(sessionState.mode).chainName +
            ". You may be asked to switch or add the network."
        : "Choose a wallet detected on your device."
    )
  );
  const options = el("div", "wallet-options");
  options.id = "walletOptions";
  const hint = el("div", "wallet-safe");
  hint.append(
    el("span", "wallet-safe-icon", "✓"),
    el(
      "span",
      "",
      "Connecting and switching networks do not move funds. Deposits require a separate wallet confirmation."
    )
  );
  c.append(intro, options, hint);
  modal("Connect wallet", c);
  drawWalletList();
  window.dispatchEvent(new Event("eip6963:requestProvider"));
}
async function connect(w) {
  if (connecting || sessionState.networkSwitchBusy) return;
  connecting = true;
  drawWalletList();
  render();
  try {
    const accounts = await w.provider.request({
      method: "eth_requestAccounts",
    });
    const account = accounts?.[0];
    if (!account) throw Error("No wallet account selected.");
    sessionState.provider = w.provider;
    sessionState.wallet = account;
    walletInfo = w.info;
    sessionState.walletChain = null;
    const connectedProvider = sessionState.provider;
    sessionState.provider.on?.("accountsChanged", (a) => {
      if (sessionState.provider !== connectedProvider) return;
      sessionState.wallet = a[0] || null;
      if ($("modal").open && walletDialogMode === "connected")
        $("modal").close();
      showWallet();
      render();
    });
    sessionState.provider.on?.("disconnect", () => {
      if (sessionState.provider !== connectedProvider) return;
      sessionState.wallet = null;
      sessionState.provider = null;
      walletInfo = null;
      sessionState.walletChain = null;
      showWallet();
      render();
    });
    sessionState.provider.on?.("chainChanged", (chain) => {
      if (sessionState.provider !== connectedProvider) return;
      sessionState.walletChain = canonicalChainId(chain);
      document.dispatchEvent(new Event("blueking:wallet-change"));
      render();
    });
    try {
      sessionState.walletChain = canonicalChainId(
        await connectedProvider.request({ method: "eth_chainId" })
      );
    } catch {
      sessionState.walletChain = null;
    }
    showWallet();
    $("modal").close();
    toast("Wallet connected. No transaction was requested.", "success");
    render();
    if (networkForMode(sessionState.mode))
      await requestModeNetwork(sessionState.mode);
  } catch (e) {
    toast(e.message || "Wallet connection cancelled.", "error");
  } finally {
    connecting = false;
    drawWalletList();
    render();
  }
}
export function initWalletUI() {
  window.addEventListener("eip6963:announceProvider", (e) =>
    rememberWallet(e.detail)
  );
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  $("walletBtn").onclick = openWalletModal;
  $("modal").addEventListener("close", () => {
    walletDialogMode = null;
  });
}
export { connecting, openWalletModal, showWallet };
