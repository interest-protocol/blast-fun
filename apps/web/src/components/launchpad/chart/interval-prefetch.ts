import { useEffect, useRef, useState, type DOMAttributes } from "react";
import type { ChartPoolRead } from "./chart-client";
import { splitsInto, type ChartHistory } from "./chart-history.ts";
import { chooseCandle, CHART_INTERVALS, OVERVIEW_INTERVALS, chartKey, type ChartControls, type ChartInterval } from "./chart-model";

/** How long an early read may stand in for the one a press would start. The stream's fence still reloads it when trades landed since. */
export const PREFETCH_FRESH_MS = 10_000;
/** How long the pointer rests on an interval before its candles are read: a sweep across the row reads nothing. */
const DWELL_MS = 150;

/** The intervals beside the shown one, the two a trader is most likely to pick from a menu. */
export function neighbourControls(controls: ChartControls): ChartControls[] {
  if (controls.range === "live") return [];
  const intervals: readonly ChartInterval[] = CHART_INTERVALS.filter(size => OVERVIEW_INTERVALS.some(native => size === native));
  const at = intervals.indexOf(controls.interval);
  if (at < 0) return [];
  return [intervals[at - 1], intervals[at + 1]]
    .filter((interval) => interval !== undefined)
    .map(chooseCandle);
}

/** Early candle reads, one per interval and pool. A press takes the read whether it has landed or is still on its way. */
export class IntervalPrefetch {
  private readonly reads = new Map<string, { at: number; read: Promise<ChartPoolRead | null> }>();
  /** Each pool's read of its `whole` history while it is on its way: any other read may turn out to answer only its own size. */
  private readonly landing = new Map<string, Readonly<{ controls: ChartControls; read: Promise<unknown> }>>();

  warm(controls: ChartControls, pools: readonly string[], read: (pool: string) => Promise<ChartPoolRead>, now: number, landed?: (pool: string, read: ChartPoolRead) => void, whole = false) {
    for (const [key, entry] of this.reads) if (now - entry.at >= PREFETCH_FRESH_MS) this.reads.delete(key);
    for (const pool of pools) {
      const key = `${chartKey(controls)} ${pool}`;
      if (this.reads.has(key)) continue;
      // A failed early read answers null, so the press reads for itself.
      const landing = read(pool).then((answer) => {
        if (!answer.page) return null;
        landed?.(pool, answer);
        return answer;
      }, () => null);
      this.reads.set(key, { at: now, read: landing });
      if (whole) {
        this.landing.set(pool, { controls, read: landing });
        void landing.then(() => { if (this.landing.get(pool)?.read === landing) this.landing.delete(pool); });
      }
    }
  }

  /**
   * A stream's read of one pool: the early one while it is fresh, else longer candles from a shorter page still on its
   * way, else its own. Never one that ends before the `checkpoint` the stream must reach.
   * `superseded`: what is on its way may never settle, so the stream reads for itself.
   */
  async first(controls: ChartControls, pool: string, checkpoint: number | null, read: () => Promise<ChartPoolRead>, history?: ChartHistory, superseded = false): Promise<ChartPoolRead> {
    if (superseded) return read();
    const reaches = (answer: ChartPoolRead | null | undefined) => answer && (checkpoint === null || (answer.section.provenance?.checkpoint ?? -1) >= checkpoint) ? answer : null;
    const early = reaches(await this.take(controls, pool, Date.now()));
    if (early) return early;
    // Live is drawn from its own tape: no candles answer it. Nor do longer candles answer shorter ones.
    const landing = controls.range === "live" ? undefined : this.landing.get(pool);
    if (landing && history && splitsInto(controls.interval, landing.controls.interval)) {
      await landing.read;
      const joined = reaches(history.snapshot(controls, [pool], Date.now())?.pools[0]?.[1]);
      if (joined && !joined.unsettled) return joined;
    }
    return read();
  }

  /** The fresh read for this interval and pool, handed out once. */
  take(controls: ChartControls, pool: string, now: number): Promise<ChartPoolRead | null> | null {
    const key = `${chartKey(controls)} ${pool}`;
    const entry = this.reads.get(key);
    this.reads.delete(key);
    return entry && now - entry.at < PREFETCH_FRESH_MS ? entry.read : null;
  }
}

/** What the pointer is about to pick: the interval under it, or the likeliest two when it opens an interval menu. Nothing anywhere else on the chart. */
function intended(target: EventTarget, controls: ChartControls, pressed: boolean): ChartControls[] {
  if (!(target instanceof Element)) return [];
  if (pressed && target.closest("[data-interval-menu]")) return neighbourControls(controls);
  const button = target.closest<HTMLElement>("[data-interval-choices] button");
  const interval: ChartInterval | undefined = CHART_INTERVALS.find((choice) => choice === (button?.dataset.sizeChoice ?? button?.textContent));
  if (!interval || button?.matches(":disabled, [aria-disabled=true], [data-disabled]")) return [];
  if (interval === controls.interval || interval.endsWith("s")) return [];
  // The sizes beside a chart's own period buttons keep that period.
  return [target.closest("[data-interval-choices=period]") ? { ...controls, interval } : chooseCandle(interval)];
}

/**
 * Calls `onReach` with the candle sizes a trader is about to pick: on a press, or once the pointer rests on a button.
 * `reach` sits on the chart's host: React passes it the events of the chart's sheet and full screen too.
 */
export function useIntervalReach(controls: ChartControls, onReach: (next: readonly ChartControls[], now: number) => void): DOMAttributes<HTMLDivElement> {
  const dwell = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(dwell.current), []);
  const reached = (target: EventTarget, pressed: boolean) => {
    const next = intended(target, controls, pressed);
    if (next.length) onReach(next, Date.now());
  };
  return {
    onPointerOver: ({ target, pointerType }) => {
      clearTimeout(dwell.current);
      if (pointerType === "mouse") dwell.current = setTimeout(() => reached(target, false), DWELL_MS);
    },
    onPointerLeave: () => clearTimeout(dwell.current),
    onPointerDown: ({ target }) => {
      clearTimeout(dwell.current);
      reached(target, true);
    },
  };
}

/**
 * Reads candles when the trader reaches for its candle sizes, so the press that follows plots at once. The first touch or
 * hover reads the shortest candles that hold the coin's whole history (`ChartHistory.finest`): every other choice is
 * drawn from them. An interval they cannot answer, on a coin with more trades than a page, is read when the pointer
 * rests on its button. Nothing is read until then.
 */
export function useIntervalPrefetch({ controls, pools, read, history }: Readonly<{
  controls: ChartControls;
  pools: (next: ChartControls, now: number) => readonly string[];
  read: (pool: string, next: ChartControls) => Promise<ChartPoolRead>;
  history: ChartHistory;
}>) {
  const [prefetch] = useState(() => new IntervalPrefetch());
  const load = (next: ChartControls, now: number, whole = false) => prefetch.warm(next, pools(next, now), (pool) => read(pool, next), now,
    (pool, answer) => history.keep(pool, next, answer.section, now), whole);
  const reach = useIntervalReach(controls, (next, now) => {
    const finest = history.finest(pools({ range: "all", interval: controls.interval }, now), now);
    if (finest) return load(finest, now, true);
    for (const one of next) {
      if (!history.snapshot(one, pools(one, now), now)) load(one, now);
    }
  });
  return { prefetch, reach };
}
