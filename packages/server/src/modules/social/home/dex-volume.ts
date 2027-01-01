import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { volumeWindowStartMs, type HomeCoin, type HomeDexVolume, type HomeTrendingWindow } from "@blast/core/modules/social/contracts/home.ts";
import type { HomeRecentVolume } from "@blast/core/modules/social/contracts/home-schemas.ts";
import { fromCatalog } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { poolDetails } from "@blast/server/config/exact-pool.ts";

import type { HomeBounds } from "./sql.ts";

const trackedPoolTypes = fromCatalog(() => new Set<string>(poolDetails().map((coin) => coin.coinType)));
const perCoinCoverageTypes = fromCatalog(() => new Set<string>(poolDetails()
  .filter((coin) => coin.trackingStartedAtMs !== undefined).map((coin) => coin.coinType)));

/** Coins whose projection has reached this market checkpoint, with its coverage at the window start. */
function eligibleCoinsSql(includeTracked: boolean, includePerCoin: boolean): string {
  return `(
  SELECT coin_type, bool_or(window_complete) AS window_complete
  FROM (
    SELECT coin_type, TRUE AS window_complete
    FROM unnest($1::text[]) AS native(coin_type)
    CROSS JOIN chain_read_v1.dex_swap_volume_coverage coverage
    WHERE coverage.started_at_ms <= $2::bigint AND coverage.checkpoint >= $4::bigint
    ${includeTracked ? `UNION ALL
    SELECT coin_type, coverage.started_at_ms <= $2::bigint AS window_complete
    FROM unnest($5::text[]) AS tracked(coin_type)
    CROSS JOIN chain_read_v1.dex_swap_volume_tracked_coverage coverage
    WHERE coverage.checkpoint >= $4::bigint` : ""}
    ${includePerCoin ? `UNION ALL
    SELECT coin_type, started_at_ms <= $2::bigint AS window_complete
    FROM chain_read_v1.dex_swap_volume_coin_coverage
    WHERE checkpoint >= $4::bigint AND coin_type = ANY($${includeTracked ? 6 : 5}::text[])` : ""}
  ) eligible
  GROUP BY coin_type
)`;
}

/**
 * One coin's volume in the window, as every page shows it: its curve's tape trades (a graduated
 * launch's trades before graduation) plus gross Cetus and Bluefin swaps, from the window's first whole
 * minute (`$2`) to the chain clock (`$3`). A sum is complete only when the DEX coverage
 * reaches the window start and no row in it is unpriced. The same scan counts every trade: the curve's
 * trades plus the physical swaps (priced or not, tiny ones too; null unless the coverage reaches the window
 * start) and, where the view carries `trade_side`, how many were buys and sells. It is the total a trader sees.
 */
function volumeSql(includeTracked: boolean, includePerCoin: boolean, includeSides: boolean): string {
  return `SELECT c.coin_type,
  trim_scale(CASE WHEN d.usd IS NULL AND t.usd IS NULL THEN NULL ELSE coalesce(d.usd, 0) + coalesce(t.usd, 0) END)::text AS usd,
  trim_scale(d.cetus_usd)::text AS cetus_usd,
  trim_scale(d.bluefin_usd)::text AS bluefin_usd,
  CASE WHEN c.window_complete THEN (d.swaps + t.trades)::text END AS swaps,
  ${includeSides ? `(d.buys + t.buys)::text AS buys, (d.sells + t.sells)::text AS sells,
  CASE WHEN c.window_complete AND d.unpriced = 0 AND d.unsided = 0 AND t.unpriced = 0
    THEN round(coalesce(d.buy_usd, 0) - coalesce(d.sell_usd, 0) + coalesce(t.buy_usd, 0) - coalesce(t.sell_usd, 0), 2)::text END AS net_usd,` : ""}
  c.window_complete AND d.unpriced = 0 AND t.unpriced = 0 AS complete,
  c.window_complete AND d.cetus_unpriced = 0 AS cetus_complete,
  c.window_complete AND d.bluefin_unpriced = 0 AS bluefin_complete
FROM ${eligibleCoinsSql(includeTracked, includePerCoin)} c
CROSS JOIN LATERAL (
  SELECT sum(s.usd_value) AS usd,
    count(*) AS swaps,
    ${includeSides ? `count(*) FILTER (WHERE s.trade_side = 'buy') AS buys, count(*) FILTER (WHERE s.trade_side = 'sell') AS sells,
    count(*) FILTER (WHERE s.trade_side IS DISTINCT FROM 'buy' AND s.trade_side IS DISTINCT FROM 'sell') AS unsided,
    sum(s.usd_value) FILTER (WHERE s.trade_side = 'buy') AS buy_usd, sum(s.usd_value) FILTER (WHERE s.trade_side = 'sell') AS sell_usd,` : ""}
    sum(s.usd_value) FILTER (WHERE s.venue = 'cetus') AS cetus_usd,
    sum(s.usd_value) FILTER (WHERE s.venue = 'bluefin') AS bluefin_usd,
    count(*) FILTER (WHERE s.usd_value IS NULL) AS unpriced,
    count(*) FILTER (WHERE s.usd_value IS NULL AND s.venue = 'cetus') AS cetus_unpriced,
    count(*) FILTER (WHERE s.usd_value IS NULL AND s.venue = 'bluefin') AS bluefin_unpriced
  FROM chain_read_v1.dex_swap_volume s
  WHERE s.coin_type = c.coin_type AND s.timestamp_ms >= $2::bigint AND s.timestamp_ms <= $3::bigint
    AND s.checkpoint <= $4::bigint AND s.venue IN ('cetus', 'bluefin')
) d
CROSS JOIN LATERAL (
  SELECT sum(a.usd_value) AS usd, count(*) FILTER (WHERE a.usd_value IS NULL) AS unpriced, count(*) AS trades,
    count(*) FILTER (WHERE a.kind = 'trade_buy') AS buys, count(*) FILTER (WHERE a.kind = 'trade_sell') AS sells${includeSides ? `,
    sum(a.usd_value) FILTER (WHERE a.kind = 'trade_buy') AS buy_usd, sum(a.usd_value) FILTER (WHERE a.kind = 'trade_sell') AS sell_usd` : ""}
  FROM chain_read_v1.activity a
  WHERE a.coin_type = c.coin_type AND a.venue = 'blast_curve' AND a.kind IN ('trade_buy', 'trade_sell')
    AND a.timestamp_ms >= $2::bigint AND a.timestamp_ms <= $3::bigint AND a.checkpoint <= $4::bigint
) t`;
}

type VolumeRow = Readonly<{
  coin_type: string;
  usd: string | null;
  cetus_usd: string | null;
  bluefin_usd: string | null;
  complete: boolean;
  swaps: string | null;
  buys?: string;
  sells?: string;
  /** Sided reads only: curve and DEX dollars bought less sold in the window; null unless every row is priced and sided and the coverage is whole. */
  net_usd?: string | null;
  cetus_complete: boolean;
  bluefin_complete: boolean;
}>;

function pricedVolume(usd: string | null, complete: boolean): HomeDexVolume["venues"]["cetus"] {
  return { usd: complete ? usd ?? "0" : usd, usd_complete: complete };
}

type DexCoin = Readonly<{ coin_type: string; tracked_pool_only: boolean }>;
export type SwapBounds = Pick<HomeBounds, "marketCheckpoint" | "dexClockMs" | "hasTrackedDexVolume" | "hasCoinDexVolume" | "hasDexTradeSides">;

/** The coins by the projection that keeps their swaps; a coin in none has no swaps to read. */
function projectionsOf(coins: readonly DexCoin[], bounds: SwapBounds) {
  const typesOf = (kept: readonly DexCoin[]) => kept.map((coin) => coin.coin_type);
  const perCoin = perCoinCoverageTypes();
  return {
    native: typesOf(coins.filter((coin) => !coin.tracked_pool_only && !perCoin.has(coin.coin_type))),
    tracked: bounds.hasTrackedDexVolume ? typesOf(coins.filter((coin) => trackedPoolTypes().has(coin.coin_type) && !perCoin.has(coin.coin_type))) : [],
    perCoin: bounds.hasCoinDexVolume ? typesOf(coins.filter((coin) => perCoin.has(coin.coin_type))) : [],
  };
}

/** The coins whose swaps are kept up to `checkpoint`, each with the time they are kept from without a gap. Null when no coin has a projection. */
export function swapCoverage(coins: readonly DexCoin[], bounds: SwapBounds, { checkpoint, firstParam }: Readonly<{ checkpoint: string; firstParam: number }>) {
  const { native, tracked, perCoin } = projectionsOf(coins, bounds);
  const views: readonly (readonly [types: readonly string[], view: string, match: string])[] = [
    [native, "dex_swap_volume_coverage", "TRUE"], [tracked, "dex_swap_volume_tracked_coverage", "TRUE"],
    [perCoin, "dex_swap_volume_coin_coverage", "coverage.coin_type = asked.coin_type"],
  ];
  const kept = views.filter(([types]) => types.length > 0);
  if (!kept.length) return null;
  return {
    values: kept.map(([types]) => types),
    sql: `SELECT coin_type, max(started_at_ms) AS started_at_ms FROM (${kept.map(([, view, match], n) => `
      SELECT asked.coin_type, coverage.started_at_ms FROM unnest($${firstParam + n}::text[]) asked(coin_type)
      JOIN chain_read_v1.${view} coverage ON ${match} WHERE coverage.checkpoint >= ${checkpoint}::bigint`).join(" UNION ALL ")}
    ) kept GROUP BY coin_type`,
  };
}

function dexReadArgs(coins: readonly DexCoin[], window: HomeTrendingWindow, bounds: HomeBounds, kinds: readonly string[]) {
  const toMs = bounds.dexClockMs;
  if (toMs === undefined || coins.length === 0 || !kinds.includes("trade_buy") || !kinds.includes("trade_sell")) {
    return null;
  }
  const { native, tracked, perCoin } = projectionsOf(coins, bounds);
  if (native.length === 0 && tracked.length === 0 && perCoin.length === 0) return null;
  const values = [native, volumeWindowStartMs(toMs, window), toMs, bounds.marketCheckpoint];
  return {
    toMs,
    includeTracked: tracked.length > 0,
    includePerCoin: perCoin.length > 0,
    values: [...values, ...(tracked.length ? [tracked] : []), ...(perCoin.length ? [perCoin] : [])],
  };
}

export type HomeDexRead = Readonly<{
  volume: HomeDexVolume;
  swaps: NonNullable<HomeCoin["dex_swaps"]>;
  /**
   * The window's curve and DEX dollars bought less sold, cents; null when unknown (unpriced, unsided or short
   * coverage). Absent when the swaps carry no trade side, so the net was never read. Never on the wire as is.
   */
  netUsd?: string | null;
}>;

/** A five-minute read's volume, dated so a newer live frame can replace it. */
export function recentVolumeOf({ volume, swaps }: HomeDexRead): HomeRecentVolume {
  return { usd: volume.usd, usd_complete: volume.usd_complete, market_checkpoint: swaps.market_checkpoint, as_of_ms: swaps.to_ms };
}

/** The covered count, with its buy/sell split only when every counted swap has a known direction. */
function swapsOf(row: VolumeRow, marketCheckpoint: number, toMs: number): HomeDexRead["swaps"] {
  const count = row.swaps === null ? null : Number(row.swaps);
  const buys = Number(row.buys);
  const sells = Number(row.sells);
  const sides = count !== null && buys + sells === count ? { buys, sells } : undefined;
  return { scope: "cetus_bluefin", count, market_checkpoint: marketCheckpoint, to_ms: toMs, ...(sides && { sides }) };
}

/** Whether `readDexVolumes` would query at all (some coins, a DEX clock), so a caller can skip opening a connection for nothing. */
export function hasDexVolumeRead(coins: readonly DexCoin[], window: HomeTrendingWindow, bounds: HomeBounds, kinds: readonly string[]): boolean {
  return dexReadArgs(coins, window, bounds, kinds) !== null;
}

/** Runs a read, or takes the answer another process has under the same key. */
type ShareVolumes = (key: string, read: () => Promise<readonly VolumeRow[]>) => Promise<readonly VolumeRow[]>;

/**
 * Tracked coins can show priced swaps while their coverage fills the requested window. `share` gets the statement and
 * all its values as the key, so an answer is reused only for the same coins, coverage, window and checkpoint.
 */
export async function readDexVolumes(
  db: ReadableDatabase,
  coins: readonly DexCoin[],
  window: HomeTrendingWindow,
  bounds: HomeBounds,
  kinds: readonly string[],
  share: ShareVolumes = (_, read) => read(),
): Promise<ReadonlyMap<string, HomeDexRead>> {
  const args = dexReadArgs(coins, window, bounds, kinds);
  if (!args) return new Map();
  const sql = volumeSql(args.includeTracked, args.includePerCoin, Boolean(bounds.hasDexTradeSides));
  assertChainReadThroughViews(sql);
  const rows = await share(`home.dex-volumes:v1:${JSON.stringify([sql, args.values])}`, async () => (await db.read<VolumeRow>(sql, args.values)).rows);
  return new Map(rows.map((row) => [row.coin_type, {
    volume: {
      ...pricedVolume(row.usd, row.complete),
      venues: {
        cetus: pricedVolume(row.cetus_usd, row.cetus_complete),
        bluefin: pricedVolume(row.bluefin_usd, row.bluefin_complete),
      },
    },
    swaps: swapsOf(row, bounds.marketCheckpoint, args.toMs),
    ...(row.net_usd !== undefined && { netUsd: row.net_usd }),
  }]));
}
