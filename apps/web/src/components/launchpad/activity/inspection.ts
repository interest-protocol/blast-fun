import { compareExact, divideExact, exactAtoms, exactDecimal, multiplyExact, type Exact } from "@blast/core/web/exact-amount.ts";

export type Fill = Readonly<{
  id: string; gross?: boolean; timestampMs: number; address: string | null; callsign?: string;
  side: "buy" | "sell"; usd: string | null; atoms: string | null; decimals: number | null;
}>;
export type Filters = Readonly<{
  address: string; cohort: "all" | "mine" | "following" | "dev"; side: "both" | "buy" | "sell";
  since?: number; until?: number;
  minUsd?: string; maxUsd?: string; minTokens?: string; maxTokens?: string; minCap?: string; maxCap?: string;
}>;
export const CLEAR: Filters = { address: "", cohort: "all", side: "both" };
export type Audience = Readonly<{ mine: ReadonlySet<string>; following: ReadonlySet<string>; dev: string | null }>;

function between(value: Exact | null, min?: string, max?: string) {
  if (!min && !max) return true;
  const low = exactDecimal(min), high = exactDecimal(max);
  return !!value && (!min || !!low && compareExact(value, low) >= 0) && (!max || !!high && compareExact(value, high) <= 0);
}

function matchesTrader(row: Fill, filters: Filters, audience: Audience) {
  const who = row.address ?? row.callsign;
  if (filters.address && row.address !== filters.address) return false;
  if (filters.cohort === "dev" && (!row.address || row.address !== audience.dev)) return false;
  if (filters.cohort === "mine" || filters.cohort === "following") {
    if (!who || !audience[filters.cohort].has(who)) return false;
  }
  return true;
}

export function matchesFill(row: Fill, filters: Filters, audience: Audience, supply?: Exact | null) {
  if (!matchesTrader(row, filters, audience)) return false;
  if (filters.side !== "both" && row.side !== filters.side) return false;
  if (filters.since !== undefined && row.timestampMs < filters.since) return false;
  if (filters.until !== undefined && row.timestampMs > filters.until) return false;
  const usd = exactDecimal(row.usd), quantity = exactAtoms(row.atoms, row.decimals);
  if (!between(usd, filters.minUsd, filters.maxUsd) || !between(quantity, filters.minTokens, filters.maxTokens)) return false;
  if (!filters.minCap && !filters.maxCap) return true;
  return between(usd && quantity && supply?.n ? divideExact(multiplyExact(usd, supply), quantity) : null, filters.minCap, filters.maxCap);
}
