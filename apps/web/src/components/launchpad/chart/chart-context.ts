import { candleBucketStart, candleIntervalMs } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { chartRequest, type ChartControls } from "./chart-model.ts";

/** A quiet bounded range widens only when it gains distinct older activity and retains its current trades. */
export function contextImproves(nextTimes: readonly number[], next: ChartControls, previousTimes: readonly number[], previous: ChartControls, now: number): boolean {
  const from = chartRequest(previous, now).from ?? -Infinity;
  const before = [...new Set(previousTimes.filter(at => at >= from))];
  const after = [...new Set(nextTimes.map(at => candleBucketStart(next.interval, at)))];
  const grid = candleIntervalMs(next.interval) > candleIntervalMs(previous.interval) ? next.interval : previous.interval;
  const kept = new Set(after.map(at => candleBucketStart(grid, at)));
  const shown = new Set(before.map(at => candleBucketStart(grid, at)));
  if (previous.range === "all") {
    return after.length > shown.size && [...shown].every(at => kept.has(at));
  }
  return kept.size > shown.size && after.some(at => at < candleBucketStart(grid, from))
    && [...shown].every(at => kept.has(at));
}
