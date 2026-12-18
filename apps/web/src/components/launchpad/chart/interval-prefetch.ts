import { useEffect, useRef, useState, type DOMAttributes } from "react";
import type { ChartPoolRead } from "./chart-client";
import { CHART_INTERVALS, chartKey, rangeIntervals, type ChartControls, type ChartInterval } from "./chart-model";

/** How long an early read may stand in for the one a press would start. The stream's fence still reloads it when trades landed since. */
export const PREFETCH_FRESH_MS = 10_000;
/** How long the pointer rests on an interval before its candles are read: a sweep across the row reads nothing. */
const DWELL_MS = 150;

/** The intervals beside the shown one in its range's list, the two a trader is most likely to pick from a menu. */
export function neighbourControls(controls: ChartControls): ChartControls[] {
  if (controls.range === "live") return [];
  const intervals = rangeIntervals(controls.range);
  const at = intervals.indexOf(controls.interval);
  if (at < 0) return [];
  return [intervals[at - 1], intervals[at + 1]]
    .filter((interval) => interval !== undefined)
    .map((interval) => ({ range: controls.range, interval }));
}

/** Early candle reads, one per interval and pool. A press takes the read whether it has landed or is still on its way. */
export class IntervalPrefetch {
  private readonly reads = new Map<string, { at: number; read: Promise<ChartPoolRead | null> }>();

  warm(controls: ChartControls, pools: readonly string[], read: (pool: string) => Promise<ChartPoolRead>, now: number) {
    for (const [key, entry] of this.reads) if (now - entry.at >= PREFETCH_FRESH_MS) this.reads.delete(key);
    for (const pool of pools) {
      const key = `${chartKey(controls)} ${pool}`;
      if (this.reads.has(key)) continue;
      // A failed early read answers null, so the press reads for itself.
      this.reads.set(key, { at: now, read: read(pool).then((answer) => answer.page ? answer : null, () => null) });
    }
  }

  /** A stream's read of one pool: the early one while it is fresh, unless the stream needs a `checkpoint` of its own. */
  async first(controls: ChartControls, pool: string, checkpoint: number | null, read: () => Promise<ChartPoolRead>): Promise<ChartPoolRead> {
    const early = checkpoint === null ? await this.take(controls, pool, Date.now()) : null;
    return early ?? read();
  }

  /** The fresh read for this interval and pool, handed out once. */
  take(controls: ChartControls, pool: string, now: number): Promise<ChartPoolRead | null> | null {
    const key = `${chartKey(controls)} ${pool}`;
    const entry = this.reads.get(key);
    this.reads.delete(key);
    return entry && now - entry.at < PREFETCH_FRESH_MS ? entry.read : null;
  }
}

/** What the pointer is about to pick: the interval under it, or the likeliest two when it opens an interval menu. */
function intended(target: EventTarget, controls: ChartControls, pressed: boolean): ChartControls[] {
  if (!(target instanceof Element)) return [];
  if (pressed && target.closest("[data-interval-menu]")) return neighbourControls(controls);
  const button = target.closest("[data-interval-choices] button");
  const interval: ChartInterval | undefined = CHART_INTERVALS.find((choice) => choice === button?.textContent);
  if (!interval || button?.matches(":disabled, [aria-disabled=true], [data-disabled]")) return [];
  if (controls.range === "live") return [{ range: "all", interval }];
  return interval === controls.interval ? [] : [{ ...controls, interval }];
}

/**
 * Reads an interval's candles when the trader reaches for it, so the press that follows plots sooner. Nothing is read
 * until then. `reach` sits on the chart's host: React passes it the events of the chart's sheet and full screen too.
 */
export function useIntervalPrefetch({ controls, pools, read }: Readonly<{
  controls: ChartControls;
  pools: (next: ChartControls, now: number) => readonly string[];
  read: (pool: string, next: ChartControls) => Promise<ChartPoolRead>;
}>) {
  const [prefetch] = useState(() => new IntervalPrefetch());
  const dwell = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(dwell.current), []);
  const warm = (target: EventTarget, pressed: boolean) => {
    const now = Date.now();
    for (const next of intended(target, controls, pressed)) prefetch.warm(next, pools(next, now), (pool) => read(pool, next), now);
  };
  const reach: DOMAttributes<HTMLDivElement> = {
    onPointerOver: ({ target, pointerType }) => {
      clearTimeout(dwell.current);
      if (pointerType === "mouse") dwell.current = setTimeout(() => warm(target, false), DWELL_MS);
    },
    onPointerDown: ({ target }) => warm(target, true),
  };
  return { prefetch, reach };
}
