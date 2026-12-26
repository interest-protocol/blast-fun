import { CANDLE_PAGE, candleBucketStart, candleIntervalMs, comparePrices, type Candle } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { Section } from "@blast/core/modules/launchpad-contract/section.ts";

import type { ChartPoolRead, ChartSnapshot, StreamChartPage } from "./chart-client.ts";
import { addUsd } from "./chart-live-model.ts";
import { CHART_INTERVALS, chartKey, chartRequest, type ChartControls, type ChartInterval } from "./chart-model.ts";

type ChartSection = Section<StreamChartPage>;
type Held = Readonly<{ interval: ChartInterval; section: Extract<ChartSection, { state: "available" | "empty" }>; whole: boolean }>;

function joinCandles(earlier: Candle, later: Candle): Candle {
  return {
    ...later,
    bucketStart: earlier.bucketStart,
    open: earlier.open,
    high: comparePrices(later.high, earlier.high) > 0 ? later.high : earlier.high,
    low: comparePrices(later.low, earlier.low) < 0 ? later.low : earlier.low,
    volumeQuote: earlier.volumeQuote + later.volumeQuote,
    volumeMeme: earlier.volumeMeme + later.volumeMeme,
    volumeUsd: addUsd(earlier.volumeUsd, later.volumeUsd),
    buys: earlier.buys + later.buys,
    sells: earlier.sells + later.sells,
    trades: earlier.trades + later.trades,
  };
}

/** Longer candles from shorter ones, by the rule blast-infra derives its own with (`candles::derive`). */
export function joinInterval(candles: readonly Candle[], interval: ChartInterval): Candle[] {
  const joined: Candle[] = [];
  for (const candle of candles) {
    const bucketStart = candleBucketStart(interval, candle.bucketStart);
    const last = joined.at(-1);
    if (last?.bucketStart === bucketStart) joined[joined.length - 1] = joinCandles(last, candle);
    else joined.push({ ...candle, bucketStart });
  }
  return joined;
}

/** A bounded range's page size moves by a bucket with the clock: a page this close to full may have left older candles unread. */
const PAGE_SLACK = 2;

function fitsPage(candles: readonly Candle[], interval: ChartInterval, now: number): boolean {
  const first = candles[0];
  if (!first) return false;
  const trades = candles.reduce((sum, candle) => sum + candle.trades, 0);
  const buckets = Math.ceil((now - first.bucketStart) / candleIntervalMs(interval)) + 1;
  return Math.min(trades, buckets) < CANDLE_PAGE.max - PAGE_SLACK;
}

/** Whether every candle of `interval` splits into whole candles of `finer`. */
const splitsInto = (interval: ChartInterval, finer: ChartInterval) => candleIntervalMs(interval) % candleIntervalMs(finer) === 0;

/**
 * The candle pages this chart has read, kept current by its stream, so a change of candle size or range draws from
 * them at once instead of waiting for a read. A `whole` page holds its pool's every candle: any longer candle follows
 * from it. The stream then checks what was drawn against its fence, and reads only when trades landed since.
 */
export class ChartHistory {
  private readonly pools = new Map<string, Map<string, Held>>();

  /** Keeps a pool's page. Delayed and failed reads, and Live's tape, are not history to draw another chart from. */
  keep(pool: string, controls: ChartControls, section: ChartSection, now: number): void {
    if (controls.range === "live" || (section.state !== "available" && section.state !== "empty")) return;
    const held = this.pools.get(pool) ?? new Map<string, Held>();
    this.pools.set(pool, held);
    const key = chartKey(controls);
    const known = held.get(key)?.section.provenance.checkpoint ?? -1;
    if ((section.provenance.checkpoint ?? -1) < known) return;
    const { limit = 0 } = chartRequest(controls, now);
    const whole = section.state === "empty" || section.data.candles.length < limit - PAGE_SLACK;
    held.set(key, { interval: controls.interval, section, whole });
  }

  /** What to draw for `controls` now, or null when a pool has no page that answers it. */
  snapshot(controls: ChartControls, pools: readonly string[], now: number): ChartSnapshot | null {
    if (controls.range === "live") return null;
    const reads: (readonly [string, ChartPoolRead])[] = [];
    for (const pool of pools) {
      const read = this.read(pool, controls, now);
      if (!read) return null;
      reads.push([pool, read]);
    }
    return { key: chartKey(controls), readAt: now, pools: reads, densityChecked: true };
  }

  private read(pool: string, controls: ChartControls, now: number): ChartPoolRead | null {
    const key = chartKey(controls);
    let best: Held | null = null;
    for (const [heldKey, held] of this.pools.get(pool) ?? []) {
      if (heldKey !== key && !(held.whole && splitsInto(controls.interval, held.interval))) continue;
      if (!best || (held.section.provenance.checkpoint ?? -1) > (best.section.provenance.checkpoint ?? -1)) best = held;
    }
    // An empty answer names no page to stream onto.
    if (best?.section.state !== "available") return null;
    const { data, provenance } = best.section;
    const { limit } = chartRequest(controls, now);
    const candles = best.interval === controls.interval ? data.candles : joinInterval(data.candles, controls.interval);
    const page = { ...data, interval: controls.interval, candles: limit === undefined ? candles : candles.slice(-limit) };
    return { page, section: { state: "available", data: page, provenance } };
  }

  /**
   * The shortest candles whose whole history surely fits one page, for pools whose whole history is held in longer
   * ones: a pool has at most one candle per trade, and one per bucket since its first. One read of them answers every
   * longer candle. Null when they are held already.
   */
  finest(pools: readonly string[], now: number): ChartControls | null {
    const known = pools.map((pool) => [...this.pools.get(pool)?.values() ?? []].find((held) => held.whole)?.section);
    for (const interval of CHART_INTERVALS) {
      const next = { range: "all", interval } as const;
      if (this.snapshot(next, pools, now)) return null;
      if (known.every((section) => section?.state === "available" && fitsPage(section.data.candles, interval, now))) return next;
    }
    return null;
  }
}
