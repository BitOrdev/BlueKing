import { sessionState } from "./state.js";
import {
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
} from "../payments/controller.js";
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
  reducedMotion,
  motionActive,
  clearMotion,
  boardDraw,
  drawDice,
  kickoffActive,
  stopKickoff,
  startKickoff,
  motionRemaining,
  afterMotion,
} from "./board-controller.js";
import {
  currentPage,
  routePage,
  loadLeaderboard,
  initLeaderboardUI,
} from "../leaderboard/controller.js";
import {
  connecting,
  openWalletModal,
  showWallet,
  initWalletUI,
} from "../wallet/controller.js";
import {
  isSettledMatch,
  createSettlementReturn,
} from "../payments/settlement-return.js";
import { modeState } from "../../domain/game/modes.js";
import {
  networkForMode,
  canonicalChainId,
  ensureWalletNetwork,
  networkRequestError,
} from "../wallet/network.js";
const $ = (id) => document.getElementById(id);
const safeText = (s) => String(s ?? "");
const stored = (k, f) => {
  try {
    return JSON.parse(localStorage.getItem(k)) ?? f;
  } catch {
    return f;
  }
};
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));
const key = stored("ludo-key", null) || crypto.randomUUID();
save("ludo-key", key);
sessionState.history = stored("ludo-history", []);

$("nickname").value = stored("ludo-name", "");
const nickname = () =>
  sanitizeClient($("nickname").value) ||
  "Guest " + key.slice(0, 4).toUpperCase();
function sanitizeClient(s) {
  return String(s || "")
    .replace(/[^\p{L}\p{N} ._-]/gu, "")
    .trim()
    .slice(0, 22);
}
$("nickname").addEventListener("change", () =>
  save("ludo-name", sanitizeClient($("nickname").value)),
);
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
let toastTimeout;
const toastTypes = {
  info: ["i", "Notice"],
  success: ["✓", "Success"],
  warning: ["!", "Heads up"],
  error: ["!", "Action unavailable"],
};
function dismissToast() {
  clearTimeout(toastTimeout);
  $("toast").hidden = true;
}
function toast(text, type = "info") {
  const t = $("toast"),
    [symbol, title] = toastTypes[type] || toastTypes.info;
  t.className = "toast " + type;
  t.setAttribute("role", type === "error" ? "alert" : "status");
  $("toastIcon").textContent = symbol;
  $("toastTitle").textContent = title;
  $("toastText").textContent = String(text);
  if ($("modal").open || $("settlementDialog").open) {
    const content = $("settlementDialog").open
      ? $("settlementNotice")
      : $("modalContent");
    content.querySelector(".inline-alert")?.remove();
    const alert = el("p", "inline-alert " + type, text);
    alert.setAttribute("role", "alert");
    content.append(alert);
  }
  t.hidden = false;
  t.getAnimations().forEach((a) => a.cancel());
  if (!reducedMotion())
    t.animate(
      [
        { opacity: 0, transform: "translateY(-12px) scale(.98)" },
        { opacity: 1, transform: "translateY(0) scale(1)" },
      ],
      { duration: 220, easing: "cubic-bezier(.2,.8,.2,1)" },
    );
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(dismissToast, type === "error" ? 8500 : 5000);
}
$("closeToast").onclick = dismissToast;
function modal(title, body, action) {
  const c = $("modalContent");
  c.replaceChildren(el("h2", "", title));
  if (typeof body === "string") c.append(el("p", "", body));
  else c.append(body);
  if (action) {
    const b = el("button", "btn primary wide", action.label);
    b.onclick = action.fn;
    c.append(b);
  }
  if (!$("modal").open) $("modal").showModal();
}
$("closeModal").onclick = () => $("modal").close();
$("modal").addEventListener("click", (e) => {
  if (e.target === $("modal")) $("modal").close();
});
function myIndex() {
  return sessionState.local ? 0 : (sessionState.room?.me ?? -1);
}
function ownTurn() {
  return (
    !kickoffActive &&
    sessionState.game?.phase === "playing" &&
    (!sessionState.room?.payment || paidClientReady()) &&
    sessionState.game.turn === myIndex() &&
    !activePlayer(sessionState.game).forfeit
  );
}
function isActive() {
  return (
    sessionState.networkSwitchBusy ||
    sessionState.paymentBusy ||
    sessionState.fundingCheckBusy ||
    sessionState.leavingRoom ||
    !!(
      sessionState.game &&
      ["waiting", "playing"].includes(sessionState.game.phase)
    ) ||
    paidPending() ||
    isSettledMatch(sessionState.room, sessionState.game)
  );
}
function showRules() {
  const a = el("ul");
  for (const s of [
    "Roll a six to bring a pawn out of its yard.",
    "Move a pawn clockwise by the number rolled. A six, capture, or reaching home grants another roll.",
    "Land on an opponent outside a starred safe square to send them back to their yard.",
    "You need the exact roll to reach home. The first player to bring all four pawns home wins.",
    "In online games, each turn has a 30-second timer. If time runs out, the server makes a legal action.",
    "Testnet matches use test USDC only. Mainnet matches use real USDC when enabled. The board remains locked until every player deposits and escrow confirms all deposits. Each 1 USDC (or test USDC) of the 5% platform fee creates 100 points. The winner receives 80%; losing players share 20%. Free and practice games are unranked.",
  ])
    a.append(el("li", "", s));
  modal("How to play", a);
}
$("navRules").onclick = $("boardHelp").onclick = showRules;
initLeaderboardUI();
$("navHistory").onclick = () => {
  const a = el("div");
  if (!sessionState.history.length)
    a.append(el("p", "", "Your completed matches will appear here."));
  else
    sessionState.history.slice(0, 15).forEach((h) => {
      const r = el("div", "history-row");
      const t = el("div");
      t.append(
        el("b", "", h.result),
        el("small", "", h.mode + " · " + h.size + " players"),
      );
      r.append(t, el("span", "", h.date));
      a.append(r);
    });
  modal("Match history", a);
};
function setSize(n) {
  if (isActive()) {
    toast("Finish or leave the current match first.", "warning");
    return;
  }
  sessionState.size = n;
  document
    .querySelectorAll("[data-size]")
    .forEach((b) =>
      b.classList.toggle("selected", Number(b.dataset.size) === n),
    );
  updatePrize();
  render();
}
document
  .querySelectorAll("[data-size]")
  .forEach((b) => (b.onclick = () => setSize(Number(b.dataset.size))));
function setMode(value, fromHeader = false) {
  if (!modeState(value, paymentEnabled(), paymentEnabled("mainnet"))) return;
  if (isActive() || sessionState.busy) {
    if (value === sessionState.mode && fromHeader) {
      if (currentPage !== "play") routePage("play");
      return;
    }
    toast("Finish or leave the current match first.", "warning");
    return;
  }
  if (value !== sessionState.mode && sessionState.game) reset();
  sessionState.mode = value;
  updatePrize();
  render();
  if (currentPage === "leaderboard") loadLeaderboard();
  if (fromHeader && currentPage !== "play") routePage("play");
}
// A paid-mode selection requests only a network switch/add, never a payment.
async function requestModeNetwork(value) {
  const target = networkForMode(value);
  if (!target) return true;
  if (
    !sessionState.wallet ||
    !sessionState.provider ||
    sessionState.networkSwitchBusy
  )
    return false;
  const activeProvider = sessionState.provider;
  sessionState.networkSwitchBusy = true;
  sessionState.networkTarget = value;
  render();
  try {
    const result = await ensureWalletNetwork(
      activeProvider,
      value,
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
    toast(
      (result.changed ? "Switched to " : "Wallet already on ") +
        target.chainName +
        ".",
      "success",
    );
    return true;
  } catch (e) {
    if (sessionState.provider === activeProvider)
      try {
        sessionState.walletChain = canonicalChainId(
          await activeProvider.request({ method: "eth_chainId" }),
        );
      } catch {
        sessionState.walletChain = null;
      }
    toast(networkRequestError(e), "warning");
    return false;
  } finally {
    sessionState.networkSwitchBusy = false;
    sessionState.networkTarget = null;
    render();
  }
}
async function selectNetworkMode(value) {
  if (
    !modeState(value, paymentEnabled(), paymentEnabled("mainnet")) ||
    sessionState.networkSwitchBusy ||
    connecting
  )
    return;
  if (isActive() || sessionState.busy) {
    setMode(value, true);
    return;
  }
  if (!networkForMode(value)) {
    setMode(value, true);
    return;
  }
  if (!sessionState.wallet || !sessionState.provider) {
    setMode(value, true);
    openWalletModal();
    return;
  }
  // Keep the previous mode selected until wallet confirmation.
  if (await requestModeNetwork(value)) setMode(value, true);
}
// The header is the only mode selector.
const networkSwitcher = $("networkSwitch"),
  networkMenu = $("networkMenu"),
  networkOptions = [...networkMenu.querySelectorAll("[data-mode]")];
function closeNetworkMenu(restoreFocus = false) {
  networkMenu.hidden = true;
  networkSwitcher.setAttribute("aria-expanded", "false");
  if (restoreFocus) networkSwitcher.focus();
}
function openNetworkMenu(focusAt = "selected") {
  networkMenu.hidden = false;
  networkSwitcher.setAttribute("aria-expanded", "true");
  const index =
    focusAt === "first"
      ? 0
      : focusAt === "last"
        ? networkOptions.length - 1
        : Math.max(
            0,
            networkOptions.findIndex(
              (b) => b.dataset.mode === sessionState.mode,
            ),
          );
  networkOptions[index].focus();
}
networkSwitcher.onclick = () =>
  networkMenu.hidden ? openNetworkMenu() : closeNetworkMenu(true);
networkSwitcher.addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    openNetworkMenu(e.key === "ArrowDown" ? "first" : "last");
  } else if (e.key === "Escape" && !networkMenu.hidden) {
    e.preventDefault();
    closeNetworkMenu(true);
  }
});
networkOptions.forEach(
  (b) =>
    (b.onclick = () => {
      closeNetworkMenu(true);
      selectNetworkMode(b.dataset.mode);
    }),
);
networkMenu.addEventListener("keydown", (e) => {
  const current = networkOptions.indexOf(document.activeElement);
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    closeNetworkMenu(true);
    return;
  }
  if (e.key === "Tab") {
    closeNetworkMenu(true);
    return;
  }
  let index =
    e.key === "ArrowDown"
      ? (current + 1) % networkOptions.length
      : e.key === "ArrowUp"
        ? (current + networkOptions.length - 1) % networkOptions.length
        : e.key === "Home"
          ? 0
          : e.key === "End"
            ? networkOptions.length - 1
            : -1;
  if (index >= 0) {
    e.preventDefault();
    networkOptions[index].focus();
  }
});
document.addEventListener("pointerdown", (e) => {
  if (!networkMenu.hidden && !$("headerModeGroup").contains(e.target))
    closeNetworkMenu();
});
$("headerModeGroup").addEventListener("focusout", (e) => {
  if (!networkMenu.hidden && !$("headerModeGroup").contains(e.relatedTarget))
    closeNetworkMenu();
});
document.querySelectorAll("[data-entry]").forEach(
  (b) =>
    (b.onclick = () => {
      if (isActive()) {
        toast("The entry amount is fixed for this room.", "warning");
        return;
      }
      sessionState.entry = Number(b.dataset.entry);
      document
        .querySelectorAll("[data-entry]")
        .forEach((x) => x.classList.toggle("selected", x === b));
      updatePrize();
    }),
);
function updatePrize() {
  $("prizeValue").textContent =
    (sessionState.size * sessionState.entry * 0.95).toFixed(2) +
    " " +
    paymentNetwork(sessionState.mode).currency;
  const points = matchPointAllocation(sessionState.entry, sessionState.size),
    fmt = (n) => n.toLocaleString();
  $("pointsFee").textContent =
    ((sessionState.size * sessionState.entry * MATCH_FEE_BPS) / 10000).toFixed(
      2,
    ) +
    " " +
    paymentNetwork(sessionState.mode).currency +
    " platform fee";
  $("pointsPool").textContent = fmt(points.pool) + " match points";
  $("pointsSplit").textContent =
    "Win +" +
    fmt(points.winner) +
    " · Loss +" +
    fmt(points.low) +
    (points.high !== points.low ? "–" + fmt(points.high) : "") +
    (sessionState.size === 4 ? " each" : "");
}
const settlementReturn = createSettlementReturn({
  read: () => ({
    id: sessionState.room?.id,
    settled: isSettledMatch(sessionState.room, sessionState.game),
    busy:
      sessionState.busy ||
      sessionState.paymentBusy ||
      sessionState.fundingCheckBusy ||
      sessionState.leavingRoom,
    motionRemaining: motionRemaining(),
  }),
  onNotice: () =>
    toast("Settlement confirmed. Returning to the lobby…", "success"),
  onReturn: (id) => returnFromSettledMatch(id),
});
function returnFromSettledMatch(id = sessionState.room?.id) {
  if (
    sessionState.room?.id !== id ||
    !isSettledMatch(sessionState.room, sessionState.game) ||
    sessionState.busy ||
    sessionState.paymentBusy ||
    sessionState.fundingCheckBusy ||
    sessionState.leavingRoom
  )
    return;
  if ($("resultDialog").open) $("resultDialog").close();
  if ($("settlementDialog").open) $("settlementDialog").close();
  if ($("modal").open) $("modal").close();
  reset();
  routePage("play");
  toast("Match settled. You’re back in the lobby.", "success");
}
function render() {
  const phase = sessionState.game?.phase || "idle";
  const players = sessionState.game?.players || [];
  const colors = paletteFor(sessionState.game?.size || sessionState.size);
  const isPlaying = phase === "playing";
  const waiting = phase === "waiting";
  const finished = phase === "finished";
  if (!isPlaying && kickoffActive) stopKickoff();
  const mine = ownTurn();
  const p = sessionState.game ? activePlayer(sessionState.game) : null;
  boardDraw();
  $("matchLabel").textContent = waiting
    ? sessionState.room?.payment
      ? "Waiting for deposits"
      : "Waiting for players"
    : isPlaying
      ? (sessionState.local
          ? "Practice match"
          : sessionState.room?.payment
            ? "Ranked paid match"
            : "Online match") +
        " · " +
        sessionState.game.size +
        " players"
      : finished
        ? "Match completed"
        : phase === "cancelled"
          ? "Room closed"
          : "Practice or find a match";
  $("statusLabel").replaceChildren(
    el(
      "span",
      "neutral-dot" +
        (waiting && sessionState.room?.payment
          ? " pending"
          : isPlaying || waiting
            ? " active"
            : ""),
    ),
    document.createTextNode(
      waiting
        ? sessionState.room?.payment
          ? "Funding required"
          : players.length + " / " + sessionState.game.size + " players joined"
        : isPlaying
          ? "Match in progress"
          : finished
            ? "Match finished"
            : phase === "cancelled"
              ? "Room expired"
              : "Not in a match",
    ),
  );
  $("players").replaceChildren();
  colors.forEach((c, i) => {
    const p = players.find((x) => x.color === c);
    const active =
      isPlaying && p === sessionState.game.players[sessionState.game.turn];
    const row = el("div", "player-row " + c + (active ? " current" : ""));
    const avatar = el("span", "player-avatar" + (!p ? " empty" : ""), "♟");
    const meta = el("div");
    const you = p && players.indexOf(p) === myIndex();
    const label = p
      ? p.name + (you ? " (you)" : "")
      : i === 0 && !sessionState.game
        ? "You"
        : "Waiting";
    meta.append(
      el("strong", "", label),
      el(
        "small",
        "",
        p?.forfeit
          ? "Left match"
          : waiting && sessionState.room?.payment
            ? p
              ? p.funded
                ? "Deposit confirmed"
                : "Deposit pending"
              : "Seat open"
            : p?.bot
              ? "AI opponent"
              : active
                ? "Current turn"
                : p
                  ? "Ready"
                  : LABELS[c] + " player",
      ),
    );
    row.append(
      avatar,
      meta,
      el(
        "span",
        waiting && sessionState.room?.payment
          ? "seat-status " + (p?.funded ? "confirmed" : p ? "pending" : "empty")
          : "progress-count",
        waiting && sessionState.room?.payment
          ? p?.funded
            ? "✓"
            : p
              ? "···"
              : "—"
          : p
            ? p.pawns.filter((v) => v === 56).length + "/4"
            : "—",
      ),
    );
    $("players").append(row);
  });
  drawDice(sessionState.game?.die);
  $("rollBtn").disabled = !(
    mine &&
    sessionState.game.stage === "roll" &&
    !sessionState.busy &&
    !motionActive()
  );
  $("rollBtn").textContent = sessionState.busy
    ? "Please wait…"
    : waiting && sessionState.room?.payment
      ? "Locked until funded"
      : kickoffActive
        ? "Get ready…"
        : mine && sessionState.game?.stage === "move"
          ? "Select a pawn"
          : "Roll dice";
  $("diceTitle").textContent = finished
    ? "Game over"
    : kickoffActive
      ? "Match starting"
      : isPlaying
        ? mine
          ? "Your dice"
          : p.name + "’s dice"
        : "Your dice";
  $("diceHint").textContent = kickoffActive
    ? "Get ready to roll"
    : isPlaying
      ? mine
        ? sessionState.game.stage === "move"
          ? "Select a highlighted pawn"
          : "Roll when ready"
        : "Waiting for opponent"
      : waiting
        ? sessionState.room?.payment
          ? "All deposits must be confirmed"
          : "Match starts automatically"
        : finished
          ? "Play another match"
          : "Start a match to roll";
  $("timer").hidden = !isPlaying || sessionState.local;
  $("quitGame").hidden = !isPlaying;
  $("quitGame").textContent = sessionState.local
    ? "End practice"
    : "Leave match";
  const banner = $("turnBanner");
  banner.classList.toggle("is-your-turn", mine);
  banner.classList.toggle("is-finished", finished);
  banner.classList.toggle(
    "is-winner",
    finished && players[myIndex()]?.color === sessionState.game.winner,
  );
  const b = banner.querySelector("b"),
    small = banner.querySelector("small");
  if (finished) {
    const winner = players.find((x) => x.color === sessionState.game.winner);
    b.textContent = winner?.name + " wins!";
    small.textContent =
      winner === players[myIndex()]
        ? "Congratulations! You won the match."
        : "The match has ended. Play again anytime.";
  } else if (waiting) {
    b.textContent =
      "Waiting for " +
      (sessionState.game.size - players.length) +
      " more player" +
      (sessionState.game.size - players.length === 1 ? "" : "s");
    small.textContent = "The match starts as soon as the room is full.";
  } else if (kickoffActive) {
    b.textContent = "Match starting";
    small.textContent = "Get ready to roll the dice.";
  } else if (isPlaying) {
    b.textContent = mine ? "Your turn" : p.name + "’s turn";
    small.textContent = mine
      ? sessionState.game.stage === "move"
        ? "Choose a highlighted pawn to move."
        : "Roll the dice to make your move."
      : "Waiting for the next move.";
  } else {
    b.textContent = "Ready when you are";
    small.textContent = "Choose a match to start playing.";
  }
  $("activity").replaceChildren();
  const logs = sessionState.game?.log?.length
    ? sessionState.game.log
    : ["No moves yet."];
  logs.forEach((s) => {
    const li = el("li");
    li.append(el("span", "log-dot"), document.createTextNode(s));
    $("activity").append(li);
  });
  const selectedMode = modeState(
      sessionState.mode,
      paymentEnabled(),
      paymentEnabled("mainnet"),
    ),
    entryLocked = sessionState.busy || isActive() || !selectedMode.available;
  $("findMatch").disabled = entryLocked;
  $("findMatch").textContent = waiting
    ? sessionState.room?.payment
      ? "Waiting for deposits…"
      : "Waiting for players…"
    : sessionState.mode === "free"
      ? "Find free match"
      : selectedMode.available
        ? sessionState.wallet
          ? "Find " + selectedMode.label + " match"
          : "Connect wallet to play"
        : selectedMode.label + " activation pending";
  $("practice").hidden = !selectedMode.practice;
  $("practice").disabled =
    sessionState.busy || isActive() || !selectedMode.practice;
  $("createRoom").disabled = entryLocked;
  $("joinRoom").disabled = entryLocked;
  $("lobbyBox").hidden = !(waiting && sessionState.room);
  if (waiting && sessionState.room) {
    $("roomCode").textContent = sessionState.room.id;
    $("lobbyDescription").textContent = sessionState.room.private
      ? "Share this code with your friends."
      : "Share the code or wait for other players.";
  }
  $("leaveRoom").disabled = sessionState.busy;
  $("leaveRoom").textContent = "Leave room";
  renderPayment();
  if (finished && !sessionState.recorded) {
    sessionState.recorded = true;
    const won = players[myIndex()]?.color === sessionState.game.winner,
      practiceMatch = sessionState.local,
      rankedMatch = !!sessionState.room?.payment && paidClientFunded(),
      earned = rankedMatch
        ? earnedMatchPoints(sessionState.game, myIndex())
        : 0,
      winner =
        players.find((x) => x.color === sessionState.game.winner)?.name ||
        "An opponent";
    sessionState.history.unshift({
      result: won ? "Won" : "Lost",
      mode: practiceMatch
        ? "Practice"
        : rankedMatch
          ? paymentNetwork(sessionState.mode).network + " ranked"
          : "Free Play",
      size: sessionState.game.size,
      date: new Date().toLocaleDateString(),
    });
    sessionState.history = sessionState.history.slice(0, 50);
    save("ludo-history", sessionState.history);
    if (!sessionState.room?.payment) {
      save("ludo-room", null);
      if (!sessionState.local) stopPoll();
    }
    afterMotion(() =>
      showResult(won, practiceMatch, winner, false, rankedMatch, earned),
    );
    if (currentPage === "leaderboard") loadLeaderboard();
  }
  const settlementNotice = $("resultSettlementNotice"),
    settled = isSettledMatch(sessionState.room, sessionState.game),
    manualPending =
      finished && sessionState.room?.payment?.status === "awaiting_settlement";
  settlementNotice.hidden = !settled && !manualPending;
  settlementNotice.dataset.state = settled ? "settled" : "pending";
  settlementNotice.textContent = settled
    ? "Settlement confirmed. Returning to lobby…"
    : "Manual settlement required. Any participant can confirm the transaction.";
  if (settled) $("resultContinue").textContent = "Return to lobby";
  settlementReturn.update();
}
function showResult(
  won,
  practiceMatch,
  winner,
  forfeited = false,
  rankedMatch = false,
  earned = 0,
) {
  const dialog = $("resultDialog");
  if ($("settlementDialog").open) return;
  dialog.classList.toggle("victory", won);
  dialog.classList.toggle("defeat", !won);
  $("resultMedal").textContent = won ? "♛" : "♟";
  $("resultTitle").textContent = won
    ? "Victory!"
    : forfeited
      ? "Match forfeited"
      : "Better luck next time";
  $("resultText").textContent = won
    ? "You won the match. Well played!"
    : forfeited
      ? "You left the match. Join another when you’re ready."
      : winner + " won this match. Your next comeback starts here.";
  $("resultPoints").textContent = rankedMatch
    ? "+" + earned.toLocaleString() + " leaderboard points"
    : practiceMatch
      ? "Practice match · unranked"
      : "Free match · unranked";
  $("resultLeaderboard").hidden = !rankedMatch;
  $("resultSettlement").hidden =
    !sessionState.room?.payment || sessionState.game?.phase !== "finished";
  $("resultContinue").textContent = isSettledMatch(
    sessionState.room,
    sessionState.game,
  )
    ? "Return to lobby"
    : "Continue";
  $("resultContinue").classList.toggle("primary", $("resultSettlement").hidden);
  $("resultContinue").classList.toggle(
    "outline",
    !$("resultSettlement").hidden,
  );
  const confetti = $("confetti");
  confetti.replaceChildren();
  if (won && !reducedMotion())
    for (let i = 0; i < 30; i++) {
      const bit = el("i");
      bit.style.setProperty("--x", ((i * 37) % 100) + "%");
      bit.style.setProperty("--delay", (i % 7) * 55 + "ms");
      bit.style.setProperty(
        "--spin",
        (i % 2 ? 1 : -1) * (240 + i * 13) + "deg",
      );
      bit.style.setProperty(
        "--c",
        ["#0052ff", "#75a4ff", "#ffca45", "#12b77c"][i % 4],
      );
      confetti.append(bit);
    }
  if ($("modal").open) $("modal").close();
  if (!dialog.open) dialog.showModal();
}
$("closeResult").onclick = () => {
  $("resultDialog").close();
  routePage("play");
};
$("resultContinue").onclick = () => {
  if (isSettledMatch(sessionState.room, sessionState.game)) {
    returnFromSettledMatch();
    return;
  }
  $("resultDialog").close();
  routePage("play");
};
$("resultLeaderboard").onclick = () => {
  $("resultDialog").close();
  routePage("leaderboard");
};
$("resultSettlement").onclick = () => {
  $("resultDialog").close();
  openMatchSettlement();
};
$("resultDialog").addEventListener("click", (e) => {
  if (e.target === $("resultDialog")) $("resultDialog").close();
});
function tone() {
  if (sessionState.muted) return;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const o = ctx.createOscillator(),
      g = ctx.createGain();
    o.type = "sine";
    o.frequency.value = 500;
    g.gain.setValueAtTime(0.08, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.15);
    o.connect(g);
    g.connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.15);
    o.onended = () => ctx.close();
  } catch {}
}
$("sound").onclick = () => {
  sessionState.muted = !sessionState.muted;
  $("sound").title = sessionState.muted ? "Enable sound" : "Mute sound";
  $("sound").innerHTML = sessionState.muted
    ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 9h4l5-4v14l-5-4H4zM17 9l4 6m0-6-4 6"/></svg>'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 9h4l5-4v14l-5-4H4zM16 8q5 4 0 8M19 5q8 7 0 14"/></svg>';
  tone();
};
function stopPoll() {
  clearTimeout(sessionState.poll);
  sessionState.poll = null;
}
function reset() {
  settlementReturn.cancel();
  if ($("settlementDialog").open) $("settlementDialog").close();
  stopPoll();
  clearTimeout(sessionState.botTimer);
  stopKickoff();
  clearMotion();
  sessionState.game = null;
  sessionState.local = false;
  sessionState.room = null;
  sessionState.recorded = false;
  save("ludo-room", null);
  sessionState.busy = false;
  render();
}
function practice() {
  if (
    isActive() ||
    sessionState.busy ||
    !modeState(sessionState.mode, paymentEnabled(), paymentEnabled("mainnet"))
      ?.practice
  )
    return;
  reset();
  sessionState.local = true;
  sessionState.game = createGame(
    paletteFor(sessionState.size).map((c, i) =>
      makePlayer(
        i === 0 ? key : "bot" + i,
        i === 0 ? nickname() : "AI " + LABELS[c],
        c,
        i !== 0,
      ),
    ),
    sessionState.size,
  );
  addLog(sessionState.game, "Practice started. Your turn first.");
  startKickoff();
  render();
  if (innerWidth <= 650)
    $("board").scrollIntoView({ behavior: "smooth", block: "center" });
}
$("practice").onclick = practice;
function scheduleBot() {
  clearTimeout(sessionState.botTimer);
  if (
    sessionState.local &&
    sessionState.game?.phase === "playing" &&
    activePlayer(sessionState.game).bot
  ) {
    sessionState.botTimer = setTimeout(
      () => {
        try {
          if (sessionState.game.stage === "roll") {
            roll(sessionState.game);
            render();
          } else {
            autoMove(sessionState.game);
            render();
          }
          scheduleBot();
        } catch (e) {
          toast(e.message, "error");
        }
      },
      Math.max(
        sessionState.game.stage === "roll" ? 650 : 480,
        motionRemaining() + 75,
      ),
    );
  }
}
async function request(path, body) {
  const opts = { headers: { "X-Player-Key": key } };
  if (body) {
    opts.method = "POST";
    opts.headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  const r = await fetch(path, opts);
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || "Connection failed");
  return data;
}
function assign(data, restoring = false) {
  if (!data?.game) return;
  if (
    sessionState.room &&
    data.id === sessionState.room.id &&
    data.version < sessionState.room.version
  )
    return;
  const prior =
      sessionState.room?.id === data.id ? sessionState.game?.phase : null,
    priorPaid =
      sessionState.room?.id === data.id
        ? sessionState.room.payment?.funded?.length || 0
        : 0;
  sessionState.room = data;
  sessionState.game = data.game;
  sessionState.local = false;
  sessionState.mode = data.payment ? paidMode(data.payment) : "free";
  if (
    !restoring &&
    sessionState.game.phase === "playing" &&
    prior !== "playing" &&
    (!sessionState.room.payment || paidClientReady())
  )
    startKickoff();
  else if (
    !restoring &&
    sessionState.room.payment &&
    sessionState.game.phase === "waiting" &&
    sessionState.room.payment.funded.length > priorPaid &&
    prior === "waiting" &&
    !sessionState.paymentBusy
  )
    toast(
      sessionState.room.payment.funded.length +
        " of " +
        sessionState.game.size +
        " deposits confirmed. Board remains locked.",
      "success",
    );
  if (
    !restoring &&
    prior === "waiting" &&
    sessionState.game.phase === "cancelled" &&
    sessionState.room.payment
  )
    toast(
      sessionState.room.payment.closedReason ||
        "Funding window closed. Match did not start. Check the refund options.",
      "warning",
    );
  render();
}
let pollWarned = false;
async function syncRoom() {
  if (!sessionState.room || sessionState.leavingRoom) return;
  const id = sessionState.room.id;
  try {
    const data = await request("/api/room/" + id);
    if (sessionState.room?.id === id && !sessionState.leavingRoom) {
      pollWarned = false;
      assign(data);
    }
  } catch (e) {
    if (sessionState.room?.id !== id || sessionState.leavingRoom) return;
    if (/not in|no longer exists|not found/i.test(e.message)) {
      toast(e.message, "error");
      reset();
      return;
    }
    if (
      sessionState.room?.payment &&
      sessionState.game?.phase === "waiting" &&
      !pollWarned
    ) {
      pollWarned = true;
      toast(
        "Deposit verification temporarily unavailable. The board stays locked.",
        "warning",
      );
    }
  }
  if (
    !sessionState.leavingRoom &&
    sessionState.room?.id === id &&
    (["waiting", "playing"].includes(sessionState.game?.phase) || paidPending())
  )
    sessionState.poll = setTimeout(
      syncRoom,
      sessionState.game.phase === "waiting" ||
        sessionState.game.phase === "cancelled"
        ? 4500
        : sessionState.game.phase === "finished"
          ? 3500
          : 2500,
    );
}
async function enter(priv = false, code = null) {
  if (sessionState.busy || isActive()) return;
  const selectedMode = modeState(
    sessionState.mode,
    paymentEnabled(),
    paymentEnabled("mainnet"),
  );
  if (!selectedMode?.available || !selectedMode.route) {
    toast(selectedMode?.blocked || "Choose an available game mode.", "warning");
    return;
  }
  if (selectedMode.requiresWallet && !sessionState.wallet) {
    openWalletModal();
    return;
  }
  reset();
  sessionState.busy = true;
  render();
  try {
    const data = selectedMode.requiresWallet
      ? await paidReservation(priv, code)
      : await request(selectedMode.route, {
          mode: "free",
          name: nickname(),
          size: sessionState.size,
          private: priv,
          code,
        });
    sessionState.recorded = false;
    save("ludo-room", data.id);
    assign(data);
    stopPoll();
    syncRoom();
    if (data.game.phase !== "playing")
      toast(
        data.payment
          ? "Seat reserved. Deposit required before play."
          : "Joined room. Waiting for players.",
        "info",
      );
    if (data.payment && innerWidth <= 650)
      $("board").scrollIntoView({
        behavior: reducedMotion() ? "instant" : "smooth",
        block: "center",
      });
  } catch (e) {
    toast(e.message, "error");
  } finally {
    sessionState.busy = false;
    render();
  }
}
$("findMatch").onclick = () => enter();
$("createRoom").onclick = () => enter(true);
$("joinRoom").onclick = () => {
  const selectedMode = modeState(
    sessionState.mode,
    paymentEnabled(),
    paymentEnabled("mainnet"),
  );
  if (sessionState.busy || isActive() || !selectedMode?.available) return;
  const c = el("div");
  c.append(
    el(
      "p",
      "",
      "Enter the " + selectedMode.label + " room code shared by your friend.",
    ),
  );
  const inp = el("input", "input");
  inp.placeholder = "Room code";
  inp.maxLength = 10;
  inp.autocomplete = "off";
  c.append(inp);
  modal("Join private room", c, {
    label: "Join room",
    fn: () => {
      const code = inp.value.trim().toUpperCase();
      if (!/^[A-Z0-9]{10}$/.test(code)) {
        toast("Enter a valid 10-character room code.", "warning");
        return;
      }
      $("modal").close();
      enter(false, code);
    },
  });
};
$("copyCode").onclick = async () => {
  if (!sessionState.room) return;
  try {
    await navigator.clipboard.writeText(sessionState.room.id);
    toast("Room code copied.", "success");
  } catch {
    toast("Room code: " + sessionState.room.id);
  }
};
async function leave(confirmed = false) {
  if (
    sessionState.busy ||
    sessionState.paymentBusy ||
    sessionState.fundingCheckBusy ||
    sessionState.leavingRoom
  )
    return;
  if (sessionState.local || !sessionState.room) {
    reset();
    return;
  }
  const unpaid =
      !!sessionState.room.payment && sessionState.game?.phase === "waiting",
    wasPlaying = sessionState.game?.phase === "playing";
  if (unpaid && !sessionState.room.payment.canLeave) {
    toast(
      "Your entry is already deposited. You can reclaim it if the room expires.",
      "warning",
    );
    return;
  }
  if (
    unpaid &&
    sessionState.room.payment.admissionIssued &&
    confirmed !== true
  ) {
    modal(
      "Leave without deposit?",
      "Your old deposit authorization cannot be revoked on-chain. The room will close and you can leave immediately if no deposit was sent. Any existing deposits remain recoverable after the contract deadline. Save the match reference before leaving, and do not use the old authorization.",
      {
        label: "Leave room",
        fn: () => {
          $("modal").close();
          leave(true);
        },
      },
    );
    return;
  }
  sessionState.leavingRoom = true;
  sessionState.busy = true;
  stopPoll();
  render();
  try {
    const result = await request("/api/room/" + sessionState.room.id, {
      action: unpaid ? "leave_unfunded" : "leave",
      version: sessionState.room.version,
    });
    if (result.left) {
      reset();
      if (unpaid)
        toast(
          result.retired
            ? "Room closed. You can create a new room now."
            : "Left without depositing. You can create a new room now.",
          "success",
        );
      else if (wasPlaying) showResult(false, false, "", true);
    } else {
      assign(result);
      toast(
        sessionState.room?.payment && wasPlaying
          ? "Forfeit recorded. Your entry remains in the pot."
          : "Room changed. Try leaving again.",
      );
    }
  } catch (e) {
    toast(e.message, "error");
  } finally {
    sessionState.leavingRoom = false;
    sessionState.busy = false;
    render();
    if (sessionState.room) {
      stopPoll();
      syncRoom();
    }
  }
}
$("leaveRoom").onclick = leave;
$("quitGame").onclick = () =>
  modal(
    sessionState.local ? "End practice?" : "Leave match?",
    sessionState.local
      ? "The current practice match will end."
      : sessionState.room?.payment
        ? "Leaving an active paid match forfeits your place. The deposit remains in the prize pool."
        : "Leaving an active match forfeits your place.",
    {
      label: sessionState.local ? "End practice" : "Leave match",
      fn: () => {
        $("modal").close();
        leave();
      },
    },
  );
async function takeAction(action, pawn) {
  if (sessionState.busy || motionActive() || !ownTurn()) return;
  sessionState.busy = true;
  render();
  tone();
  try {
    if (sessionState.local) {
      if (action === "roll") roll(sessionState.game);
      else move(sessionState.game, pawn);
      scheduleBot();
    } else {
      const data = await request("/api/room/" + sessionState.room.id, {
        action,
        pawn,
        version: sessionState.room.version,
      });
      assign(data);
    }
  } catch (e) {
    toast(e.message, "error");
  } finally {
    sessionState.busy = false;
    render();
  }
}
$("rollBtn").onclick = () => takeAction("roll");
setInterval(() => {
  updateFundingClock();
  if (sessionState.game?.phase === "playing" && !sessionState.local) {
    const seconds = Math.max(
      0,
      Math.ceil((sessionState.game.deadline - Date.now()) / 1000),
    );
    $("timerValue").textContent = seconds + "s";
    $("timer").classList.toggle("timer-urgent", seconds <= 8);
  }
}, 250);
initWalletUI();
initPaymentUI();
updatePrize();
render();
routePage(
  location.pathname.startsWith("/leaderboard") ? "leaderboard" : "play",
  false,
);
loadPaymentConfig();
const last = stored("ludo-room", null);
if (last) {
  request("/api/room/" + last)
    .then((data) => {
      if (
        ["waiting", "playing", "finished"].includes(data.game.phase) ||
        data.payment
      ) {
        if (data.payment) {
          sessionState.mode = paidMode(data.payment);
          sessionState.size = data.game.size;
          sessionState.entry = data.payment.entry;
          document
            .querySelectorAll("[data-mode]")
            .forEach((b) =>
              b.classList.toggle(
                "selected",
                b.dataset.mode === sessionState.mode,
              ),
            );
          $("paidPreview").hidden = false;
          document
            .querySelectorAll("[data-entry]")
            .forEach((b) =>
              b.classList.toggle(
                "selected",
                Number(b.dataset.entry) === sessionState.entry,
              ),
            );
          document
            .querySelectorAll("[data-size]")
            .forEach((b) =>
              b.classList.toggle(
                "selected",
                Number(b.dataset.size) === sessionState.size,
              ),
            );
          updatePrize();
        }
        assign(data, true);
        if (data.game.phase !== "finished" || data.payment) syncRoom();
      } else save("ludo-room", null);
    })
    .catch(() => save("ludo-room", null));
}

export {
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
  closeNetworkMenu,
  selectNetworkMode,
  requestModeNetwork,
  ownTurn,
  takeAction,
};
