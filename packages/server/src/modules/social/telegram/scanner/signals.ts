import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { shareBps } from "../../home/aggregate.ts";
import type { Signals } from "./card.ts";
import type { ScannerMarket } from "./market.ts";

// Only published launches are visible to the scanner. Never substitute the
// publication worker for a missing Post-Quantum signer.
// A graduated coin's current pool may be Cetus. Match Launch New against
// the original curve ID, including on every earlier launch by this wallet.
const sql = `SELECT * FROM (WITH quantum AS MATERIALIZED (
 SELECT pq.coin_type,pq.published_launch_id,
   CASE WHEN count(*)=1 THEN max(tx.sender) END AS signer
 FROM social_post_quantum_launches pq
 LEFT JOIN chain_read_v1.transaction_evidence tx ON tx.digest=pq.launch_digest AND tx.success
 GROUP BY pq.coin_type,pq.published_launch_id
), identity AS MATERIALIZED (
 SELECT CASE WHEN q.coin_type IS NOT NULL THEN true
             WHEN sale.creator IS NOT NULL OR l.published_launch_id IS NOT NULL THEN false END AS quantum,
        CASE WHEN q.coin_type IS NOT NULL THEN q.signer
             WHEN sale.creator IS NOT NULL THEN sale.creator
             WHEN l.published_launch_id IS NOT NULL THEN c.launcher END AS dev
 FROM (SELECT $1::text AS coin_type) s
 LEFT JOIN chain_read_v1.coins c USING (coin_type)
 LEFT JOIN chain_read_v1.presales sale ON sale.presale_id=$2 AND sale.sale_token=s.coin_type
 LEFT JOIN social_launch_draft_links l ON l.published_launch_id=$4
 LEFT JOIN quantum q ON q.coin_type=s.coin_type AND q.published_launch_id=$4
), history AS (
 SELECT p.coin_type,p.lifecycle='migrated' AS graduated
 FROM identity i JOIN chain_read_v1.coins c ON c.launcher=i.dev
 JOIN chain_read_v1.pools p ON p.coin_type=c.coin_type AND p.venue='blast_curve'
 JOIN social_launch_draft_links l ON l.published_launch_id=p.pool_id
 WHERE p.coin_type<>$1 AND p.created_at_ms<$5::bigint
   AND NOT EXISTS (SELECT FROM quantum q WHERE q.coin_type=c.coin_type)
 UNION
 SELECT p.coin_type,p.lifecycle='migrated'
 FROM identity i JOIN quantum q ON q.signer=i.dev
 JOIN chain_read_v1.pools p ON p.pool_id=q.published_launch_id AND p.coin_type=q.coin_type AND p.venue='blast_curve'
 WHERE p.coin_type<>$1 AND p.created_at_ms<$5::bigint
)
SELECT quantum,
  CASE WHEN dev IS NOT NULL AND $5::bigint IS NOT NULL THEN (SELECT count(*)::int FROM history) END AS previous,
  CASE WHEN dev IS NOT NULL AND $5::bigint IS NOT NULL THEN (SELECT count(*)::int FROM history WHERE graduated) END AS graduated,
  CASE WHEN dev IS NOT NULL THEN EXISTS (
    SELECT FROM chain_read_v1.activity WHERE actor=dev AND coin_type=$1
      AND kind='trade_buy' AND checkpoint <= $3::bigint
  ) END AS bought,
  CASE WHEN dev IS NOT NULL THEN EXISTS (
    SELECT FROM chain_read_v1.activity WHERE actor=dev AND coin_type=$1
      AND kind='trade_sell' AND checkpoint <= $3::bigint
  ) END AS sold,
  EXISTS (SELECT FROM chain_read_v1.activity WHERE actor=dev AND coin_type=$1
      AND kind='trade_unresolved' AND checkpoint <= $3::bigint) AS unresolved,
  CASE WHEN dev IS NOT NULL THEN (
    SELECT coalesce(sum(balance),0)::text FROM chain_read_v1.coin_balances
      WHERE owner=dev AND coin_type=$1
  ) END AS balance
FROM identity) AS signals`;

export async function scannerSignals(
  db: ReadableDatabase,
  coin: ScannerMarket,
): Promise<Signals | undefined> {
  const { market } = coin;
  const [row] = (
    await db.read<
      Omit<Signals, "holding"> & { balance: string | null; unresolved: boolean }
    >(sql, [
      coin.type,
      market.presale_id,
      coin.marketCheckpoint,
      coin.launchId,
      coin.launched,
    ])
  ).rows;
  if (!row) return;
  const { quantum, bought, sold, balance } = row;
  const bps =
    balance === null ? null : shareBps(balance, market.supply?.total ?? null);
  const holding =
    bps === null
      ? null
      : bps === 0 && balance !== "0"
        ? "&lt;0.01%"
        : bps / 100 + "%";
  return {
    quantum,
    previous: row.previous,
    graduated: row.graduated,
    bought: row.unresolved && !bought ? null : bought,
    sold: row.unresolved && !sold ? null : sold,
    holding,
  };
}
