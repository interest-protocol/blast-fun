import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { TINY_TRADE_USD } from "@blast/core/modules/social/contracts/coin-market.ts";
import { UNSOLD_LEFTOVER } from "@blast/core/modules/social/read-model/trade-leftover.ts";
import { tinyTradeSql, tradeUsdSql } from "@blast/core/modules/social/read-model/trade-size.ts";
import { optionalWithinBudget } from "@blast/server/modules/social/optional-source.ts";

import { tradedPoolKeys, type FactsRow } from "./coins.ts";
import { swapCoverage, type SwapBounds } from "./dex-volume.ts";
import { ROW_ORDER } from "./sql.ts";

/** How many of a coin's newest rows the latest-trade probe reads before giving up on ones no list shows (ours). */
export const APP_HOME_LAST_TRADE_SCAN = 50;

/** A trade's time, checkpoint and transaction, which order trades across the tape and the pools. */
type Place = readonly [atMs: number, checkpoint: number, tx: number];
/** `edge`: where the scan stopped with older rows left. */
export type NewestTrade = Readonly<{ trade: Readonly<{ at: Place; side: "buy" | "sell" | null; usd: string | null }> | null; edge: Place | null }>;
type PoolTrade = NewestTrade & Readonly<{ started_at_ms: number }>;
export type LastTradeFacts = Pick<FactsRow, "coin_type" | "launch_id" | "curve_lifecycle" | "venue" | "pool_id" | "graduated_ms" | "tracked_pool_only">;

/**
 * A coin's newest shown trade among its newest `APP_HOME_LAST_TRADE_SCAN` rows, so one whose recent rows are all tiny
 * never walks its history. A trade is a transaction's fills of the coin on one side, as Live groups them. Its dollars are
 * their sum, and unknown when one has no price or the scan stopped inside the transaction.
 */
const newestTradeSql = (rows: string, { part, side, usd, shown }: Readonly<{ part: string; side: string; usd: string; shown: string }>) => `CROSS JOIN LATERAL (
      WITH scanned AS MATERIALIZED (
        SELECT recent.timestamp_ms AS at_ms, recent.checkpoint, recent.tx_slot, ARRAY[recent.event_slot, ${part}]::bigint[] AS slot,
          ${side} AS side, ${usd} AS usd, ${shown} AS shown,
          row_number() OVER (ORDER BY recent.timestamp_ms DESC, recent.checkpoint DESC, recent.tx_slot DESC, recent.event_slot DESC, ${part} DESC) AS n
        FROM (${rows} LIMIT ${APP_HOME_LAST_TRADE_SCAN}) recent
      ), edge AS (SELECT at_ms, checkpoint, tx_slot FROM scanned WHERE n = ${APP_HOME_LAST_TRADE_SCAN})
      SELECT (
        SELECT jsonb_build_object('at', jsonb_build_array(f.at_ms, f.checkpoint, f.tx_slot), 'side', f.side, 'usd',
          CASE WHEN count(f.usd) = count(*) AND NOT EXISTS (SELECT FROM edge e WHERE (e.checkpoint, e.tx_slot) = (f.checkpoint, f.tx_slot)) THEN round(sum(f.usd), 2)::text END)
        FROM scanned f WHERE f.shown GROUP BY f.at_ms, f.checkpoint, f.tx_slot, f.side
        ORDER BY f.at_ms DESC, f.checkpoint DESC, f.tx_slot DESC, max(f.slot) DESC LIMIT 1
      ) AS trade, (SELECT jsonb_build_array(at_ms, checkpoint, tx_slot) FROM edge) AS edge
    ) newest`;

/** Each `requested` coin's newest buy or sell on the tape, as `newest`: `$4` the visible trade kinds, `$5` the market checkpoint. */
export const NEWEST_TAPE_TRADE_SQL = newestTradeSql(`SELECT a.* FROM chain_read_v1.activity a
        WHERE a.coin_type = requested.coin_type AND a.kind = ANY($4::text[]) AND a.checkpoint <= $5::bigint AND NOT ${UNSOLD_LEFTOVER}
        ORDER BY ${ROW_ORDER("a")}`, {
  part: "recent.part", side: "CASE recent.kind WHEN 'trade_buy' THEN 'buy' ELSE 'sell' END", usd: tradeUsdSql("recent"), shown: `NOT ${tinyTradeSql("recent")}`,
});

/** The newest swap in one of each covered coin's own pools: `$1` the market checkpoint, `$2` its clock, `$3` and `$4` the pools and their coins. */
const newestSwapSql = (covered: string, sided: boolean) => `
    SELECT covered.coin_type, covered.started_at_ms::float8 AS started_at_ms, newest.trade, newest.edge
    FROM (${covered}) covered
    ${newestTradeSql(`SELECT s.* FROM chain_read_v1.dex_swap_volume s
        WHERE s.coin_type = covered.coin_type AND s.checkpoint <= $1::bigint AND s.timestamp_ms <= $2::bigint AND s.venue IN ('cetus', 'bluefin')
        ORDER BY s.timestamp_ms DESC, s.checkpoint DESC, s.tx_slot DESC, s.event_slot DESC`, {
      part: "0", side: sided ? "CASE WHEN recent.trade_side IN ('buy', 'sell') THEN recent.trade_side END" : "NULL::text", usd: "recent.usd_value",
      shown: `EXISTS (SELECT FROM unnest($3::text[], $4::text[]) own(pool_key, coin_type) WHERE own.coin_type = covered.coin_type AND own.pool_key = recent.venue || ':' || recent.pool_id)
        AND NOT coalesce(recent.usd_value < ${TINY_TRADE_USD}, false)`,
    })}`;

const swapPoolsOf = (coin: LastTradeFacts) => tradedPoolKeys(coin).filter((key) => /^(cetus|bluefin):/.test(key));

/**
 * Each pooled coin's newest swap in its own pools, where the swaps are read up to this market checkpoint. A coin in a pool
 * without an entry here has an unknown one. Late or failed, only this figure is lost.
 */
export function readLastSwaps(db: ReadableDatabase, coins: readonly LastTradeFacts[], bounds: SwapBounds): Promise<ReadonlyMap<string, PoolTrade>> {
  const pools = coins.flatMap((coin) => swapPoolsOf(coin).map((key) => [key, coin.coin_type] as const));
  const covered = swapCoverage(coins.filter((coin) => swapPoolsOf(coin).length > 0), bounds, { checkpoint: "$1", firstParam: 5 });
  if (bounds.dexClockMs === undefined || !covered) return Promise.resolve(new Map());
  const sql = newestSwapSql(covered.sql, Boolean(bounds.hasDexTradeSides));
  assertChainReadThroughViews(sql);
  return optionalWithinBudget("app_home_last_swaps", async () => {
    const { rows } = await db.read<PoolTrade & { coin_type: string }>(sql, [
      bounds.marketCheckpoint, bounds.dexClockMs, pools.map(([key]) => key), pools.map(([, coin]) => coin), ...covered.values,
    ]);
    return new Map(rows.map((row) => [row.coin_type, row]));
  }, 1_000, new Map());
}

/** How much later `a` is than `b`, by time and then by place on the chain: positive, zero in one transaction, or negative. */
const gap = (a: Place, b: Place) => a.map((part, n) => part - b[n]!).find((each) => each !== 0) ?? 0;

/**
 * The later of the tape's trade and the pools' swap; in one transaction the tape's, which already stands for the swap.
 * None when a later one may stand where nothing was read: past a scan's edge, or in a pool before its swaps were kept.
 */
export function lastTradeOf(coin: LastTradeFacts, tape: NewestTrade, swaps: ReadonlyMap<string, PoolTrade>): AppHomeCoin["last_trade"] {
  const pooled = swapPoolsOf(coin).length > 0;
  const swap = swaps.get(coin.coin_type);
  if (pooled && !swap) return undefined;
  const last = swap?.trade && (!tape.trade || gap(swap.trade.at, tape.trade.at) > 0) ? swap.trade : tape.trade;
  const unkept = swap && !swap.edge && !(Number(coin.graduated_ms ?? 0) >= swap.started_at_ms) ? [swap.started_at_ms, 0, 0] as const : null;
  const unread = [tape.trade ? null : tape.edge, swap?.trade ? null : swap?.edge ?? unkept];
  if (!last || unread.some((edge) => edge && gap(edge, last.at) >= 0)) return undefined;
  return { side: last.side, usd: last.usd, at_ms: last.at[0] };
}
