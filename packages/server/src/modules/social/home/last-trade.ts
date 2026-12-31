import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { TINY_TRADE_USD } from "@blast/core/modules/social/contracts/coin-market.ts";
import { tradeUsdSql } from "@blast/core/modules/social/read-model/trade-size.ts";

import { isFillingCurve, tradedPoolKeys, type FactsRow } from "./coins.ts";
import { swapCoverage, type SwapBounds } from "./dex-volume.ts";

/** How many of a coin's newest rows the read looks at (ours). A coin with none to show among them has no last trade here. */
export const LAST_TRADE_SCAN = 50;

export type LastTradeFacts = Pick<FactsRow, "coin_type" | "launch_id" | "curve_lifecycle" | "venue" | "pool_id" | "tracked_pool_only">;
export type LastTradeBounds = SwapBounds & Readonly<{ marketClockMs?: number }>;
export type LastTrade = NonNullable<AppHomeCoin["last_trade"]>;

/**
 * The newest transaction worth a cent among `rows` (a coin's newest first, by time alone, as the index has them), by its
 * `own` rows: the coin's trades in its own market. They are the parts of one trade when they are all of one side, however
 * small each is: its dollars are their sum, unknown when one has no price. Nothing when it traded both ways, or when the
 * rows end inside its millisecond and may have cut it.
 */
const newestSql = (rows: string, { side, usd, own }: Readonly<{ side: string; usd: string; own: string }>) => `CROSS JOIN LATERAL (
      WITH scanned AS MATERIALIZED (
        SELECT recent.timestamp_ms, recent.checkpoint, recent.tx_slot, ${side} AS side, ${usd} AS usd, ${own} AS own
        FROM (${rows} ORDER BY timestamp_ms DESC LIMIT ${LAST_TRADE_SCAN}) recent
      ), newest AS (
        SELECT timestamp_ms, count(*) AS parts, count(side) AS sided, min(side) AS side, max(side) AS other,
          CASE WHEN count(usd) = count(*) THEN sum(usd) END AS usd
        FROM scanned WHERE own GROUP BY timestamp_ms, checkpoint, tx_slot
        HAVING count(usd) < count(*) OR sum(usd) >= ${TINY_TRADE_USD}
        ORDER BY timestamp_ms DESC, checkpoint DESC, tx_slot DESC LIMIT 1
      )
      SELECT side, round(usd, 2)::text AS usd, timestamp_ms::float8 AS at_ms FROM newest
      WHERE (parts = 1 OR (sided = parts AND side = other))
        AND NOT EXISTS (SELECT FROM scanned HAVING count(*) = ${LAST_TRADE_SCAN} AND min(scanned.timestamp_ms) = newest.timestamp_ms)
    ) last_trade`;

/** `$1` the coins on their curve, `$2` the market checkpoint, `$3` its clock. A balance row (what a route kept) is no curve trade. */
const CURVE_TRADES_SQL = `
    SELECT asked.coin_type, last_trade.* FROM unnest($1::text[]) asked(coin_type)
    ${newestSql(`SELECT a.* FROM chain_read_v1.activity a
        WHERE a.coin_type = asked.coin_type AND a.kind IN ('trade_buy', 'trade_sell') AND a.checkpoint <= $2::bigint AND a.timestamp_ms <= $3::bigint`, {
    side: "CASE recent.kind WHEN 'trade_buy' THEN 'buy' ELSE 'sell' END", usd: tradeUsdSql("recent"),
    own: "recent.venue = 'blast_curve'",
  })}`;
assertChainReadThroughViews(CURVE_TRADES_SQL);

/** `$1` the pools, `$2` the market checkpoint, `$3` its clock, `$4` each pool's coin. A swap from before the coverage began, or of its first
 * millisecond (checkpoints can share one), may have others missing after it. */
const poolTradesSql = (covered: string, sided: boolean) => `
    SELECT covered.coin_type, last_trade.* FROM (${covered}) covered
    ${newestSql(`SELECT s.* FROM chain_read_v1.dex_swap_volume s
        WHERE s.coin_type = covered.coin_type AND s.timestamp_ms > covered.started_at_ms AND s.checkpoint <= $2::bigint AND s.timestamp_ms <= $3::bigint`, {
    side: sided ? "CASE WHEN recent.trade_side IN ('buy', 'sell') THEN recent.trade_side END" : "NULL::text", usd: "recent.usd_value",
    own: `EXISTS (SELECT FROM unnest($1::text[], $4::text[]) own(pool_key, coin_type) WHERE own.coin_type = covered.coin_type AND own.pool_key = recent.venue || ':' || recent.pool_id)`,
  })}`;

/** The coin's own pools once off its curve, when the swaps of all of them are indexed; none otherwise. */
function swapPoolsOf(coin: LastTradeFacts): readonly string[] {
  const pools = tradedPoolKeys(coin).filter((key) => !key.startsWith("blast_curve:"));
  return pools.every((key) => /^(cetus|bluefin):/.test(key)) ? pools : [];
}

/**
 * Each coin's last trade, only where one source has all of them: the curve's own trades while it fills, and after that
 * the swaps in the coin's own pools for as long as their coverage has no gap. Any other coin has no entry. `lapsed`:
 * nobody waits for the answer any more.
 */
export async function readLastTrades(db: ReadableDatabase, coins: readonly LastTradeFacts[], bounds: LastTradeBounds, lapsed?: AbortSignal): Promise<ReadonlyMap<string, LastTrade>> {
  const { marketCheckpoint, marketClockMs, dexClockMs } = bounds;
  const curves = coins.filter(isFillingCurve).map((coin) => coin.coin_type);
  const pooled = coins.filter((coin) => !isFillingCurve(coin) && swapPoolsOf(coin).length > 0);
  const pools = pooled.flatMap((coin) => swapPoolsOf(coin).map((key) => [key, coin.coin_type] as const));
  const covered = dexClockMs === undefined ? null : swapCoverage(pooled, bounds, { checkpoint: "$2", firstParam: 5 });
  type Row = LastTrade & { coin_type: string };
  const found: Row[] = [];
  if (curves.length > 0 && marketClockMs !== undefined) found.push(...(await db.read<Row>(CURVE_TRADES_SQL, [curves, marketCheckpoint, marketClockMs])).rows);
  if (covered) {
    // The board has answered without this read, so its second half never starts.
    lapsed?.throwIfAborted();
    const sql = poolTradesSql(covered.sql, Boolean(bounds.hasDexTradeSides));
    assertChainReadThroughViews(sql);
    found.push(...(await db.read<Row>(sql, [pools.map(([key]) => key), marketCheckpoint, dexClockMs, pools.map(([, coin]) => coin), ...covered.values])).rows);
  }
  return new Map(found.map(({ coin_type, side, usd, at_ms }) => [coin_type, { side, usd, at_ms }]));
}
