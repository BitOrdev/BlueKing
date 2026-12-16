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
} from "../domain/game/engine.js";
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
} from "../domain/payments/index.js";
import { json } from "./http.js";
import {
  publicRoom,
  getRoom,
  updateRoom,
  insertRoom,
  validKey,
  sanitizeName,
  addToRoom,
} from "./rooms/repository.js";
import { leaderboard } from "./leaderboard/service.js";
import {
  paymentContext,
  publicPaymentConfig,
  mainnetConfig,
} from "./payments/escrow.js";
import { enterPaid, paidRoomRequest } from "./payments/matches.js";

async function api(req, env, url) {
  const supported =
    /^\/api\/(?:mainnet\/(?:config|match)|testnet\/(?:config|match)|leaderboard|match|room\/[A-Z0-9]{10})$/;
  if (!supported.test(url.pathname)) return json({ error: "Not found" }, 404);
  if (!env.DB)
    return json(
      {
        error:
          "Online matchmaking storage is unavailable. Practice mode remains available.",
      },
      503,
    );
  const db = env.DB;
  const key = req.headers.get("X-Player-Key");
  if (!validKey(key)) return json({ error: "Invalid player session." }, 401);
  const path = url.pathname;
  if (path === "/api/mainnet/config" && req.method === "GET")
    return json(await mainnetConfig(env));
  if (path === "/api/mainnet/match" && req.method === "POST")
    return enterPaid(
      req,
      env,
      key,
      paymentContext(env, "mainnet"),
      "mainnet",
    );
  if (path === "/api/leaderboard" && req.method === "GET")
    return json(
      await leaderboard(
        db,
        key,
        url.searchParams.get("wallet"),
        url.searchParams.get("mode") === "mainnet" ? "mainnet" : "testnet",
      ),
    );
  if (path === "/api/testnet/config" && req.method === "GET")
    return json(publicPaymentConfig(paymentContext(env)));
  if (path === "/api/testnet/match" && req.method === "POST")
    return enterPaid(req, env, key, paymentContext(env));
  if (path === "/api/match" && req.method === "POST") {
    const body = await req.json();
    if (body.mode !== undefined && body.mode !== "free")
      return json(
        { error: "Choose Free Play for this matchmaking endpoint." },
        409,
      );
    const name = sanitizeName(body.name),
      size = Number(body.size);
    if (body.code) {
      const id = String(body.code).trim().toUpperCase();
      for (let tries = 0; tries < 4; tries++) {
        const row = await getRoom(db, id);
        if (!row) return json({ error: "Room not found." }, 404);
        const g = JSON.parse(row.state);
        if (g.payment)
          return json(
            {
              error:
                "This is a paid room. Choose the matching network and entry amount.",
            },
            409,
          );
        if (g.players.some((p) => p.key === key))
          return json(publicRoom(row, g, key));
        const result = await addToRoom(db, row, key, name);
        if (result) return json(result);
        if (g.phase !== "waiting" || Date.now() - row.updated > 300000)
          return json(
            { error: "Room is full, expired or already started." },
            409,
          );
      }
      return json({ error: "Room changed. Try joining again." }, 409);
    }
    if (![2, 4].includes(size))
      return json({ error: "Choose 2 or 4 players." }, 400);
    if (!body.private) {
      for (let tries = 0; tries < 3; tries++) {
        const rows = await db
          .prepare(
            "SELECT * FROM rooms WHERE size=? AND private=0 AND status='waiting' AND updated>? ORDER BY updated ASC LIMIT 10",
          )
          .bind(size, Date.now() - 300000)
          .all();
        for (const r of rows.results) {
          const result = await addToRoom(db, r, key, name);
          if (result) return json(result);
        }
        if (!rows.results.length) break;
      }
    }
    return json(await insertRoom(db, key, name, size, !!body.private));
  }
  const m = path.match(/^\/api\/room\/([A-Z0-9]{10})$/);
  if (!m) return json({ error: "Not found" }, 404);
  const id = m[1];
  const body = req.method === "POST" ? await req.json() : null;
  for (let tries = 0; tries < 5; tries++) {
    const row = await getRoom(db, id);
    if (!row) return json({ error: "Room no longer exists." }, 404);
    const g = JSON.parse(row.state);
    if (g.payment) {
      return paidRoomRequest(
        db,
        id,
        key,
        body,
        paymentContext(env, paidMode(g.payment)),
      );
    }
    const index = g.players.findIndex((p) => p.key === key);
    if (index < 0) return json({ error: "You are not in this room." }, 403);
    let changed = false;
    if (g.phase === "playing" && Date.now() >= g.deadline) {
      autoMove(g);
      addLog(g, "Turn timer: automatic action.");
      changed = true;
    }
    if (body && !changed) {
      if (body.action === "leave") {
        if (g.phase === "waiting") {
          g.players.splice(index, 1);
          if (!g.players.length) {
            g.phase = "cancelled";
          } else {
            g.players.forEach((p, i) => (p.color = paletteFor(g.size)[i]));
          }
          changed = true;
        } else if (g.phase === "playing") {
          forfeit(g, index);
          changed = true;
        }
      } else {
        if (
          g.phase !== "playing" ||
          g.turn !== index ||
          g.players[index].forfeit
        )
          return json({ error: "It is not your turn." }, 409);
        if (body.version !== row.version)
          return json({ error: "The match changed. Try again." }, 409);
        try {
          if (body.action === "roll") roll(g);
          else if (body.action === "move") move(g, Number(body.pawn));
          else return json({ error: "Invalid action." }, 400);
          changed = true;
        } catch (e) {
          return json({ error: e.message }, 400);
        }
      }
    }
    if (!changed) {
      if (g.phase === "waiting" && Date.now() - row.updated > 300000)
        return json({ error: "This room no longer exists (expired)." }, 404);
      return json(publicRoom(row, g, key));
    }
    if (await updateRoom(db, row, g)) {
      if (
        body?.action === "leave" &&
        (!g.players.some((p) => p.key === key) || g.players[index]?.forfeit)
      )
        return json({ left: true });
      return json(publicRoom({ ...row, version: row.version + 1 }, g, key));
    }
  }
  return json({ error: "The room is busy. Try again." }, 409);
}

export default {
  async fetch(req, env) {
    try {
      return await api(req, env, new URL(req.url));
    } catch (error) {
      console.error(error);
      return json(
        { error: "Unable to connect to the match server. Please try again." },
        500,
      );
    }
  },
};
