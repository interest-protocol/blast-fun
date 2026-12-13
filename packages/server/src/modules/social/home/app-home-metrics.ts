import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { MIGRATOR_POOL_KEY } from "@blast/core/modules/launchpad-contract/venues.ts";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_WINDOW_MS } from "@blast/core/modules/social/contracts/home.ts";
import { displayPriceOf } from "@blast/core/modules/social/prices/test-sui.ts";
import { optionalWithinBudget } from "@blast/server/modules/social/optional-source.ts";

import { observedHomePrice, type FactsRow } from "./coins.ts";
import { readDexVolumes } from "./dex-volume.ts";
import { usdOfSides } from "./fdv.ts";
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
LEFT JOIN ${displayPriceOf("r.quote_type")} q ON r.pool_id IS NOT NULL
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

function liquidityOf(coin: AppHomeCoin, row: Observation, endMs: number): AppHomeCoin["pool_liquidity"] {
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

/** Optional sources time out independently. No coverage means no observation, never an invented zero. */
export async function readAppHomeMetrics(
  db: ReadableDatabase, coins: readonly FactsRow[], bounds: HomeBounds, kinds: readonly string[],
) {
  const { marketCheckpoint, marketClockMs } = bounds;
  if (!coins.length || marketClockMs === undefined) return undefined;
  const [observations, volumes] = await Promise.all([
    optionalWithinBudget("app_home_observations", async () => {
      const { rows } = await db.read<Observation>(OBSERVATIONS_SQL, [
        coins.map((c) => c.coin_type), coins.map((c) => c.pool_id), coins.map((c) => c.venue),
        coins.map((c) => c.quote_type), marketCheckpoint, marketClockMs,
      ]);
      return new Map(rows.map((row) => [row.coin_type, row]));
    }, 1_000, undefined),
    optionalWithinBudget("app_home_volume_5m", () => readDexVolumes(db, coins, "5m", bounds, kinds), 1_000, undefined),
  ]);
  return (coin: AppHomeCoin) => {
    const row = observations?.get(coin.coin_type);
    const pool = row && liquidityOf(coin, row, marketClockMs);
    const recent = volumes?.get(coin.coin_type);
    return {
      ...(row && holderFields(row, marketCheckpoint, marketClockMs)),
      ...(pool && { pool_liquidity: pool }),
      ...(recent && { volume_5m: {
        usd: recent.volume.usd, usd_complete: recent.volume.usd_complete,
        market_checkpoint: recent.swaps.market_checkpoint, as_of_ms: recent.swaps.to_ms,
      } }),
    };
  };
}
