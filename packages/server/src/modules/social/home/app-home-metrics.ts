import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_WINDOW_MS } from "@blast/core/modules/social/contracts/home.ts";
import { displayPriceOf } from "@blast/core/modules/social/prices/test-sui.ts";
import { optionalWithinBudget } from "@blast/server/modules/social/optional-source.ts";

import { isFillingCurve, type FactsRow, type HomeReadContext } from "./coins.ts";
import { readDexVolumes, recentVolumeOf } from "./dex-volume.ts";
import { curveLiquidityOf, liquidityOf, readTrackedLiquidity, trackedLiquidityOf } from "./pool-liquidity.ts";
import type { HomeBounds } from "./sql.ts";

// One bounded batch for the displayed rows. Match the exact pool, and never jump past the
// checkpoint used for trades. The next change after the start tells the client when to retire it.
const OBSERVATIONS_SQL = `
SELECT requested.coin_type, latest.holders::text AS holders, latest.timestamp_ms::text AS holders_as_of_ms, baseline.holders::text AS holders_at_start,
  r.coin_reserve::text, r.quote_reserve::text, r.timestamp_ms::text AS reserves_as_of_ms,
  trim_scale(q.usd_price)::text AS quote_usd, q.as_of_ms::text AS quote_as_of_ms,
  (least(next_change.timestamp_ms, w.end_ms) + ${HOME_WINDOW_MS["5m"]})::text AS valid_until_ms
FROM unnest($1::text[], $2::text[], $3::text[], $4::text[]) AS requested(coin_type, pool_id, venue, quote_type)
CROSS JOIN (SELECT $5::bigint AS checkpoint, $6::bigint AS end_ms) w
LEFT JOIN chain_read_v1.pool_reserves r ON r.coin_type = requested.coin_type AND r.pool_id = requested.pool_id
  AND r.venue = requested.venue AND r.quote_type = requested.quote_type
  AND r.checkpoint <= w.checkpoint AND r.timestamp_ms <= w.end_ms
LEFT JOIN ${displayPriceOf("requested.quote_type")} q ON TRUE
LEFT JOIN LATERAL (
  SELECT h.holders, h.checkpoint FROM chain_read_v1.coin_holder_history h
  WHERE h.coin_type = requested.coin_type AND h.checkpoint <= w.checkpoint
    AND h.timestamp_ms <= w.end_ms - ${HOME_WINDOW_MS["5m"]}
  ORDER BY h.checkpoint DESC LIMIT 1
) baseline ON TRUE
LEFT JOIN LATERAL (
  SELECT h.holders, h.checkpoint, h.timestamp_ms FROM chain_read_v1.coin_holder_history h
  WHERE h.coin_type = requested.coin_type AND h.checkpoint <= w.checkpoint AND h.timestamp_ms <= w.end_ms
  ORDER BY h.checkpoint DESC LIMIT 1
) latest ON TRUE
LEFT JOIN LATERAL (
  SELECT h.timestamp_ms FROM chain_read_v1.coin_holder_history h
  WHERE h.coin_type = requested.coin_type AND h.checkpoint > baseline.checkpoint AND h.checkpoint <= latest.checkpoint
  ORDER BY h.checkpoint LIMIT 1
) next_change ON TRUE`;
assertChainReadThroughViews(OBSERVATIONS_SQL);

type Observation = Readonly<{
  coin_type: string;
  holders: string | null;
  holders_as_of_ms: string | null;
  holders_at_start: string | null;
  valid_until_ms: string;
  coin_reserve: string | null;
  quote_reserve: string | null;
  reserves_as_of_ms: string | null;
  quote_usd: string | null;
  quote_as_of_ms: string | null;
}>;

function holderFields(row: Observation, checkpoint: number, asOfMs: number) {
  const holders = row.holders === null ? null : Number(row.holders);
  const current = { holders, holders_as_of_ms: row.holders_as_of_ms === null ? null : Number(row.holders_as_of_ms) };
  const at = { market_checkpoint: checkpoint, as_of_ms: asOfMs };
  if (holders === null || row.holders_at_start === null) return { ...current, holder_observation: { ...at, holders } };
  return {
    ...current,
    holder_baseline_5m: { ...at, holders, holders_at_start: Number(row.holders_at_start), valid_until_ms: Number(row.valid_until_ms) },
  };
}

/** Optional sources time out independently. No coverage means no observation, never an invented zero. */
export async function readAppHomeMetrics(
  db: ReadableDatabase, coins: readonly FactsRow[], bounds: HomeBounds, kinds: readonly string[], trackedPoolMarket?: HomeReadContext["trackedPoolMarket"],
) {
  const { marketCheckpoint, marketClockMs } = bounds;
  if (!coins.length || marketClockMs === undefined) return undefined;
  const [observations, volumes, tracked] = await Promise.all([
    optionalWithinBudget("app_home_observations", async () => {
      const { rows } = await db.read<Observation>(OBSERVATIONS_SQL, [
        coins.map((c) => c.coin_type), coins.map((c) => c.pool_id), coins.map((c) => c.venue),
        coins.map((c) => c.quote_type), marketCheckpoint, marketClockMs,
      ]);
      return new Map(rows.map((row) => [row.coin_type, row]));
    }, 1_000, undefined),
    optionalWithinBudget("app_home_volume_5m", () => readDexVolumes(db, coins, "5m", bounds, kinds), 1_000, undefined),
    readTrackedLiquidity(coins, trackedPoolMarket),
  ]);
  const curves = new Map(coins.filter(isFillingCurve).map((row) => [row.coin_type, row]));
  return (coin: AppHomeCoin) => {
    const row = observations?.get(coin.coin_type);
    const curve = curveLiquidityOf(coin, curves.get(coin.coin_type), row, marketClockMs);
    const pool = (row && liquidityOf(coin, row, marketClockMs)) ?? trackedLiquidityOf(tracked?.[coin.coin_type], coin.pool_key);
    const recent = volumes?.get(coin.coin_type);
    return {
      ...(row && holderFields(row, marketCheckpoint, marketClockMs)),
      ...(pool && { pool_liquidity: pool }),
      ...(curve && { curve_liquidity: curve }),
      ...(recent && { volume_5m: recentVolumeOf(recent) }),
    };
  };
}
