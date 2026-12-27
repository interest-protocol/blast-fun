import { candleBucketStart, candleIntervalMs } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { DrawnSeries } from "./chart-geometry.ts";
import { pageTruncated, type ChartControls, type ChartRequest } from "./chart-model.ts";

const DAY_MS = candleIntervalMs("1d");

/**
 * The first UTC day whose candles `drawn` holds from its first minute. All of them, for a coin's whole history. A pool
 * drawn without the whole curve before it, read after it closed, starts at the migration.
 */
export function firstFullDay(drawn: readonly DrawnSeries[], request: ChartRequest, migrationAt?: number): number {
  const curve = migrationAt === undefined || drawn.some(({ source, observedAt }) => source === "curve" && (observedAt ?? 0) >= migrationAt);
  const from = drawn.map(({ page }) => pageTruncated(page, request) ? page.candles[0]?.bucketStart ?? 0 : request.from ?? 0);
  return Math.ceil(Math.max(curve ? 0 : migrationAt, ...from) / DAY_MS);
}

/** Why the chart on screen draws no VWAP for its newest day, for the Indicators menu; undefined when it does. */
export function vwapMissing({ drawn, firstFullDay, controls }: Readonly<{ drawn: readonly DrawnSeries[]; firstFullDay: number; controls: ChartControls }>): string | undefined {
  if (candleIntervalMs(controls.interval) >= DAY_MS) return "Needs candles under 1d";
  // The library joins a line's points from the third on.
  const candles = new Set(drawn.flatMap(({ page }) => page.candles.map(({ bucketStart }) => candleBucketStart(controls.interval, bucketStart))));
  if (candles.size > 0 && candles.size < 3) return "Needs 3 candles";
  const newest = drawn.at(-1)?.page.candles.at(-1)?.bucketStart;
  return newest !== undefined && Math.floor(newest / DAY_MS) < firstFullDay ? "Needs candles from 00:00 UTC" : undefined;
}
