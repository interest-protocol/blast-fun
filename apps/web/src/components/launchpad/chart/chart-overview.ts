import { CANDLE_PAGE, candleBucketStart, candleIntervalMs } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { OPENING_BARS, OPENING_SPACE } from "#web/components/charts/kline/kline-model.ts";
import { OVERVIEW_INTERVALS, type ChartInterval } from "./chart-model.ts";

const WEEK = 7 * 86_400_000;
const BURST = 2 * 86_400_000;

/** The last week of trading, once it has candles enough to show a move. Before that, all of it. */
function recentTimes(times: readonly number[]): readonly number[] {
  const end = times.reduce((latest, time) => Math.max(latest, time), 0);
  const recent = times.filter(time => time > end - WEEK);
  return new Set(recent).size >= 20 ? recent : times;
}

/** Leave room for the price scale and the newest bar. Count occupied buckets, not elapsed minutes. */
export function overviewInterval(history: readonly number[], source: ChartInterval, width: number): ChartInterval {
  if (source === "1s" || width <= 0) return source;
  const times = recentTimes(history);
  // What `barFit` shows on opening. On narrow plots an oversized gutter would leave too few candles.
  const capacity = Math.min(OPENING_BARS, Math.max(24, Math.floor((width - (width <= 500 ? 88 : 120)) / OPENING_SPACE)));
  // On a phone two days or less may start just off the plot rather than flatten into a few bars. A longer time is all in view.
  // Two pools' trades can come in either order.
  const [first, last] = times.reduce(([from, to], time) => [Math.min(from, time), Math.max(to, time)], [Infinity, 0]);
  const brief = last! - first! <= BURST;
  const burstCapacity = width <= 500 && brief ? capacity * 1.3 : capacity;
  let previous = source;
  let previousCount = 0;
  for (const interval of OVERVIEW_INTERVALS) {
    if (candleIntervalMs(interval) < candleIntervalMs(source)) continue;
    const count = new Set(times.map(time => candleBucketStart(interval, time))).size;
    // A wide step (notably 4h to 1d) can flatten a short burst into just a few bars.
    if (count < Math.min(20, capacity / 3) && previousCount <= burstCapacity) return previous;
    if (count <= capacity) return interval;
    previous = interval;
    previousCount = count;
  }
  return previous;
}

/** A short burst on an old coin can hide inside a single daily bar. Request finer
 * candles once, bounded by the occupied source buckets even when they are months apart. */
export function burstInterval(times: readonly number[], source: ChartInterval): ChartInterval | undefined {
  const count = new Set(times).size;
  if (!count || count >= 20 || source === "1s") return;
  const occupied = count * candleIntervalMs(source);
  return OVERVIEW_INTERVALS.find(interval => candleIntervalMs(interval) < candleIntervalMs(source)
    && occupied / candleIntervalMs(interval) < CANDLE_PAGE.max);
}
