const COLORS = ["red", "blue", "yellow", "green"];
const LABELS = { red: "Red", blue: "Blue", yellow: "Yellow", green: "Green" };
const ROUTE = [
  [6, 1],
  [6, 2],
  [6, 3],
  [6, 4],
  [6, 5],
  [5, 6],
  [4, 6],
  [3, 6],
  [2, 6],
  [1, 6],
  [0, 6],
  [0, 7],
  [0, 8],
  [1, 8],
  [2, 8],
  [3, 8],
  [4, 8],
  [5, 8],
  [6, 9],
  [6, 10],
  [6, 11],
  [6, 12],
  [6, 13],
  [6, 14],
  [7, 14],
  [8, 14],
  [8, 13],
  [8, 12],
  [8, 11],
  [8, 10],
  [8, 9],
  [9, 8],
  [10, 8],
  [11, 8],
  [12, 8],
  [13, 8],
  [14, 8],
  [14, 7],
  [14, 6],
  [13, 6],
  [12, 6],
  [11, 6],
  [10, 6],
  [9, 6],
  [8, 5],
  [8, 4],
  [8, 3],
  [8, 2],
  [8, 1],
  [8, 0],
  [7, 0],
  [6, 0],
];
const SAFE = new Set([0, 8, 13, 21, 26, 34, 39, 47]);
const LANES = {
  red: [
    [7, 1],
    [7, 2],
    [7, 3],
    [7, 4],
    [7, 5],
    [7, 6],
  ],
  blue: [
    [1, 7],
    [2, 7],
    [3, 7],
    [4, 7],
    [5, 7],
    [6, 7],
  ],
  yellow: [
    [7, 13],
    [7, 12],
    [7, 11],
    [7, 10],
    [7, 9],
    [7, 8],
  ],
  green: [
    [13, 7],
    [12, 7],
    [11, 7],
    [10, 7],
    [9, 7],
    [8, 7],
  ],
};
const BASES = { red: [0, 0], blue: [0, 9], yellow: [9, 9], green: [9, 0] };
const paletteFor = (n) => (n === 2 ? ["red", "yellow"] : COLORS);
function makePlayer(key, name, color, bot = false) {
  return { key, name, color, bot, pawns: [-1, -1, -1, -1], forfeit: false };
}
function createGame(players, size = players.length) {
  return {
    size,
    players,
    phase: players.length === size ? "playing" : "waiting",
    turn: 0,
    die: 0,
    stage: "roll",
    winner: null,
    deadline: Date.now() + 30000,
    log: [],
    moves: 0,
    rolls: 0,
  };
}
function addLog(g, s) {
  g.log.unshift(s);
  g.log = g.log.slice(0, 12);
}
function legal(g) {
  if (g.phase !== "playing" || g.stage !== "move") return [];
  return g.players[g.turn].pawns.flatMap((p, i) =>
    p === -1 ? (g.die === 6 ? [i] : []) : p < 56 && p + g.die <= 56 ? [i] : [],
  );
}
function routeIndex(color, p) {
  return (COLORS.indexOf(color) * 13 + p) % 52;
}
function pawnCoord(color, p, i) {
  if (p < 0) {
    const r = BASES[color][0],
      c = BASES[color][1];
    return [r + 1.75 + Math.floor(i / 2) * 1.8, c + 1.75 + (i % 2) * 1.8];
  }
  if (p >= 51) return LANES[color][p - 51];
  return ROUTE[routeIndex(color, p)];
}
function activePlayer(g) {
  return g.players[g.turn];
}
function next(g, extra = false) {
  if (!extra) {
    do {
      g.turn = (g.turn + 1) % g.players.length;
    } while (g.players[g.turn].forfeit);
  }
  g.stage = "roll";
  g.deadline = Date.now() + 30000;
}
function randomDie() {
  let a = new Uint32Array(1);
  do {
    crypto.getRandomValues(a);
  } while (a[0] >= 4294967292);
  return (a[0] % 6) + 1;
}
function roll(g, d = randomDie()) {
  if (g.phase !== "playing" || g.stage !== "roll")
    throw Error("Wait for your turn.");
  g.die = d;
  g.rolls = (g.rolls || 0) + 1;
  g.stage = "move";
  g.deadline = Date.now() + 30000;
  addLog(g, activePlayer(g).name + " rolled " + d + ".");
  if (!legal(g).length) {
    addLog(g, "No legal move.");
    next(g, d === 6);
  }
  return g;
}
function move(g, i) {
  if (!legal(g).includes(i)) throw Error("That pawn cannot move.");
  const p = activePlayer(g);
  p.pawns[i] = p.pawns[i] < 0 ? 0 : p.pawns[i] + g.die;
  const progress = p.pawns[i];
  g.moves++;
  let capture = false;
  if (progress < 51) {
    const idx = routeIndex(p.color, progress);
    if (!SAFE.has(idx))
      for (const q of g.players) {
        if (q === p || q.forfeit) continue;
        q.pawns = q.pawns.map((v) => {
          if (v >= 0 && v < 51 && routeIndex(q.color, v) === idx) {
            capture = true;
            return -1;
          }
          return v;
        });
      }
  }
  addLog(
    g,
    p.name +
      (progress === 56
        ? " reached home."
        : capture
          ? " captured an opponent!"
          : " moved a pawn."),
  );
  if (p.pawns.every((x) => x === 56)) {
    g.phase = "finished";
    g.winner = p.color;
    g.stage = "done";
    addLog(g, p.name + " wins!");
  } else next(g, g.die === 6 || capture || progress === 56);
  return g;
}
function autoMove(g) {
  if (g.phase !== "playing") return;
  if (g.stage === "roll") roll(g);
  if (g.stage === "move") {
    const v = legal(g);
    if (v.length) {
      const p = activePlayer(g);
      let selected = v.find((i) => p.pawns[i] === -1);
      if (selected === undefined)
        selected = v.reduce((a, b) => (p.pawns[a] >= p.pawns[b] ? a : b));
      move(g, selected);
    }
  }
}
function forfeit(g, i) {
  if (g.phase !== "playing") return;
  g.players[i].forfeit = true;
  g.players[i].pawns = [-1, -1, -1, -1];
  const remain = g.players.filter((p) => !p.forfeit);
  addLog(g, g.players[i].name + " left the match.");
  if (remain.length === 1) {
    g.phase = "finished";
    g.stage = "done";
    g.winner = remain[0].color;
  } else if (g.turn === i) next(g);
}

export {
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
};
