import { canWidenPool, readChartSnapshot, type ChartSnapshot, type ChartSource } from "./chart-client.ts";
import type { Section } from "@blast/core/modules/launchpad-contract/section.ts";
import { chartRequest, pageTruncated, tradedBuckets, type ChartCandlePage, type ChartControls } from "./chart-model.ts";
import { contextImproves, contextProbeInterval, contextRetainsHistory, finerContextInterval } from "./chart-context.ts";

export function snapshotTrades(snapshot: ChartSnapshot): number[] {
  return sectionTrades(snapshot.pools.map(([, read]) => read.section));
}

export function sectionTrades(sections: Iterable<Section<ChartCandlePage>>): number[] {
  return Array.from(sections).flatMap(section => section.state === "available" || section.state === "stale" ? tradedBuckets(section.data.candles) : []);
}

/** A full newest page is not an overview: establish older history before choosing detail. */
export function contextReadInterval(sections: readonly Section<ChartCandlePage>[], controls: ChartControls, now: number, width: number) {
  if (incompleteOverview(sections, controls, now)) return "1w";
  return contextProbeInterval(sectionTrades(sections), controls, now, width);
}

export function contextReadControls(sections: readonly Section<ChartCandlePage>[], controls: ChartControls, now: number, width: number): ChartControls | null {
  const interval = contextReadInterval(sections, controls, now, width);
  return interval === controls.interval ? null : { ...controls, interval };
}

function incompleteOverview(sections: readonly Section<ChartCandlePage>[], controls: ChartControls, now: number) {
  return controls.range === "all" && sections.some(section => section.state === "available" && pageTruncated(section.data, chartRequest(controls, now)));
}

/** At most three bounded reads, retaining the best complete move while optional reads settle. */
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
  let best = { snapshot, controls: next };
  const states = snapshot.pools.map(([, read]) => read.section.state);
  if (explicit || !states.includes("available") || states.includes("stale") || states.includes("unavailable")) return best;
  const tried = new Set([next.interval]);
  for (let round = 1; round < 3; round += 1) {
    const interval = nextContextInterval(snapshot, next, now, width, tried);
    if (tried.has(interval)) break;
    tried.add(interval);
    const choice = { ...next, interval };
    const candidate = await read(choice).catch(() => null);
    if (!current()) return null;
    if (!candidate) break;
    if (!retainsSnapshot(candidate, choice, snapshot, next)) break;
    if (improvesSnapshot(candidate, choice, best.snapshot, best.controls, now, width)) best = { snapshot: candidate, controls: choice };
    next = choice;
    snapshot = candidate;
  }
  return best;
}


function retainsSnapshot(candidate: ChartSnapshot, choice: ChartControls, snapshot: ChartSnapshot, controls: ChartControls): boolean {
  const previous = new Map(snapshot.pools);
  if (!candidate.pools.every(([pool, read]) => canWidenPool(read.section, previous.get(pool)?.section))) return false;
  const upcoming = new Map(candidate.pools);
  return snapshotTrades(candidate).length > 0 && snapshot.pools.every(([pool, read]) => {
    const kept = upcoming.get(pool);
    return kept && contextRetainsHistory(sectionTrades([kept.section]), choice, sectionTrades([read.section]), controls);
  });
}

function improvesSnapshot(candidate: ChartSnapshot, choice: ChartControls, best: ChartSnapshot, controls: ChartControls, now: number, width: number): boolean {
  if (incompleteOverview(candidate.pools.map(([, read]) => read.section), choice, now)) return false;
  return incompleteOverview(best.pools.map(([, read]) => read.section), controls, now)
    || contextImproves(snapshotTrades(candidate), choice, snapshotTrades(best), controls, now, width);
}


function nextContextInterval(snapshot: ChartSnapshot, controls: ChartControls, now: number, width: number, tried: ReadonlySet<ChartControls["interval"]>) {
  const sections = snapshot.pools.map(([, read]) => read.section);
  const interval = contextReadInterval(sections, controls, now, width);
  // A capped minute probe inside one weekly candle can still recover daily context.
  return tried.has(interval) && interval === "1w" && incompleteOverview(sections, controls, now)
    ? finerContextInterval({ ...controls, interval }) : interval;
}

/** One cache-lag retry on an existing fresh publication, never an extra polling loop. */
export class ContextRetry {
  private after: number | null = null;
  private spent = false;

  get pending(): boolean { return this.after !== null; }

  defer(pools: ChartSnapshot["pools"], shown: ReadonlyMap<string, Section<ChartCandlePage>>, now: number): boolean {
    if (this.spent || this.pending) return false;
    let behind = false;
    for (const [pool, read] of pools) {
      const previous = shown.get(pool);
      if (canWidenPool(read.section, previous)) continue;
      const next = read.section;
      if (!previous || (next.state !== "available" && next.state !== "empty")
        || (next.state === "empty" && previous.state !== "empty")
        || next.provenance.checkpoint === null || previous.provenance?.checkpoint == null
        || next.provenance.checkpoint >= previous.provenance.checkpoint) return false;
      behind = true;
    }
    if (behind) this.after = now + 15_000;
    return behind;
  }

  take(now: number, sections: readonly Section<ChartCandlePage>[]): boolean {
    if (this.after === null || now < this.after || !sections.some(section => section.state === "available")
      || sections.some(section => section.state !== "available" && section.state !== "empty")) return false;
    this.after = null;
    this.spent = true;
    return true;
  }

  blocks(checked: boolean, now: number, sections: readonly Section<ChartCandlePage>[]): boolean {
    return this.take(now, sections) ? false : checked || this.pending;
  }

  resized(): void { this.after = null; }

  cancel(): void { this.after = null; this.spent = true; }
}
