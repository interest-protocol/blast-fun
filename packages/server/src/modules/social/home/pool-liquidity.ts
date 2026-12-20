import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { MIGRATOR_POOL_KEY } from "@blast/core/modules/launchpad-contract/venues.ts";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeCoin } from "@blast/core/modules/social/contracts/home.ts";
import { displayPriceOf } from "@blast/core/modules/social/prices/test-sui.ts";
import { optionalWithinBudget } from "@blast/server/modules/social/optional-source.ts";
import type { FactsRow } from "./coins.ts";
import { usdOfSides } from "./fdv.ts";
import type { HomeBounds } from "./sql.ts";

type ReserveRow = Readonly<{
  coin_type: string;
  coin_reserve: string | null;
  quote_reserve: string | null;
  reserves_as_of_ms: string | null;
  quote_usd: string | null;
  quote_as_of_ms: string | null;
}>;

/** Display the last observation with its timestamp. Pool prices are event-driven, not a heartbeat. */
export function observedHomePrice(price: string | null, asOfMs: string | null, nowMs: number): Readonly<{ price: string; asOfMs: number }> | null {
  if (price === null || asOfMs === null) return null;
  const at = Number(asOfMs);
  return Number.isFinite(at) && at > 0 && at <= nowMs && /^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(price) ? { price, asOfMs: at } : null;
}

export function liquidityOf(coin: Pick<HomeCoin, "price_usd" | "price_as_of_ms" | "decimals" | "quote"> & { pool_key?: string | null }, row: ReserveRow, endMs: number): AppHomeCoin["pool_liquidity"] {
  if (!coin.pool_key || !MIGRATOR_POOL_KEY.test(coin.pool_key) || row.reserves_as_of_ms === null) return undefined;
  const reservesAt = Number(row.reserves_as_of_ms);
  if (!Number.isSafeInteger(reservesAt) || reservesAt <= 0 || reservesAt > endMs) return undefined;
  const quote = observedHomePrice(row.quote_usd, row.quote_as_of_ms, endMs);
  if (coin.price_as_of_ms === null || coin.price_as_of_ms > endMs) return undefined;
  const usd = usdOfSides([
    [row.coin_reserve, coin.price_usd, coin.decimals],
    [row.quote_reserve, quote?.price ?? null, coin.quote.decimals],
  ], "exact");
  return usd === null ? undefined : { chain: "sui", pool_key: coin.pool_key, usd, reserves_as_of_ms: reservesAt };
}

// One optional indexed read for the requested markets. A pool id alone is ambiguous across venues.
const RESERVES_SQL = `
SELECT r.coin_type, r.coin_reserve::text, r.quote_reserve::text, r.timestamp_ms::text AS reserves_as_of_ms,
  trim_scale(q.usd_price)::text AS quote_usd, q.as_of_ms::text AS quote_as_of_ms
FROM unnest($1::text[], $2::text[], $3::text[], $4::text[]) AS requested(coin_type, pool_id, venue, quote_type)
JOIN chain_read_v1.pool_reserves r USING (coin_type, pool_id, venue, quote_type)
LEFT JOIN ${displayPriceOf("r.quote_type")} q ON TRUE
WHERE r.checkpoint <= $5::bigint AND r.timestamp_ms <= $6::bigint`;
assertChainReadThroughViews(RESERVES_SQL);

export async function readCoinLiquidity(db: ReadableDatabase, facts: readonly FactsRow[], bounds: HomeBounds) {
  const endMs = bounds.marketClockMs;
  const pools = facts.filter((row) => row.lifecycle === "migrated" && row.pool_id !== null
    && (!row.launch_id || row.curve_lifecycle == null || row.curve_lifecycle === "migrated")
    && MIGRATOR_POOL_KEY.test(`${row.venue}:${row.pool_id}`));
  if (endMs === undefined || !pools.length) return undefined;
  const keys = new Map(pools.map((row) => [row.coin_type, `${row.venue}:${row.pool_id}`]));
  return optionalWithinBudget("coin_liquidity", async () => {
    const { rows } = await db.read<ReserveRow>(RESERVES_SQL, [
      pools.map((c) => c.coin_type), pools.map((c) => c.pool_id), pools.map((c) => c.venue),
      pools.map((c) => c.quote_type), bounds.marketCheckpoint, endMs,
    ]);
    const reserves = new Map(rows.map((row) => [row.coin_type, row]));
    return (coin: HomeCoin) => {
      const row = reserves.get(coin.coin_type);
      const pool = row && liquidityOf({ ...coin, pool_key: keys.get(coin.coin_type) ?? null }, row, endMs);
      return pool ? { ...coin, pool_liquidity: pool } : coin;
    };
  }, 1_000, undefined);
}
