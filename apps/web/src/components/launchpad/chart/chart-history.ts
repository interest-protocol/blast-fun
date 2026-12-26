import { CANDLE_PAGE, candleBucketStart, candleIntervalMs, comparePrices, type Candle } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { Section } from "@blast/core/modules/launchpad-contract/section.ts";

import type { ChartPoolRead, ChartSnapshot, PoolClose, StreamChartPage } from "./chart-client.ts";
import { sumUsd } from "./chart-live-model.ts";
import { CHART_INTERVALS, chartKey, chartRequest, type ChartControls, type ChartInterval } from "./chart-model.ts";

type ChartSection = Section<StreamChartPage>;
type Held = Readonly<{ interval: ChartInterval; section: Extract<ChartSection, { state: "available" | "empty" }>; whole: boolean; settled: boolean }>;

/** Two candles' dollars: unknown when either's are, unless that one took no money. */
function joinUsd(earlier: Candle, later: Candle): string | null {
  if (earlier.volumeUsd === null && earlier.volumeQuote === 0n) return later.volumeUsd;
  if (later.volumeUsd === null && later.volumeQuote === 0n) return earlier.volumeUsd;
  return sumUsd(earlier.volumeUsd, later.volumeUsd);
}

function joinCandles(earlier: Candle, later: Candle): Candle {
  return {
    ...later,
    bucketStart: earlier.bucketStart,
    open: earlier.open,
    high: comparePrices(later.high, earlier.high) > 0 ? later.high : earlier.high,
    low: comparePrices(later.low, earlier.low) < 0 ? later.low : earlier.low,
    volumeQuote: earlier.volumeQuote + later.volumeQuote,
    volumeMeme: earlier.volumeMeme + later.volumeMeme,
    volumeUsd: joinUsd(earlier, later),
    buys: earlier.buys + later.buys,
    sells: earlier.sells + later.sells,
    trades: earlier.trades + later.trades,
  };
}

/**
 * Longer candles from shorter ones, as blast-infra derives its own (`candles::derive`), except that a candle has dollars
 * only when all its parts do: a part of the sum over the whole volume would draw its price too low.
 */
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

/** Which page to draw from: the newest and, of two as new, the one that holds all of its checkpoint. */
const rank = ({ section, settled }: Held) => (section.provenance.checkpoint ?? -1) + (settled ? .5 : 0);

/** Whether every candle of `interval` splits into whole candles of `finer`. */
export const splitsInto = (interval: ChartInterval, finer: ChartInterval) => candleIntervalMs(interval) % candleIntervalMs(finer) === 0;

/**
 * The candle pages this chart has read, kept current by its stream, so a change of candle size or range draws from
 * them at once instead of waiting for a read. A `whole` page holds its pool's every candle: any longer candle follows
 * from it. The stream then checks what was drawn against its fence, and reads only when trades landed since.
 */
export class ChartHistory {
  private readonly pools = new Map<string, Map<string, Held>>();
  /** Each pool's newest close, whatever candle size brought it. */
  private readonly closes = new Map<string, PoolClose>();

  /**
   * Keeps a pool's page. `settled`: a read brought it, so it holds all of its checkpoint; one the stream added to may hold
   * only the first of that checkpoint's trades. Delayed and failed reads, and Live's tape, are not history to draw another chart from.
   */
  keep(pool: string, controls: ChartControls, section: ChartSection, now: number, settled = true): void {
    this.noteClose(pool, section, settled);
    if (controls.range === "live" || (section.state !== "available" && section.state !== "empty")) return;
    const held = this.pools.get(pool) ?? new Map<string, Held>();
    this.pools.set(pool, held);
    const key = chartKey(controls);
    const known = held.get(key)?.section.provenance.checkpoint ?? -1;
    if ((section.provenance.checkpoint ?? -1) < known) return;
    const { limit = 0 } = chartRequest(controls, now);
    const whole = section.state === "empty" || section.data.candles.length < limit - PAGE_SLACK;
    held.set(key, { interval: controls.interval, section, whole, settled });
  }

  private noteClose(pool: string, section: ChartSection, whole: boolean): void {
    if (section.state !== "available" && section.state !== "stale") return;
    const price = section.data.candles.at(-1)?.close;
    const { checkpoint } = section.provenance;
    const known = this.closes.get(pool);
    if (price === undefined || checkpoint === null || checkpoint < (known?.checkpoint ?? -1)) return;
    // A trade of a checkpoint a read already brought whole is not its last word.
    if (known?.whole && !whole && known.checkpoint === checkpoint) return;
    this.closes.set(pool, { price, checkpoint, provenance: section.provenance, whole });
  }

  /** The pool's price when it is newer than what `held` closes at. */
  private newerThan({ section, settled }: Held, close: string | undefined, pool: string): PoolClose | undefined {
    const latest = this.closes.get(pool);
    const checkpoint = section.provenance.checkpoint ?? -1;
    const later = latest && (latest.checkpoint > checkpoint || (latest.checkpoint === checkpoint && !settled));
    return later && latest.price !== close ? latest : undefined;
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
      if (!best || rank(held) > rank(best)) best = held;
    }
    // An empty answer names no page to stream onto.
    if (best?.section.state !== "available") return null;
    const { data, provenance } = best.section;
    const { limit } = chartRequest(controls, now);
    const candles = best.interval === controls.interval ? data.candles : joinInterval(data.candles, controls.interval);
    const page = { ...data, interval: controls.interval, candles: limit === undefined ? candles : candles.slice(-limit) };
    const newer = this.newerThan(best, candles.at(-1)?.close, pool);
    return { page, section: { state: "available", data: page, provenance }, ...(!best.settled && { unsettled: true }), ...(newer && { newer }) };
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
