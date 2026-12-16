import { sessionState } from "./state.js";
import {
  $,
  el,
  toast,
  render,
  ownTurn,
  takeAction,
  myIndex,
} from "./controller.js";
import { currentPage } from "../leaderboard/controller.js";
import {
  COLORS,
  LABELS,
  ROUTE,
  SAFE,
  LANES,
  BASES,
  paletteFor,
  makePlayer,
  pawnCoord,
  routeIndex,
  legal,
  activePlayer,
} from "../../domain/game/engine.js";
import { planPawnMotion, captureArc } from "./pawn-motion.js";

function tileAt(r, c, cl, char) {
  const t = el("div", "tile " + (cl || ""), char || "");
  t.style.left = (c / 15) * 100 + "%";
  t.style.top = (r / 15) * 100 + "%";
  return t;
}
const reducedMotion = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const pawnNodes = new Map(),
  previousPawns = new Map(),
  activePawnAnimations = new WeakMap();
let motionUntil = 0,
  motionTimer = null,
  resultTimer = null;
function motionActive() {
  return performance.now() < motionUntil;
}
function clearMotion() {
  lastRolls = null;
  clearTimeout(motionTimer);
  clearTimeout(resultTimer);
  motionUntil = 0;
  previousPawns.clear();
  for (const token of pawnNodes.values()) {
    token.getAnimations().forEach((a) => a.cancel());
    token.classList.remove("in-motion", "captured-motion");
    activePawnAnimations.delete(token);
  }
  $("board")
    .querySelectorAll(".landing-ring,.pawn-fx")
    .forEach((n) => n.remove());
}
function holdMotion(ms) {
  motionUntil = Math.max(motionUntil, performance.now() + ms);
  clearTimeout(motionTimer);
  motionTimer = setTimeout(
    () => {
      motionUntil = 0;
      render();
    },
    Math.max(0, motionUntil - performance.now()) + 12,
  );
}
function positionAt(r, c) {
  return {
    left: ((c + 0.5) / 15) * 100 + "%",
    top: ((r + 0.5) / 15) * 100 + "%",
  };
}
function boardEffect(node, r, c, delay, life) {
  node.setAttribute("aria-hidden", "true");
  Object.assign(node.style, positionAt(r, c));
  node.style.setProperty("--fx-delay", delay + "ms");
  $("board").append(node);
  setTimeout(() => node.remove(), delay + life + 48);
}
function pulseLanding(r, c, color, delay, finished) {
  const ring = el(
    "span",
    "landing-ring " + color + (finished ? " home-ring" : ""),
  );
  ring.style.animationDelay = delay + "ms";
  boardEffect(ring, r, c, delay, 420);
}
function createCaptureEffects(from, to, color, delay, duration) {
  const burst = el("span", "pawn-fx capture-impact " + color);
  for (let j = 0; j < 6; j++) {
    const spark = el("i");
    spark.style.setProperty("--angle", j * 60 + "deg");
    burst.append(spark);
  }
  boardEffect(burst, from.r, from.c, delay, 440);
  for (let j = 1; j <= 4; j++) {
    const t = j / 5,
      at = captureArc(from, to, t);
    boardEffect(
      el("span", "pawn-fx capture-trail " + color),
      at.r,
      at.c,
      delay + 120 + t * (duration - 190),
      310,
    );
  }
  const ring = el("span", "pawn-fx yard-return " + color);
  boardEffect(ring, to.r, to.c, delay + duration - 90, 390);
}
function celebratePawn(r, c, color, delay) {
  const fx = el("span", "pawn-fx pawn-home-celebration " + color);
  const halo = el("i", "home-halo");
  fx.append(halo);
  for (let j = 0; j < 8; j++) {
    const spark = el("i", "home-spark", j % 2 ? "✦" : "✧");
    spark.style.setProperty("--angle", j * 45 + "deg");
    fx.append(spark);
  }
  fx.append(el("span", "pawn-home-label", "HOME!"));
  boardEffect(fx, r, c, delay, 830);
}
function animatePawn(plan) {
  const { token, from, to, color, i, kind, delay, duration, celebrate } = plan;
  activePawnAnimations.get(token)?.cancel();
  if (
    reducedMotion() ||
    $("playView").hidden ||
    typeof token.animate !== "function" ||
    kind === "instant"
  )
    return 0;
  const baseSize = from.v < 0 ? "10.6%" : "6%",
    endSize = to.v < 0 ? "10.6%" : "6%";
  const start = {
    ...positionAt(from.r, from.c),
    width: baseSize,
    height: baseSize,
    transform: "translateY(0) scale(1)",
    opacity: 1,
    offset: 0,
  };
  const end = {
    ...positionAt(to.r, to.c),
    width: endSize,
    height: endSize,
    transform: "translateY(0) scale(1)",
    opacity: 1,
    offset: 1,
  };
  const frames = [start];
  if (kind === "capture") {
    // Impact, lift, curved return and a soft landing. Keep the victim at its old
    // square during the attacker's move, even though the game state has updated.
    frames.push(
      { ...start, transform: "translateX(-3px) scale(.82)", offset: 0.1 },
      { ...start, transform: "translateY(-7px) scale(1.08)", offset: 0.19 },
    );
    for (let j = 1; j <= 5; j++) {
      const t = j / 6,
        at = captureArc(from, to, t);
      frames.push({
        ...positionAt(at.r, at.c),
        width: "6%",
        height: "6%",
        transform:
          "translateY(" +
          (-12 * Math.sin(Math.PI * t)).toFixed(1) +
          "px) scale(" +
          (0.88 + 0.13 * Math.sin(Math.PI * t)).toFixed(2) +
          ")",
        opacity: 1,
        offset: 0.19 + t * 0.66,
      });
    }
    frames.push(
      { ...end, transform: "translateY(-5px) scale(.90)", offset: 0.87 },
      { ...end, transform: "translateY(1px) scale(1.12)", offset: 0.94 },
    );
    createCaptureEffects(from, to, color, delay, duration);
  } else if (kind === "advance") {
    const path = [];
    if (from.v < 0 || to.v - from.v > 12) {
      path.push([to.r, to.c]);
    } else {
      for (let v = from.v + 1; v <= to.v; v++)
        path.push(v === to.v ? [to.r, to.c] : pawnCoord(color, v, i));
    }
    path.forEach(([r, c], j) => {
      const prior = j === 0 ? [from.r, from.c] : path[j - 1];
      frames.push({
        ...positionAt((r + prior[0]) / 2, (c + prior[1]) / 2),
        width: "6%",
        height: "6%",
        transform: "translateY(-5px) scale(1.12)",
        offset: (j + 0.5) / path.length,
      });
      if (j < path.length - 1)
        frames.push({
          ...positionAt(r, c),
          width: "6%",
          height: "6%",
          transform: "translateY(0) scale(1)",
          offset: (j + 1) / path.length,
        });
    });
    if (celebrate) celebratePawn(to.r, to.c, color, duration);
    else pulseLanding(to.r, to.c, color, Math.max(0, duration - 60), false);
  }
  frames.push(end);
  const animation = token.animate(frames, {
    duration,
    delay,
    easing: kind === "capture" ? "linear" : "ease-in-out",
    fill: "backwards",
  });
  animation.id = "pawn-motion";
  activePawnAnimations.set(token, animation);
  token.classList.add("in-motion");
  token.classList.toggle("captured-motion", kind === "capture");
  animation.onfinish = animation.oncancel = () => {
    if (activePawnAnimations.get(token) === animation) {
      activePawnAnimations.delete(token);
      token.classList.remove("in-motion", "captured-motion");
    }
  };
  return delay + duration + (celebrate ? 760 : kind === "capture" ? 160 : 0);
}
function boardDraw() {
  const board = $("board");
  if (!pawnNodes.size) {
    const cells = new Map();
    ROUTE.forEach(([r, c], idx) => {
      const start = idx % 13 === 0;
      const cl = start
        ? "start " + COLORS[idx / 13]
        : SAFE.has(idx)
          ? "safe " + COLORS[Math.floor(idx / 13)]
          : "";
      cells.set(r + "," + c, tileAt(r, c, cl, SAFE.has(idx) ? "★" : ""));
    });
    for (const color of COLORS) {
      LANES[color]
        .slice(0, 5)
        .forEach(([r, c]) =>
          cells.set(r + "," + c, tileAt(r, c, "lane " + color, "")),
        );
      const [r, c] = BASES[color],
        h = el("div", "home " + color);
      h.style.left = (c / 15) * 100 + "%";
      h.style.top = (r / 15) * 100 + "%";
      h.append(
        el("div", "home-box"),
        el("div", "home-label", color.toUpperCase()),
      );
      board.append(h);
    }
    for (const t of cells.values()) board.append(t);
    const center = el("div", "center");
    for (const color of COLORS) center.append(el("div", "tri " + color));
    center.append(el("div", "center-dot", "✳︎"));
    board.append(center);
    for (const color of COLORS)
      for (let i = 0; i < 4; i++) {
        const token = el("button", "pawn " + color);
        token.type = "button";
        token.onclick = () => takeAction("move", i);
        pawnNodes.set(color + i, token);
        board.append(token);
      }
  }
  const ps =
    sessionState.game?.players ||
    paletteFor(sessionState.size).map((c) => makePlayer("", LABELS[c], c));
  const allowed = ownTurn() ? legal(sessionState.game) : [];
  const occupied = new Map(),
    changes = [];
  let longest = 0;
  for (const color of COLORS) {
    const p = ps.find((x) => x.color === color);
    for (let i = 0; i < 4; i++) {
      const v = p ? p.pawns[i] : -1;
      let [r, c] = pawnCoord(color, v, i);
      const coords = r + "," + c;
      const stack = occupied.get(coords) || 0;
      occupied.set(coords, stack + 1);
      if (stack) {
        c += Math.min(stack, 3) * 0.12;
        r -= Math.min(stack, 3) * 0.12;
      }
      const token = pawnNodes.get(color + i),
        prev = previousPawns.get(color + i),
        to = { r, c, v };
      for (const [className, value] of [
        ["home-pawn", v < 0],
        ["finished", v === 56],
        ["preview-empty", !p],
      ])
        token.classList.toggle(className, value);
      Object.assign(token.style, positionAt(r, c));
      token.setAttribute(
        "aria-label",
        LABELS[color] +
          " pawn " +
          (i + 1) +
          (v < 0 ? ", in yard" : v === 56 ? ", home" : ", on track"),
      );
      if (prev && (prev.r !== r || prev.c !== c || prev.v !== v))
        changes.push({
          token,
          from: prev,
          to,
          color,
          i,
          present: !!p,
          forfeited: !!p?.forfeit,
        });
      previousPawns.set(color + i, to);
    }
  }
  for (const plan of planPawnMotion(changes, routeIndex))
    longest = Math.max(longest, animatePawn(plan));
  if (longest) holdMotion(longest);
  for (const color of COLORS)
    for (let i = 0; i < 4; i++) {
      const token = pawnNodes.get(color + i);
      const p = ps.find((x) => x.color === color);
      const playable =
        !!p &&
        p === sessionState.game?.players[myIndex()] &&
        allowed.includes(i) &&
        !sessionState.busy &&
        !motionActive();
      token.classList.toggle("playable", playable);
      token.disabled = !playable;
    }
}
const dots = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};
let lastDice = null,
  lastRolls = null;
function drawDice(d) {
  const dice = $("dice");
  const changed =
    sessionState.game?.rolls != null &&
    lastRolls != null &&
    sessionState.game.rolls > lastRolls;
  lastRolls = sessionState.game?.rolls ?? null;
  if (changed && !reducedMotion() && !$("playView").hidden) {
    dice.getAnimations().forEach((a) => a.cancel());
    dice.animate(
      [
        { transform: "rotate(0) scale(1)" },
        { transform: "rotate(-16deg) scale(.88)" },
        { transform: "rotate(13deg) scale(1.13)" },
        { transform: "rotate(0) scale(1)" },
      ],
      { duration: 420, easing: "cubic-bezier(.2,.8,.2,1)" },
    );
  }
  if (lastDice === d) return;
  lastDice = d;
  dice.replaceChildren();
  for (let i = 0; i < 9; i++)
    dice.append(el("span", dots[d || 1].includes(i) ? "pip" : ""));
  dice.setAttribute("aria-label", "Dice showing " + (d || 1));
}
let kickoffActive = false,
  kickoffTimer = null;
function stopKickoff() {
  clearTimeout(kickoffTimer);
  kickoffTimer = null;
  kickoffActive = false;
  $("kickoff").hidden = true;
}
function startKickoff() {
  stopKickoff();
  const paid = !!sessionState.room?.payment;
  const title = paid ? "All deposits confirmed" : "Match ready";
  toast(
    paid
      ? "Escrow is fully funded. Match unlocked."
      : sessionState.local
        ? "Practice match started."
        : "All players ready. Match started.",
    "success",
  );
  if (
    reducedMotion() ||
    currentPage !== "play" ||
    sessionState.game.moves > 0 ||
    sessionState.game.rolls > 0
  )
    return;
  kickoffActive = true;
  $("kickoff").hidden = false;
  $("kickoffTitle").textContent = title;
  $("kickoffDetail").textContent = paid
    ? "Test USDC secured in escrow"
    : "Get ready to roll";
  const sequence = ["3", "2", "1", "GO!"];
  let i = 0;
  function nextFrame() {
    if (sessionState.game?.phase !== "playing") {
      stopKickoff();
      return;
    }
    const number = $("kickoffNumber");
    number.textContent = sequence[i];
    number.getAnimations().forEach((a) => a.cancel());
    number.animate(
      [
        { opacity: 0, transform: "scale(.64)" },
        { opacity: 1, transform: "scale(1.13)" },
        { opacity: 1, transform: "scale(1)" },
      ],
      { duration: 430, easing: "cubic-bezier(.18,.8,.3,1)" },
    );
    kickoffTimer = setTimeout(
      () => {
        i++;
        if (i < sequence.length) nextFrame();
        else {
          stopKickoff();
          render();
        }
      },
      i === 3 ? 420 : 660,
    );
  }
  nextFrame();
}

export function motionRemaining() {
  return Math.max(0, motionUntil - performance.now());
}
export function afterMotion(callback) {
  clearTimeout(resultTimer);
  resultTimer = setTimeout(callback, motionRemaining() + 180);
}

export {
  reducedMotion,
  motionActive,
  clearMotion,
  boardDraw,
  drawDice,
  kickoffActive,
  stopKickoff,
  startKickoff,
};
