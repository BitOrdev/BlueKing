import { PUBLIC_CONFIG } from "../../config/public.js";
// Each completed match distributes 100 integer points per USDC of its 5% platform fee.
const MATCH_FEE_BPS = PUBLIC_CONFIG.feeBps,
  POINTS_PER_FEE_USDC = PUBLIC_CONFIG.pointsPerFeeUSDC;
const POINTS_PER_ENTRY_USDC = (MATCH_FEE_BPS * POINTS_PER_FEE_USDC) / 10000;
// The loser allocation divides the remainder by seat order, matching the SQL leaderboard.
function matchPointAllocation(entry, size) {
  const pool = entry * size * POINTS_PER_ENTRY_USDC,
    winner = (pool * PUBLIC_CONFIG.winnerShare) / 100,
    losers = pool - winner;
  const low = Math.floor(losers / (size - 1)),
    remainder = losers % (size - 1);
  return { pool, winner, low, high: low + (remainder > 0 ? 1 : 0), remainder };
}
function earnedMatchPoints(game, index) {
  const p = game?.players?.[index];
  if (!p || !game?.payment || game.phase !== "finished") return 0;
  const weights = matchPointAllocation(game.payment.entry, game.size);
  if (p.color === game.winner && !p.forfeit) return weights.winner;
  const loserPosition = game.players
    .slice(0, index + 1)
    .filter((x) => x.color !== game.winner || x.forfeit).length;
  return weights.low + (loserPosition <= weights.remainder ? 1 : 0);
}

export {
  MATCH_FEE_BPS,
  POINTS_PER_FEE_USDC,
  POINTS_PER_ENTRY_USDC,
  matchPointAllocation,
  earnedMatchPoints,
};
