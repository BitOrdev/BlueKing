import { isAddress } from "viem";
import {
  POINTS_PER_ENTRY_USDC,
  POINTS_PER_FEE_USDC,
  MATCH_FEE_BPS,
} from "../../domain/payments/points.js";
// Score only completed paid rooms backed by a full, server-confirmed escrow.
export async function leaderboard(db, key, selectedWallet, mode = "testnet") {
  const address =
    typeof selectedWallet === "string" && isAddress(selectedWallet)
      ? selectedWallet.toLowerCase()
      : null;
  const { results } = await db
    .prepare(
      `WITH paid AS (
    SELECT r.id AS room_id,r.updated,r.size,CAST(p.key AS INTEGER) AS seat,
      json_extract(r.state,'$.payment.entry') AS entry,lower(json_extract(p.value,'$.wallet')) AS wallet,
      json_extract(p.value,'$.key') AS player_key,
      json_extract(p.value,'$.name') AS name,
      CASE WHEN json_extract(p.value,'$.color')=json_extract(r.state,'$.winner')
        AND COALESCE(json_extract(p.value,'$.forfeit'),0)=0 THEN 1 ELSE 0 END AS won
    FROM rooms r, json_each(r.state,'$.players') p
    WHERE COALESCE(json_extract(r.state,'$.payment.mode'),'testnet')=? AND r.status='paid_finished' AND json_extract(r.state,'$.phase')='finished'
      AND r.size IN (2,4)
      AND json_extract(r.state,'$.winner') IN ('red','blue','yellow','green')
      AND (SELECT count(*) FROM json_each(r.state,'$.players') w
        WHERE json_extract(w.value,'$.color')=json_extract(r.state,'$.winner')
          AND COALESCE(json_extract(w.value,'$.forfeit'),0)=0)=1
      AND json_array_length(r.state,'$.players')=r.size
      AND json_extract(r.state,'$.payment.entry') IN (1,5,10,100)
      AND json_extract(r.state,'$.payment.settleDeadline')>0
      AND (SELECT count(DISTINCT lower(json_extract(q.value,'$.wallet'))) FROM json_each(r.state,'$.players') q)=r.size
      AND json_array_length(r.state,'$.payment.funded')=r.size
      AND (SELECT count(DISTINCT lower(f.value)) FROM json_each(r.state,'$.payment.funded') f)=r.size
      AND NOT EXISTS (
        SELECT 1 FROM json_each(r.state,'$.players') q
        WHERE COALESCE(json_extract(q.value,'$.funded'),0)<>1
          OR NOT EXISTS (
            SELECT 1 FROM json_each(r.state,'$.payment.funded') f
            WHERE lower(f.value)=lower(json_extract(q.value,'$.wallet'))
          )
      )
      AND json_extract(p.value,'$.funded')=1
      AND length(json_extract(p.value,'$.wallet'))=42
      AND COALESCE(json_extract(p.value,'$.bot'),0)=0
  ), outcomes AS (
    SELECT *, entry*size*${POINTS_PER_ENTRY_USDC} AS pool, ROW_NUMBER() OVER (PARTITION BY room_id,won ORDER BY seat) AS outcome_position FROM paid
  ), scores AS (
    SELECT *, CASE WHEN won=1 THEN pool*80/100
      ELSE (pool*20/100)/(size-1) + CASE WHEN outcome_position<=((pool*20/100)%(size-1)) THEN 1 ELSE 0 END
      END AS earned
    FROM outcomes
  ), totals AS (
    SELECT wallet,name,SUM(won) OVER (PARTITION BY wallet) AS wins,
      COUNT(*) OVER (PARTITION BY wallet) AS matches,
      SUM(entry) OVER (PARTITION BY wallet) AS volume,
      SUM(earned) OVER (PARTITION BY wallet) AS points,
      ROW_NUMBER() OVER (PARTITION BY wallet ORDER BY updated DESC,room_id DESC) AS latest
    FROM scores
  ), ranked AS (
    SELECT wallet,name,wins,matches,matches-wins AS losses,volume,points,
      ROW_NUMBER() OVER (ORDER BY points DESC,wins DESC,volume DESC,name COLLATE NOCASE,wallet) AS rank
    FROM totals WHERE latest=1
  ), identity AS (
    SELECT COALESCE(?,(SELECT wallet FROM paid WHERE player_key=? ORDER BY updated DESC,room_id DESC LIMIT 1)) AS wallet
  )
  SELECT name,wins,losses,matches,volume,points,rank,
    substr(ranked.wallet,1,6)||'…'||substr(ranked.wallet,-4) AS walletLabel,
    COALESCE(ranked.wallet=identity.wallet,0) AS me
  FROM ranked CROSS JOIN identity WHERE rank<=100 OR ranked.wallet=identity.wallet ORDER BY rank`,
    )
    .bind(mode, address, key)
    .all();
  const rows = results.map((r) => ({ ...r, me: !!r.me }));
  return {
    players: rows.filter((r) => r.rank <= 100),
    me: rows.find((r) => r.me) || null,
    pointsPerUSDC: POINTS_PER_FEE_USDC,
    pointsBasis: "platform_fee",
    platformFeeBps: MATCH_FEE_BPS,
    winnerSharePercent: 80,
    loserSharePercent: 20,
    scope: "paid",
    mode,
  };
}
