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
import { json } from "../http.js";
import {
  publicRoom,
  getRoom,
  updateRoom,
  sanitizeName,
} from "../rooms/repository.js";
import {
  PAYMENT_ALLOWED,
  JOIN_WINDOW,
  CONFIRMATIONS,
  paymentContext,
  publicPaymentConfig,
  verifyPaymentContext,
  validateWallet,
} from "./escrow.js";
import { isAddress, toHex, keccak256, getAddress } from "viem";
async function paidEnvelope(row, g, key, ctx, includeAdmission = false) {
  const body = publicRoom(row, g, key),
    me = g.players.find((p) => p.key === key),
    p = g.payment;
  body.payment = {
    ...publicPaymentConfig(ctx, paidMode(p)),
    matchId: p.matchId,
    entry: p.entry,
    joinDeadline: p.joinDeadline,
    settleDeadline: p.settleDeadline || null,
    status: p.status,
    funded: p.funded || [],
    wallet: me?.wallet || null,
    txHash: p.txHash || null,
    refundClaimed: !!me?.refundClaimed,
    canSettle: false,
    canDeposit: false,
    canLeave: false,
    admissionIssued: me?.admissionIssued !== false,
    closedReason: p.closedReason || null,
    refundAvailableAt: p.settleDeadline || p.joinDeadline,
  };
  const now = Math.floor(Date.now() / 1000);
  if (me && !me.funded && g.phase === "waiting" && p.status === "funding") {
    body.payment.canLeave = true;
    body.payment.canDeposit =
      p.joinDeadline > now && ctx?.launchEnabled === true;
  }
  if (body.payment.canDeposit && me.admissionIssued === true) {
    if (includeAdmission) {
      body.payment.joinSignature = await ctx.oracle.signTypedData({
        domain: domainFor(ctx.address, ctx.mode),
        types: JOIN_TYPES,
        primaryType: "Join",
        message: {
          matchId: p.matchId,
          player: me.wallet,
          size: g.size,
          entry: units(p.entry),
          joinDeadline: BigInt(p.joinDeadline),
        },
      });
    }
  }
  if (
    g.phase === "finished" &&
    p.status === "awaiting_settlement" &&
    p.settleDeadline > now &&
    ctx?.oracle
  ) {
    const winner = g.players.find((x) => x.color === g.winner);
    if (winner?.wallet) {
      body.payment.winner = winner.wallet;
      body.payment.resultSignature = await ctx.oracle.signTypedData({
        domain: domainFor(ctx.address, ctx.mode),
        types: RESULT_TYPES,
        primaryType: "Result",
        message: { matchId: p.matchId, winner: winner.wallet },
      });
      body.payment.canSettle = true;
    }
  }
  return body;
}
async function createPaidRoom(db, key, name, size, entry, priv, wallet, ctx) {
  const id = crypto.randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase();
  const player = {
    ...makePlayer(key, name, paletteFor(size)[0]),
    wallet,
    funded: false,
    admissionIssued: false,
  };
  const g = createGame([player], size);
  g.phase = "waiting";
  g.payment = {
    mode: ctx.mode,
    escrow: ctx.address,
    chainId: ctx.chainId,
    matchId: toHex(crypto.getRandomValues(new Uint8Array(32))),
    entry,
    joinDeadline: Math.floor(Date.now() / 1000) + JOIN_WINDOW,
    settleDeadline: null,
    status: "funding",
    funded: [],
  };
  const row = { id, size, private: priv ? 1 : 0, version: 0 };
  await db
    .prepare(
      "INSERT INTO rooms (id,size,private,status,version,updated,state) VALUES (?,?,?,?,?,?,?)",
    )
    .bind(
      id,
      size,
      row.private,
      "paid_waiting",
      0,
      Date.now(),
      JSON.stringify(g),
    )
    .run();
  return paidEnvelope(row, g, key, ctx);
}
async function addPaidPlayer(db, row, key, name, wallet, ctx) {
  const g = JSON.parse(row.state);
  if (
    !g.payment ||
    paidMode(g.payment) !== ctx.mode ||
    !["waiting", "playing"].includes(g.phase)
  )
    return null;
  const existing = g.players.find(
    (p) => p.key === key || sameWallet(p.wallet, wallet),
  );
  if (existing) {
    if (existing.key !== key || !sameWallet(existing.wallet, wallet))
      throw Error("This wallet already reserved a seat using another session.");
    return paidEnvelope(row, g, key, ctx);
  }
  if (
    g.phase !== "waiting" ||
    g.payment.joinDeadline <= Math.floor(Date.now() / 1000) ||
    g.players.length >= g.size
  )
    return null;
  const color = paletteFor(g.size).find(
    (c) => !g.players.some((p) => p.color === c),
  );
  g.players.push({
    ...makePlayer(key, name, color),
    wallet,
    funded: false,
    admissionIssued: false,
  });
  return (await updateRoom(db, row, g))
    ? paidEnvelope({ ...row, version: row.version + 1 }, g, key, ctx)
    : null;
}
async function enterPaid(req, env, key, ctx, mode = "testnet") {
  if (!ctx?.launchEnabled)
    return json(
      {
        error:
          "Paid " +
          mode +
          " admission is disabled. No funds have been requested.",
      },
      503,
    );
  if (!env.DB) return json({ error: "Match storage unavailable." }, 503);
  try {
    await verifyPaymentContext(ctx);
  } catch (e) {
    return json({ error: e.message }, 503);
  }
  const body = await req.json();
  if ((mode === "mainnet" || body.mode !== undefined) && body.mode !== mode)
    return json(
      { error: "Choose the matching network for this matchmaking endpoint." },
      409,
    );
  const size = Number(body.size),
    entry = Number(body.entry),
    name = sanitizeName(body.name),
    priv = !!body.private;
  let wallet;
  try {
    wallet = await validateWallet(body, key, mode);
  } catch (e) {
    return json({ error: e.message }, 401);
  }
  const db = env.DB;
  if (body.code) {
    const id = String(body.code).trim().toUpperCase();
    if (!/^[A-Z0-9]{10}$/.test(id))
      return json({ error: "Invalid room code." }, 400);
    for (let i = 0; i < 4; i++) {
      const row = await getRoom(db, id);
      if (!row) return json({ error: "Room not found." }, 404);
      const g = JSON.parse(row.state);
      if (!g.payment)
        return json(
          { error: "This is a free room. Choose Free Play to join." },
          409,
        );
      if (paidMode(g.payment) !== mode)
        return json(
          { error: "This room belongs to a different network." },
          409,
        );
      if (g.payment.entry !== entry || g.size !== size)
        return json(
          {
            error:
              "Select the same entry amount and player count as the room host.",
          },
          409,
        );
      try {
        const result = await addPaidPlayer(db, row, key, name, wallet, ctx);
        if (result) return json(result);
      } catch (e) {
        return json({ error: e.message }, 409);
      }
    }
    return json({ error: "Room is full, expired, or started." }, 409);
  }
  if (![2, 4].includes(size) || !PAYMENT_ALLOWED.includes(entry))
    return json({ error: "Select a valid paid entry and player count." }, 400);
  // Resume existing reservations rather than creating another deposit obligation.
  const own = await db
    .prepare(
      "SELECT * FROM rooms WHERE status LIKE 'paid_%' AND COALESCE(json_extract(state,'$.payment.mode'),'testnet')=? AND json_extract(state,'$.payment.joinDeadline')>? AND EXISTS (SELECT 1 FROM json_each(state,'$.players') WHERE json_extract(value,'$.key')=? OR lower(json_extract(value,'$.wallet'))=lower(?)) ORDER BY updated DESC LIMIT 5",
    )
    .bind(mode, Math.floor(Date.now() / 1000), key, wallet)
    .all();
  for (const r of own.results) {
    const g = JSON.parse(r.state);
    if (g.phase === "waiting" || g.phase === "playing") {
      try {
        const result = await addPaidPlayer(db, r, key, name, wallet, ctx);
        if (result) return json(result);
      } catch (e) {
        return json({ error: e.message }, 409);
      }
    }
  }
  if (!priv) {
    for (let i = 0; i < 3; i++) {
      const rows = await db
        .prepare(
          "SELECT * FROM rooms WHERE size=? AND private=0 AND status='paid_waiting' AND COALESCE(json_extract(state,'$.payment.mode'),'testnet')=? AND json_extract(state,'$.payment.entry')=? AND json_extract(state,'$.payment.joinDeadline')>? ORDER BY updated ASC LIMIT 10",
        )
        .bind(size, mode, entry, Math.floor(Date.now() / 1000))
        .all();
      for (const row of rows.results) {
        try {
          const result = await addPaidPlayer(db, row, key, name, wallet, ctx);
          if (result) return json(result);
        } catch (e) {
          return json({ error: e.message }, 409);
        }
      }
      if (!rows.results.length) break;
    }
  }
  return json(
    await createPaidRoom(db, key, name, size, entry, priv, wallet, ctx),
  );
}
async function chainMatch(ctx, matchId) {
  const latest = await ctx.publicClient.getBlockNumber(),
    blockNumber =
      latest > BigInt(CONFIRMATIONS - 1)
        ? latest - BigInt(CONFIRMATIONS - 1)
        : 0n;
  const [
    state,
    size,
    entry,
    joinDeadline,
    settleDeadline,
    winner,
    participants,
  ] = await ctx.publicClient.readContract({
    address: ctx.address,
    abi: PAYMENT_ABI,
    functionName: "getMatch",
    args: [matchId],
    blockNumber,
  });
  const chainTime = Number(
    (await ctx.publicClient.getBlock({ blockNumber })).timestamp,
  );
  return {
    state,
    size,
    entry,
    joinDeadline: Number(joinDeadline),
    settleDeadline: Number(settleDeadline),
    winner,
    participants,
    blockNumber,
    chainTime,
  };
}
// The only source of funding truth is the confirmed escrow participant list.
function fullPaidFunding(g) {
  const p = g.payment,
    players = g.players || [],
    funded = p?.funded || [];
  if (
    !p ||
    !PAYMENT_ALLOWED.includes(p.entry) ||
    players.length !== g.size ||
    funded.length !== g.size ||
    !p.settleDeadline
  )
    return false;
  const fundedWallets = new Set(funded.map((w) => String(w).toLowerCase()));
  const seatWallets = new Set(
    players.map((x) => String(x.wallet).toLowerCase()),
  );
  return (
    fundedWallets.size === g.size &&
    seatWallets.size === g.size &&
    players.every(
      (x) =>
        x.funded === true &&
        isAddress(x.wallet || "") &&
        fundedWallets.has(x.wallet.toLowerCase()),
    )
  );
}
function paidGameReady(g) {
  return (
    g.phase === "playing" &&
    g.payment?.status === "funded" &&
    fullPaidFunding(g)
  );
}
async function syncPaid(g, ctx, player, force = false) {
  const p = g.payment,
    now = Math.floor(Date.now() / 1000),
    before = JSON.stringify(g);
  if (!force && paidGameReady(g) && p.settleDeadline > now) return false; // already confirmed full; no RPC for every move
  if (p.status === "settled") return false;
  const c = await chainMatch(ctx, p.matchId);
  if (c.state !== 0) {
    if (
      c.size !== g.size ||
      c.entry !== units(p.entry) ||
      c.joinDeadline !== p.joinDeadline
    )
      throw Error("Escrow match parameters differ. Play is blocked.");
    if (
      c.participants.some(
        (w) => !g.players.some((x) => sameWallet(x.wallet, w)),
      )
    )
      throw Error(
        "Unexpected on-chain participant. Match is blocked until refund.",
      );
  }
  p.funded = c.participants;
  p.settleDeadline = c.settleDeadline || null;
  for (const x of g.players)
    x.funded = c.participants.some((w) => sameWallet(w, x.wallet));
  if (c.state === 3) {
    const win = g.players.find((x) => x.color === g.winner);
    if (!win || !sameWallet(win.wallet, c.winner))
      throw Error("On-chain result does not match server result.");
    p.status = "settled";
  } else if (
    c.state === 4 ||
    (c.state <= 1 && c.chainTime >= p.joinDeadline) ||
    (c.state === 2 && c.chainTime >= c.settleDeadline)
  ) {
    p.status = "refundable";
    if (g.phase !== "finished") g.phase = "cancelled";
    if (player?.funded)
      player.refundClaimed = await ctx.publicClient.readContract({
        address: ctx.address,
        abi: PAYMENT_ABI,
        functionName: "refunded",
        args: [p.matchId, player.wallet],
        blockNumber: c.blockNumber,
      });
  } else if (g.phase === "cancelled") {
    // Never reopen a retired room, even if an old admission signature is used.
    p.status = "closed";
  } else if (c.state === 2 && fullPaidFunding(g)) {
    if (g.phase === "waiting") {
      g.phase = "playing";
      g.deadline = Date.now() + 30000;
      addLog(g, "All " + ctx.currency + " deposits confirmed. Match started.");
    }
    p.status = g.phase === "finished" ? "awaiting_settlement" : "funded";
  } else if (g.phase === "playing" || g.phase === "waiting") {
    // Incomplete funding (including a reservation or an allowance) never grants a turn.
    if (g.phase === "playing") {
      g.phase = "waiting";
      g.deadline = 0;
      addLog(g, "Funding confirmation incomplete. Match locked.");
    }
    p.status = "funding";
  }
  return before !== JSON.stringify(g);
}
async function paidRoomRequest(db, id, key, body, ctx) {
  let verified = false;
  for (let i = 0; i < 5; i++) {
    let row = await getRoom(db, id);
    if (!row) return json({ error: "Room not found." }, 404);
    let g = JSON.parse(row.state);
    if (!g.payment) return json({ error: "Not a paid room." }, 409);
    if (
      ctx &&
      (paidMode(g.payment) !== ctx.mode ||
        (g.payment.escrow && !sameWallet(g.payment.escrow, ctx.address)) ||
        (g.payment.chainId && g.payment.chainId !== ctx.chainId))
    )
      return json(
        { error: "Room escrow or chain mismatch. Payments are blocked." },
        409,
      );
    const index = g.players.findIndex((x) => x.key === key);
    if (index < 0) return json({ error: "You are not in this room." }, 403);
    const unpaidExit =
      body?.action === "leave_unfunded" ||
      (body?.action === "leave" && g.phase === "waiting");
    const player = g.players[index];
    if (
      unpaidExit &&
      g.phase === "waiting" &&
      player.admissionIssued === false &&
      !player.funded
    ) {
      // A new reservation cannot have deposited: no on-chain admission was ever signed.
      // Optimistic locking prevents an authorization from racing the removal.
      g.players.splice(index, 1);
      if (g.players.length === 0) {
        g.phase = "cancelled";
        g.payment.status = "closed";
        g.payment.closedReason =
          "Room closed before any deposit authorization.";
      }
      addLog(g, player.name + " left before depositing.");
      if (!(await updateRoom(db, row, g))) continue;
      return json({ left: true, retired: false });
    }
    if (!verified) {
      try {
        await verifyPaymentContext(ctx);
        verified = true;
      } catch (e) {
        return json({ error: e.message }, 503);
      }
    }
    let changed;
    try {
      changed = await syncPaid(
        g,
        ctx,
        player,
        unpaidExit ||
          ["payment_sync", "authorize_deposit"].includes(body?.action),
      );
    } catch (e) {
      return json(
        {
          error:
            "Unable to verify escrow. Please retry. Game funds are not moved.",
        },
        503,
      );
    }
    if (unpaidExit) {
      // Legacy reservations and cancelled wallet prompts can have an outstanding signed admission.
      // Check the latest block too, so an unconfirmed deposit cannot be mistaken for an unpaid seat.
      let latestPaid;
      try {
        latestPaid =
          player.funded ||
          (await ctx.publicClient.readContract({
            address: ctx.address,
            abi: PAYMENT_ABI,
            functionName: "deposited",
            args: [g.payment.matchId, player.wallet],
          }));
      } catch {
        return json(
          {
            error:
              "Unable to check whether your deposit was sent. Refresh and retry.",
          },
          503,
        );
      }
      if (latestPaid || g.phase === "playing" || g.phase === "finished") {
        if (changed && !(await updateRoom(db, row, g))) continue;
        return json(
          {
            error:
              "Deposit detected. Your seat remains secured; this is not an unpaid exit.",
          },
          409,
        );
      }
      if (g.phase === "waiting") {
        // Do not recycle a seat with an already-issued signature; the old match ID is retired.
        // Existing players can recover funds when the original contract deadline allows.
        g.phase = "cancelled";
        g.payment.status = "closed";
        g.payment.closedReason =
          "An unpaid player left after an admission was issued. This room cannot start.";
        player.leftUnfunded = true;
        addLog(g, player.name + " left before depositing. Room closed.");
        changed = true;
      }
      if (g.phase !== "cancelled")
        return json(
          { error: "This room cannot be left as an unpaid reservation." },
          409,
        );
      if (changed && !(await updateRoom(db, row, g))) continue;
      return json({ left: true, retired: true });
    }
    if (body?.action === "authorize_deposit") {
      if (!ctx.launchEnabled)
        return json({ error: "New deposits are paused." }, 503);
      if (
        g.phase !== "waiting" ||
        g.payment.status !== "funding" ||
        player.funded ||
        g.payment.joinDeadline <= Math.floor(Date.now() / 1000)
      ) {
        if (changed && !(await updateRoom(db, row, g))) continue;
        return json(
          {
            error:
              "This room is no longer accepting deposits. Refresh the room.",
          },
          409,
        );
      }
      if (player.admissionIssued !== true) {
        player.admissionIssued = true;
        changed = true;
      }
      if (changed) {
        if (!(await updateRoom(db, row, g))) continue;
        row = { ...row, version: row.version + 1 };
      }
      return json(await paidEnvelope(row, g, key, ctx, true));
    }
    if (paidGameReady(g) && Date.now() >= g.deadline) {
      autoMove(g);
      addLog(g, "Turn timer: automatic action.");
      changed = true;
    }
    if (body && ["roll", "move"].includes(body.action) && !paidGameReady(g)) {
      if (changed && !(await updateRoom(db, row, g))) continue;
      return json(
        {
          error:
            g.phase === "waiting"
              ? "Match locked: every player must deposit and receive on-chain confirmation."
              : "Match is not in play.",
        },
        409,
      );
    }
    if (body && !changed && body.action !== "payment_sync") {
      if (!paidGameReady(g) || g.players[index].forfeit)
        return json({ error: "Match is not in play." }, 409);
      if (body.version !== row.version)
        return json({ error: "Match changed. Try again." }, 409);
      if (body.action === "leave") {
        forfeit(g, index);
        changed = true;
      } else {
        if (g.turn !== index)
          return json({ error: "It is not your turn." }, 409);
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
    if (g.phase === "finished" && g.payment.status === "funded") {
      g.payment.status = "awaiting_settlement";
      changed = true;
    }
    if (changed) {
      if (!(await updateRoom(db, row, g))) continue;
      row = { ...row, version: row.version + 1 };
    }
    // Completing or polling a match only authorizes the verified result.
    // Settlement is submitted by a participant's wallet, never by the server.
    return json(await paidEnvelope(row, g, key, ctx));
  }
  return json({ error: "Room busy. Retry." }, 409);
}

export { enterPaid, paidRoomRequest };
