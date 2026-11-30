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

/** Keep readable recent detail; widen only when the current window lacks traded context. */
export function contextInterval(tradeTimes: readonly number[], controls: ChartControls, now: number, plotWidth: number): CandleInterval {
  if (controls.range === "live" || tradeTimes.length === 0) return controls.interval;
  let best = controls.interval;
  let mostVisible = contextCount(tradeTimes, controls, now, plotWidth);
  if (mostVisible >= 8) return best;
  for (const interval of rangeIntervals(controls.range)) {
    if (candleIntervalMs(interval) <= candleIntervalMs(controls.interval)) continue;
    const visible = contextCount(tradeTimes, { ...controls, interval }, now, plotWidth);
    if (visible > mostVisible) { best = interval; mostVisible = visible; }
    if (visible >= 8) return interval;
  }
  return best;
}


/** A coarse inherited interval may need a finer read; aggregation cannot recover that detail. */
export function contextProbeInterval(tradeTimes: readonly number[], controls: ChartControls, now: number, plotWidth: number): CandleInterval {
  const interval = contextInterval(tradeTimes, controls, now, plotWidth);
  return interval === controls.interval && contextCount(tradeTimes, controls, now, plotWidth) < 3
    ? rangeIntervals(controls.range)[0]!
    : interval;
}
