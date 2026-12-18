import { chartKey, rangeIntervals, type ChartControls } from "./chart-model";
import type { ChartSnapshot } from "./chart-client";

/**
 * How long a background read may stand in for a fresh one. The stream's first fence reloads a pool whose last event
 * is past the seed's checkpoint, so an older seed is corrected within a round trip; past this it is not shown at all.
 */
export const PREFETCH_FRESH_MS = 60_000;

/** The intervals beside the shown one in its range's list, the two a trader is most likely to press next. */
export function neighbourControls(controls: ChartControls): ChartControls[] {
  if (controls.range === "live") return [];
  const intervals = rangeIntervals(controls.range);
  const at = intervals.indexOf(controls.interval);
  if (at < 0) return [];
  return [intervals[at - 1], intervals[at + 1]]
    .filter((interval) => interval !== undefined)
    .map((interval) => ({ range: controls.range, interval }));
}

/**
 * Background reads of the neighbouring intervals, keyed like the chart's own state. One read per key at a time; a
 * read older than `PREFETCH_FRESH_MS` is dropped rather than shown.
 */
export class IntervalPrefetch {
  private readonly reads = new Map<string, { at: number; snapshot?: ChartSnapshot; pending?: Promise<void> }>();

  /** Starts a read for each neighbour not already fresh or on its way. */
  warm(controls: ChartControls, read: (next: ChartControls, now: number) => Promise<ChartSnapshot>, now: number) {
    for (const next of neighbourControls(controls)) {
      const key = chartKey(next);
      const known = this.reads.get(key);
      if (known && (known.pending || now - known.at < PREFETCH_FRESH_MS)) continue;
      const entry: { at: number; snapshot?: ChartSnapshot; pending?: Promise<void> } = { at: now };
      entry.pending = read(next, now).then(
        (snapshot) => { if (this.reads.get(key) === entry) this.reads.set(key, { at: snapshot.readAt, snapshot }); },
        () => { if (this.reads.get(key) === entry) this.reads.delete(key); },
      );
      this.reads.set(key, entry);
    }
  }

  /** The fresh snapshot for `controls`, taken out of the cache so it seeds the chart once. */
  take(controls: ChartControls, now: number): ChartSnapshot | undefined {
    const key = chartKey(controls);
    const entry = this.reads.get(key);
    if (!entry?.snapshot) return undefined;
    this.reads.delete(key);
    return now - entry.at < PREFETCH_FRESH_MS ? entry.snapshot : undefined;
  }

  clear() {
    this.reads.clear();
  }
}
