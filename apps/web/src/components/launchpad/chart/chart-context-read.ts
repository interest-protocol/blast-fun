import { readChartSnapshot, type ChartSnapshot, type ChartSource } from "./chart-client.ts";
import { tradedBuckets, type ChartControls } from "./chart-model.ts";
import { contextCount, contextInterval, contextRetainsHistory, finerContextInterval } from "./chart-context.ts";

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
  return fitContextCandidate(controls, next => readChartSnapshot(source, next, dependencies, now), now, width, explicit, current);
}

export async function fitContextCandidate(
  controls: ChartControls,
  read: (controls: ChartControls) => Promise<ChartSnapshot>,
  now: number,
  width: number,
  explicit: boolean,
  current: () => boolean,
): Promise<Readonly<{ snapshot: ChartSnapshot; controls: ChartControls }> | null> {
  let next = controls;
  let snapshot = await read(next);
  if (!current()) return null;
  const states = snapshot.pools.map(([, read]) => read.section.state);
  if (explicit || !states.includes("available") || states.includes("stale") || states.includes("unavailable")) return { snapshot, controls: next };
  let times = snapshotTrades(snapshot);
  const finer = finerContextInterval(next);
  if (contextCount(times, next, now, width) < 8 && next.interval !== finer) {
    const detailControls = { ...next, interval: finer };
    const detail = await read(detailControls);
    if (!current()) return null;
    const detailTimes = snapshotTrades(detail);
    if (contextRetainsHistory(detailTimes, detailControls, times, next)) {
      next = detailControls;
      snapshot = detail;
      times = detailTimes;
    }
  }
  const interval = contextInterval(times, next, now, width);
  if (interval !== next.interval) {
    next = { ...next, interval };
    snapshot = await read(next);
    if (!current()) return null;
  }
  return { snapshot, controls: next };
}
