import { canWidenPool, readChartSnapshot, type ChartSnapshot, type ChartSource } from "./chart-client.ts";
import type { Section } from "@blast/core/modules/launchpad-contract/section.ts";
import { tradedBuckets, type ChartCandlePage, type ChartControls } from "./chart-model.ts";
import { contextCount, contextImproves, contextInterval, contextRetainsHistory, finerContextInterval } from "./chart-context.ts";

export function snapshotTrades(snapshot: ChartSnapshot): number[] {
  return sectionTrades(snapshot.pools.map(([, read]) => read.section));
}

export function sectionTrades(sections: Iterable<Section<ChartCandlePage>>): number[] {
  return Array.from(sections).flatMap(section => section.state === "available" || section.state === "stale" ? tradedBuckets(section.data.candles) : []);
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
  const first = await read(next);
  let snapshot = first;
  if (!current()) return null;
  const states = snapshot.pools.map(([, read]) => read.section.state);
  if (explicit || !states.includes("available") || states.includes("stale") || states.includes("unavailable")) return { snapshot, controls: next };
  const originalTimes = snapshotTrades(first);
  let times = originalTimes;
  const optional = async (choice: ChartControls) => {
    const candidate = await read(choice).catch(() => null);
    if (!candidate || !current()) return;
    const previous = new Map(snapshot.pools);
    if (!candidate.pools.every(([pool, read]) => canWidenPool(read.section, previous.get(pool)?.section))) return;
    const activity = snapshotTrades(candidate);
    if (!activity.length || !contextRetainsHistory(activity, choice, times, next)) return;
    next = choice;
    snapshot = candidate;
    times = activity;
  };
  const finer = finerContextInterval(next);
  if (contextCount(times, next, now, width) < 8 && next.interval !== finer) {
    await optional({ ...next, interval: finer });
    if (!current()) return null;
  }
  const interval = contextInterval(times, next, now, width);
  if (interval === controls.interval) return { snapshot: first, controls };
  if (interval !== next.interval) await optional({ ...next, interval });
  if (!current()) return null;
  if (interval !== next.interval && contextImproves(originalTimes, controls, times, next, now, width)) return { snapshot: first, controls };
  return { snapshot, controls: next };
}
