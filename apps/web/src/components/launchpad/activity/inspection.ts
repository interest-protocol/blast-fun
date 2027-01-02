import { compareExact, divideExact, exactAtoms, exactDecimal, multiplyExact, type Exact } from "@blast/core/web/exact-amount.ts";

export type Fill = Readonly<{
  id: string; timestampMs: number; address: string | null; callsign?: string | null;
  side: "buy" | "sell"; usd: string | null; atoms: string | null; decimals: number | null;
  /** The labels its wallet carries (Whale, Sniper). The dev is known by address. */
  labels?: readonly string[];
}>;

/** Whose trades: everyone's, the viewer's own, the people they follow, or the wallets that carry a label. */
export type Cohort = "all" | "mine" | "following" | "dev" | "smart" | "whale" | "sniper";

export type Filters = Readonly<{
  /** Part of a trader's name or wallet address. */
  find: string;
  cohort: Cohort; side: "both" | "buy" | "sell";
  /** A named time. `today` keeps its start in `since`, and one candle of the chart both its ends; exact times have no name. */
  period?: "hour" | "today" | "candle"; since?: number; until?: number;
  minUsd?: string; maxUsd?: string; minTokens?: string; maxTokens?: string; minCap?: string; maxCap?: string;
}>;
export const CLEAR: Filters = { find: "", cohort: "all", side: "both" };
export type Audience = Readonly<{
  mine: ReadonlySet<string>; following: ReadonlySet<string>;
  /** Smart Money's wallets. */
  smart: ReadonlySet<string>;
  dev: string | null;
}>;

/** Filters that say nothing are `CLEAR` itself, so "is anything filtered" is one comparison. */
export function normalized(filters: Filters): Filters {
  return (Object.keys(filters) as (keyof Filters)[]).every(key => filters[key] === CLEAR[key]) ? CLEAR : filters;
}

/** What was typed, as a name on Blast is written. */
export const typedName = (find: string) => find.trim().toLowerCase().replace(/^@/, "");
/** After an `@` it is one whole name: neither a part of a longer one nor of an address. */
export const wholeName = (find: string) => find.trim().startsWith("@");
/** Whether somebody's name is one that a search for it finds. */
export const goesBy = (callsign: string | null | undefined, find: string) =>
  callsign != null && (wholeName(find) ? callsign.toLowerCase() === typedName(find) : callsign.toLowerCase().includes(typedName(find)));

/** `nov`, `@nova`, `0x615d`, `fffb` and a pasted `0x615d…fffb` all find their trader. */
export function findsTrader(find: string, address: string | null, callsign?: string | null): boolean {
  const words = typedName(find);
  if (!words || goesBy(callsign, find)) return true;
  const wallet = address?.toLowerCase();
  if (!wallet || wholeName(find)) return false;
  const [start, end] = words.split(/…|\.\.\./);
  if (end !== undefined) return wallet.startsWith(start!) && wallet.endsWith(end);
  return wallet.startsWith(words) || wallet.endsWith(words);
}

function between(value: Exact | null, min?: string, max?: string) {
  if (!min && !max) return true;
  const low = exactDecimal(min), high = exactDecimal(max);
  return !!value && (!min || !!low && compareExact(value, low) >= 0) && (!max || !!high && compareExact(value, high) <= 0);
}

function inCohort(row: Fill, cohort: Cohort, audience: Audience) {
  switch (cohort) {
    case "all": return true;
    case "dev": return !!row.address && row.address === audience.dev;
    case "whale":
    case "sniper": return !!row.labels?.includes(cohort);
    default: {
      const who = row.address ?? row.callsign;
      return !!who && audience[cohort].has(who);
    }
  }
}

const HOUR_MS = 3_600_000;

/** "Last hour" moves with the clock, so a page left open never shows an older one. */
function matchesTime(at: number, { period, since: from, until }: Filters) {
  const since = period === "hour" ? Date.now() - HOUR_MS : from;
  return (since === undefined || at >= since) && (until === undefined || at <= until);
}

export function matchesFill(row: Fill, filters: Filters, audience: Audience, supply?: Exact | null) {
  if (!findsTrader(filters.find, row.address, row.callsign) || !inCohort(row, filters.cohort, audience)) return false;
  if (filters.side !== "both" && row.side !== filters.side) return false;
  if (!matchesTime(row.timestampMs, filters)) return false;
  const usd = exactDecimal(row.usd), quantity = exactAtoms(row.atoms, row.decimals);
  if (!between(usd, filters.minUsd, filters.maxUsd) || !between(quantity, filters.minTokens, filters.maxTokens)) return false;
  if (!filters.minCap && !filters.maxCap) return true;
  return between(usd && quantity && supply?.n ? divideExact(multiplyExact(usd, supply), quantity) : null, filters.minCap, filters.maxCap);
}
