import { candleBucketStart, candleIntervalMs, type CandleInterval } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { barFit } from "#web/components/charts/kline/kline-model.ts";
import { chartRequest, rangeIntervals, type ChartControls } from "./chart-model.ts";

/** Distinct traded candles in the same initial time window the plot draws. */
export function contextCount(tradeTimes: readonly number[], controls: ChartControls, now: number, plotWidth: number): number {
  const from = chartRequest(controls, now).from ?? -Infinity;
  const step = candleIntervalMs(controls.interval);
  const traded = [...new Set(tradeTimes.filter(at => at >= from).map(at => candleBucketStart(controls.interval, at)))].sort((a, b) => a - b);
  if (!traded.length) return 0;
  const { space, offset } = barFit(plotWidth, Number.MAX_SAFE_INTEGER);
  const capacity = Math.max(2, Math.floor((plotWidth - offset) / space));
  const latest = candleBucketStart(controls.interval, now);
  const lastTrade = traded.at(-1)!;
  const end = lastTrade < latest - (capacity - 1) * step
    ? Math.min(latest, lastTrade + Math.max(1, Math.floor(capacity / 4)) * step)
    : latest;
  const start = end - (capacity - 1) * step;
  return traded.filter(at => at >= start && at <= end).length;
}

/** An All view is an overview: preserve most available traded history without collapsing a burst. */
export function contextInterval(tradeTimes: readonly number[], controls: ChartControls, now: number, plotWidth: number): CandleInterval {
  if (controls.range === "live" || tradeTimes.length === 0) return controls.interval;
  let best = controls.interval;
  let mostVisible = 0;
  let bestCoverage = 0;
  const from = chartRequest(controls, now).from ?? -Infinity;
  const times = tradeTimes.filter(at => at >= from);
  for (const interval of rangeIntervals(controls.range)) {
    if (candleIntervalMs(interval) < candleIntervalMs(controls.interval)) continue;
    const visible = contextCount(times, { ...controls, interval }, now, plotWidth);
    const total = new Set(times.map(at => candleBucketStart(interval, at))).size;
    const coverage = total ? visible / total : 0;
    if (visible >= 8 && (controls.range !== "all" || coverage >= .75)) return interval;
    if (betterContext(visible, coverage, mostVisible, bestCoverage)) {
      best = interval;
      mostVisible = visible;
      bestCoverage = coverage;
    }
  }
  return best;
}

function betterContext(visible: number, coverage: number, previousVisible: number, previousCoverage: number): boolean {
  if (previousVisible < 8) return visible > previousVisible;
  return visible >= 8 && coverage > previousCoverage;
}

/** A coarse inherited interval may need a finer read; aggregation cannot recover that detail. */
export function contextProbeInterval(tradeTimes: readonly number[], controls: ChartControls, now: number, plotWidth: number): CandleInterval {
  const interval = contextInterval(tradeTimes, controls, now, plotWidth);
  return interval === controls.interval && contextCount(tradeTimes, controls, now, plotWidth) < 8
    ? finerContextInterval(controls)
    : interval;
}


/** An overview may use fewer candles when it reveals more of the move; never replace useful detail with two bars. */
export function contextImproves(nextTimes: readonly number[], next: ChartControls, previousTimes: readonly number[], previous: ChartControls, now: number, width: number): boolean {
  if (!contextRetainsHistory(nextTimes, next, previousTimes, previous)) return false;
  const shown = contextCount(previousTimes, previous, now, width);
  const candidate = contextCount(nextTimes, next, now, width);
  if (previous.range !== "all" || next.range !== "all" || shown < 8) return candidate > shown;
  if (candidate < 8) return false;
  const coverage = (times: readonly number[], controls: ChartControls, visible: number) => {
    const total = new Set(times.map(at => candleBucketStart(controls.interval, at))).size;
    return total ? visible / total : 0;
  };
  return coverage(nextTimes, next, candidate) > coverage(previousTimes, previous, shown);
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
