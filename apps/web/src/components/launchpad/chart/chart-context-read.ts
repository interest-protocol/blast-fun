import { canWidenPool, type ChartSnapshot } from "./chart-client.ts";
import type { Section } from "@blast/core/modules/launchpad-contract/section.ts";
import { chartPriceRemaining } from "./chart-live-model.ts";
import { tradedBuckets, type ChartCandlePage } from "./chart-model.ts";

/** A cache hit can still say available after its checkpoint proof has expired. */
export function currentChartSnapshot(snapshot: ChartSnapshot, now: number): boolean {
  return snapshot.pools.every(([, { section }]) =>
    (section.state === "available" || section.state === "empty") && chartPriceRemaining(section.provenance, now) > 0);
}

export function snapshotTrades(snapshot: ChartSnapshot): number[] {
  return sectionTrades(snapshot.pools.map(([, read]) => read.section));
}

export function sectionTrades(sections: Iterable<Section<ChartCandlePage>>): number[] {
  return Array.from(sections).flatMap(section => section.state === "available" || section.state === "stale" ? tradedBuckets(section.data.candles) : []);
}

/** Delayed history still fits the screen. Only a fresh read may trigger another request. */
export function openingHistory(sections: readonly Section<ChartCandlePage>[]) {
  if (sections.some(section => section.state === "unavailable")) return null;
  return { times: sectionTrades(sections), fresh: sections.every(section => section.state === "available" || section.state === "empty") };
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

  cancel(): void { this.after = null; this.spent = true; }
}
