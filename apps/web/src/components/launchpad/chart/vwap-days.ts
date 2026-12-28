import { candleIntervalMs } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { DrawnSeries } from "./chart-geometry.ts";
import { pageTruncated, type ChartControls, type ChartRequest } from "./chart-model.ts";

const DAY_MS = candleIntervalMs("1d");
const fullDay = new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", timeZone: "UTC" });

/**
 * The first UTC day whose candles `drawn` holds from its first minute. All of them, for a coin's whole history. A pool
 * drawn without the whole curve before it, read after it closed, starts at the migration.
 */
export function firstFullDay(drawn: readonly DrawnSeries[], request: ChartRequest, migrationAt?: number): number {
  const curve = migrationAt === undefined || drawn.some(({ source, observedAt }) => source === "curve" && (observedAt ?? 0) >= migrationAt);
  const from = drawn.map(({ page }) => pageTruncated(page, request) ? page.candles[0]?.bucketStart ?? 0 : request.from ?? 0);
  return Math.ceil(Math.max(curve ? 0 : migrationAt, ...from) / DAY_MS);
}

/** From which day the chart has a VWAP, for the Indicators menu; undefined when every day has one. The plot can hold older candles than the read. */
export function vwapMissing({ drawn, firstFullDay, controls }: Readonly<{ drawn: readonly DrawnSeries[]; firstFullDay: number; controls: ChartControls }>): string | undefined {
  if (candleIntervalMs(controls.interval) >= DAY_MS) return "Needs candles under 1d";
  const newest = drawn.at(-1)?.page.candles.at(-1)?.bucketStart;
  if (newest === undefined) return undefined;
  if (Math.floor(newest / DAY_MS) < firstFullDay) return "Needs candles from 00:00 UTC";
  // A range from before the coin's first trade cuts no day.
  const oldest = Math.floor(Math.min(...drawn.flatMap(({ page }) => page.candles[0]?.bucketStart ?? [])) / DAY_MS);
  return firstFullDay > 0 && oldest <= firstFullDay ? `From ${fullDay.format(firstFullDay * DAY_MS)}, 00:00 UTC` : undefined;
}
