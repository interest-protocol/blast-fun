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

/** The start of every candle on the plot, newest first. */
function* candleStarts(drawn: readonly DrawnSeries[], interval: ChartControls["interval"]) {
  let last: number | undefined;
  for (let pool = drawn.length - 1; pool >= 0; pool--) {
    const { candles } = drawn[pool]!.page;
    for (let index = candles.length - 1; index >= 0; index--) {
      const start = candleBucketStart(interval, candles[index]!.bucketStart);
      if (start !== last) yield last = start;
    }
  }
}

/**
 * Whether VWAP's points make a line: the library draws none from a single join. Every day but the newest leaves its last
 * candle out. It goes back from the newest candle, so a few of them answer it.
 */
function joinsUp(drawn: readonly DrawnSeries[], firstFullDay: number, interval: ChartControls["interval"]): boolean {
  let joins = 0, points = 1, day: number | undefined;
  for (const start of candleStarts(drawn, interval)) {
    const own = Math.floor(start / DAY_MS);
    if (own < firstFullDay || joins > 1) break;
    if (own === day && ++points > 1) joins++;
    // The first candle met is the newest day's, and has a point.
    else if (own !== day) points = day === undefined ? 1 : 0;
    day = own;
  }
  return joins > 1;
}

/** Why the chart on screen draws no VWAP for its newest day, for the Indicators menu; undefined when it does. */
export function vwapMissing({ drawn, firstFullDay, controls }: Readonly<{ drawn: readonly DrawnSeries[]; firstFullDay: number; controls: ChartControls }>): string | undefined {
  if (candleIntervalMs(controls.interval) >= DAY_MS) return "Needs candles under 1d";
  const newest = drawn.at(-1)?.page.candles.at(-1)?.bucketStart;
  if (newest === undefined) return undefined;
  if (Math.floor(newest / DAY_MS) < firstFullDay) return "Needs candles from 00:00 UTC";
  return joinsUp(drawn, firstFullDay, controls.interval) ? undefined : "Needs more candles";
}
