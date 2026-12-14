import { CANDLE_PAGE, candleBucketStart, candleIntervalMs } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { CHART_INTERVALS, type ChartInterval } from "./chart-model.ts";

/** Leave room for the price scale and the newest bar. Count occupied buckets, not elapsed minutes. */
export function overviewInterval(times: readonly number[], source: ChartInterval, width: number): ChartInterval {
  if (source === "1s" || width <= 0) return source;
  // Match barFit's minimum readable spacing. On narrow plots an oversized
  // gutter can turn six hours of five-minute bars into just 24 candles.
  const capacity = Math.max(24, width <= 500 ? Math.floor((width - 84) / 4) : Math.floor((width - 120) / 5));
  const fourHourCapacity = Math.max((Math.min(width, 500) - 84) / 2, (width - 120) / 4);
  let previous = source;
  for (const interval of CHART_INTERVALS) {
    if (candleIntervalMs(interval) < candleIntervalMs(source)) continue;
    const count = new Set(times.map(time => candleBucketStart(interval, time))).size;
    // A full day can hide six four-hour swings. Keep at least the history
    // the phone can fit at 2 px per bar when the trade panel takes desktop space.
    if (interval === "4h" && count <= fourHourCapacity) return interval;
    // A wide step (notably 4h to 1d) can flatten a short burst into just a few bars.
    if (count < Math.min(20, capacity / 3)) return previous;
    if (count <= capacity) return interval;
    previous = interval;
  }
  return previous;
}

/** A short burst on an old coin can hide inside a single daily bar. Request finer
 * candles once, bounded by the occupied source buckets even when they are months apart. */
export function burstInterval(times: readonly number[], source: ChartInterval): ChartInterval | undefined {
  const count = new Set(times).size;
  if (!count || count >= 20 || source === "1s") return;
  const occupied = count * candleIntervalMs(source);
  return CHART_INTERVALS.find(interval => candleIntervalMs(interval) < candleIntervalMs(source)
    && occupied / candleIntervalMs(interval) < CANDLE_PAGE.max);
}
