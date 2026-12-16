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
function publicRoom(row, g, key) {
  return {
    id: row.id,
    private: !!row.private,
    version: row.version,
    me: g.players.findIndex((p) => p.key === key),
    game: { ...g, players: g.players.map(({ key, joinSignature, ...p }) => p) },
  };
}
const getRoom = (db, id) =>
  db.prepare("SELECT * FROM rooms WHERE id=?").bind(id).first();
async function updateRoom(db, row, g) {
  const result = await db
    .prepare(
      "UPDATE rooms SET state=?, status=?, version=version+1, updated=? WHERE id=? AND version=?",
    )
    .bind(
      JSON.stringify(g),
      g.payment ? "paid_" + g.phase : g.phase,
      Date.now(),
      row.id,
      row.version,
    )
    .run();
  return result.meta.changes === 1;
}
async function insertRoom(db, key, name, size, priv) {
  const id = crypto.randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase();
  const g = createGame([makePlayer(key, name, paletteFor(size)[0])], size);
  const row = { id, size, private: priv ? 1 : 0, version: 0 };
  await db
    .prepare(
      "INSERT INTO rooms (id,size,private,status,version,updated,state) VALUES (?,?,?,?,?,?,?)",
    )
    .bind(id, size, row.private, g.phase, 0, Date.now(), JSON.stringify(g))
    .run();
  return publicRoom(row, g, key);
}
function validKey(key) {
  return typeof key === "string" && /^[0-9a-f-]{36}$/i.test(key);
}
function sanitizeName(n) {
  return (
    String(n || "Guest")
      .replace(/[^\p{L}\p{N} ._-]/gu, "")
      .trim()
      .slice(0, 22) || "Guest"
  );
}
async function addToRoom(db, row, key, name) {
  const g = JSON.parse(row.state);
  if (g.payment) return null;
  if (g.players.some((p) => p.key === key)) return publicRoom(row, g, key);
  if (
    g.phase !== "waiting" ||
    Date.now() - row.updated > 300000 ||
    g.players.length >= g.size
  )
    return null;
  const color = paletteFor(g.size).find(
    (c) => !g.players.some((p) => p.color === c),
  );
  g.players.push(makePlayer(key, name, color));
  if (g.players.length === g.size) {
    g.phase = "playing";
    g.deadline = Date.now() + 30000;
    addLog(g, "Match started. " + g.players[0].name + " goes first.");
  }
  if (await updateRoom(db, row, g))
    return publicRoom({ ...row, version: row.version + 1 }, g, key);
  return null;
}

export {
  publicRoom,
  getRoom,
  updateRoom,
  insertRoom,
  validKey,
  sanitizeName,
  addToRoom,
};
