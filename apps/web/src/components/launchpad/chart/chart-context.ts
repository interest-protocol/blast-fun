import { candleBucketStart, candleIntervalMs, type CandleInterval } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { barFit, MAX_FILLED_BARS } from "#web/components/charts/kline/kline-model.ts";
import { chartRequest, rangeIntervals, type ChartControls } from "./chart-model.ts";

/** Real activity in the same capped-gap, readable-bar window as KLine's initial plot. */
function contextWindow(tradeTimes: readonly number[], controls: ChartControls, now: number, plotWidth: number) {
  const from = chartRequest(controls, now).from ?? -Infinity;
  const step = candleIntervalMs(controls.interval);
  const traded = [...new Set(tradeTimes.filter(at => at >= from).map(at => candleBucketStart(controls.interval, at)))].sort((a, b) => a - b);
  if (!traded.length) return { traded, visible: traded };
  const last = traded.at(-1)!;
  const endTime = Math.max(candleBucketStart(controls.interval, now), last);
  const fillFrom = endTime - (MAX_FILLED_BARS - 1) * step;
  // Older real bars remain; only the newest empty time slots are materialized by fillGaps.
  let position = 0;
  const positions = traded.map((at, index) => {
    if (index) position += 1 + Math.max(0, Math.round((at - Math.max(traded[index - 1]! + step, fillFrom)) / step));
    return position;
  });
  const tail = Math.max(0, Math.round((endTime - Math.max(last + step, fillFrom)) / step) + 1);
  const count = position + tail + 1;
  const { space, offset } = barFit(plotWidth, count);
  const capacity = Math.max(1, Math.floor((plotWidth - offset) / space));
  const end = position < count - capacity
    ? Math.min(count - 1, position + Math.max(1, Math.floor(capacity / 4)))
    : count - 1;
  return { traded, visible: traded.filter((_, index) => positions[index]! >= end - capacity + 1 && positions[index]! <= end) };
}

export function contextCount(tradeTimes: readonly number[], controls: ChartControls, now: number, plotWidth: number): number {
  return contextWindow(tradeTimes, controls, now, plotWidth).visible.length;
}

/** Fit the available move first, then keep the finest readable candles that contain it. */
export function contextInterval(tradeTimes: readonly number[], controls: ChartControls, now: number, plotWidth: number): CandleInterval {
  if (controls.range === "live" || tradeTimes.length === 0) return controls.interval;
  for (const interval of rangeIntervals(controls.range)) {
    if (candleIntervalMs(interval) < candleIntervalMs(controls.interval)) continue;
    const { traded, visible } = contextWindow(tradeTimes, { ...controls, interval }, now, plotWidth);
    if (visible.length === traded.length) return interval;
  }
  // Beyond the coarsest interval, retain older bars for pan/zoom and open on recent readable activity.
  return rangeIntervals(controls.range).at(-1)!;
}

/** Probe finer detail only when the known move would still fit at that resolution. */
export function contextProbeInterval(tradeTimes: readonly number[], controls: ChartControls, now: number, plotWidth: number): CandleInterval {
  const interval = contextInterval(tradeTimes, controls, now, plotWidth);
  if (interval !== controls.interval || !tradeTimes.length) return interval;
  const finer = contextWindow(tradeTimes, controls, now, plotWidth).traded.length === 1
    ? rangeIntervals(controls.range)[0]!
    : finerContextInterval(controls);
  return contextInterval(tradeTimes, { ...controls, interval: finer }, now, plotWidth) === finer ? finer : interval;
}

/** Earlier history beats candle count; equivalent coverage may gain finer real detail. */
export function contextImproves(nextTimes: readonly number[], next: ChartControls, previousTimes: readonly number[], previous: ChartControls, now: number, width: number): boolean {
  if (!contextRetainsHistory(nextTimes, next, previousTimes, previous)) return false;
  const oldWindow = contextWindow(previousTimes, previous, now, width);
  const newWindow = contextWindow(nextTimes, next, now, width);
  const before = oldWindow.visible;
  const after = newWindow.visible;
  if (!after.length) return false;
  if (!before.length) return true;
  // Compare both views on the same grid: a daily bucket cannot claim precision its source did not provide.
  const grid = candleIntervalMs(next.interval) > candleIntervalMs(previous.interval) ? next.interval : previous.interval;
  const bucket = (at: number) => candleBucketStart(grid, at);
  if (bucket(after.at(-1)!) < bucket(before.at(-1)!)) return false;
  if (bucket(after[0]!) !== bucket(before[0]!)) return bucket(after[0]!) < bucket(before[0]!);
  const beforeComplete = before.length === oldWindow.traded.length;
  const afterComplete = after.length === newWindow.traded.length;
  if (beforeComplete !== afterComplete) return afterComplete;
  return after.length > before.length;
}

/** Probe one interval finer so a capped minute page does not discard weeks already read. */
export function finerContextInterval(controls: ChartControls): CandleInterval {
  const intervals = rangeIntervals(controls.range);
  return intervals[Math.max(0, intervals.indexOf(controls.interval) - 1)]!;
}

/** Compare both responses on the same bucket grid, rather than each page's own denominator. */
export function contextRetainsHistory(nextTimes: readonly number[], next: ChartControls, previousTimes: readonly number[], previous: ChartControls): boolean {
  if (next.range !== "all" || previous.range !== "all") return true;
  const interval = candleIntervalMs(next.interval) > candleIntervalMs(previous.interval) ? next.interval : previous.interval;
  const kept = new Set(nextTimes.map(at => candleBucketStart(interval, at)));
  return previousTimes.every(at => kept.has(candleBucketStart(interval, at)));
}
