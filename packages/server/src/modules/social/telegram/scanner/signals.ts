import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { DEVELOPER_JOINS } from "../../../vesting/developer.ts";
import { shareBps } from "../../home/aggregate.ts";
import type { Signals } from "./card.ts";
import type { ScannerMarket } from "./market.ts";

// Only published launches are visible to the scanner. Never substitute the
// publication worker for a missing Post-Quantum signer.
const sql = `SELECT * FROM (WITH identity AS MATERIALIZED (
  SELECT CASE WHEN launch.launches>0 THEN true
              WHEN sale.creator IS NOT NULL OR published THEN false END AS quantum,
         CASE WHEN launch.launches>0 THEN launch.sender
              WHEN sale.creator IS NOT NULL THEN sale.creator
              WHEN published THEN coin.launcher END AS dev
  FROM (SELECT $1::text AS coin_type, $2::text AS presale_id) s
  ${DEVELOPER_JOINS}
  CROSS JOIN LATERAL (SELECT EXISTS (
    SELECT FROM social_launch_draft_links l
    WHERE starts_with(coin.pool_key,'blast_curve:')
      AND l.published_launch_id=substr(coin.pool_key,length('blast_curve:')+1)
  ) AS published) proof
)
SELECT quantum,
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
    >(sql, [coin.type, market.presale_id, coin.marketCheckpoint])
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
    bought: row.unresolved && !bought ? null : bought,
    sold: row.unresolved && !sold ? null : sold,
    holding,
  };
}
