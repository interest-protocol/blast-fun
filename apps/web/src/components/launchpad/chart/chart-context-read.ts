import { readChartSnapshot, type ChartSnapshot, type ChartSource } from "./chart-client.ts";
import { rangeIntervals, tradedBuckets, type ChartControls } from "./chart-model.ts";
import { contextCount, contextInterval } from "./chart-context.ts";

export function snapshotTrades(snapshot: ChartSnapshot): number[] {
  return snapshot.pools.flatMap(([, read]) => read.section.state === "available" ? tradedBuckets(read.section.data.candles) : []);
}

/** At most three bounded reads: candidate, optional finer detail, then its readable fit. */
export async function readContextCandidate(
  source: ChartSource,
  controls: ChartControls,
  dependencies: Parameters<typeof readChartSnapshot>[2],
  now: number,
  width: number,
  explicit: boolean,
  current: () => boolean,
): Promise<Readonly<{ snapshot: ChartSnapshot; controls: ChartControls }> | null> {
  let next = controls;
  let snapshot = await readChartSnapshot(source, next, dependencies, now);
  if (!current()) return null;
  if (explicit) return { snapshot, controls: next };
  let times = snapshotTrades(snapshot);
  const finest = rangeIntervals(next.range)[0]!;
  if (contextCount(times, next, now, width) < 3 && next.interval !== finest) {
    next = { ...next, interval: finest };
    snapshot = await readChartSnapshot(source, next, dependencies, now);
    if (!current()) return null;
    times = snapshotTrades(snapshot);
  }
  const interval = contextInterval(times, next, now, width);
  if (interval !== next.interval) {
    next = { ...next, interval };
    snapshot = await readChartSnapshot(source, next, dependencies, now);
    if (!current()) return null;
  }
  return { snapshot, controls: next };
}
