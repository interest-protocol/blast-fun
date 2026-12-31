import { compareExact, exactDecimal } from "@blast/core/web/exact-amount.ts";
import { CLEAR, type Cohort, type Filters } from "./inspection.ts";

export const SIDES = { both: "All", buy: "Buys", sell: "Sells" } as const;
export const PERIODS = { any: "Any time", hour: "Last hour", today: "Today" } as const;
export type Period = keyof typeof PERIODS;

/** Each choice of whose trades, with what it means. "All" is none of them. */
export const COHORTS: Readonly<Record<Exclude<Cohort, "all">, Readonly<{ label: string; explain: string }>>> = {
  mine: { label: "Mine", explain: "Trades by your wallets" },
  following: { label: "Following", explain: "Trades by people you follow" },
  dev: { label: "Dev", explain: "Trades by the coin’s developer" },
  smart: { label: "Smart Money", explain: "Trades by wallets with the best results on Blast" },
  whale: { label: "Whales", explain: "Trades by wallets tagged Whale" },
  sniper: { label: "Snipers", explain: "Trades by wallets tagged Sniper" },
};

export const RANGES = [["Usd", "Dollars", "$"], ["Tokens", "Coins", ""], ["Cap", "Market cap", "$"]] as const;

/** `$100–$5000`, `≥ $100`, `≤ $5000`. */
function rangeWords(sign: string, min?: string, max?: string) {
  if (min && max) return sign + min + "–" + sign + max;
  return min ? "≥ " + sign + min : "≤ " + sign + max;
}

/** A trade's moment to the second, on the reader's clock. */
export const momentText = (at: number) => new Date(at).toLocaleString();

export function localTime(ms?: number) {
  if (ms === undefined) return "";
  return new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

const DAY_MS = 86_400_000;
const at = (ms: number, parts: Intl.DateTimeFormatOptions) => new Date(ms).toLocaleString("en-GB", parts);

/** `Candle 14:05`, with seconds for a shorter one, its day unless that is today, and only its day when it lasts one. */
export function candleWords(since: number, until: number, now = Date.now()): string {
  const lasts = until - since, day = at(since, { day: "numeric", month: "short" });
  if (lasts >= DAY_MS - 1) return "Candle " + day;
  const time = at(since, { hour: "2-digit", minute: "2-digit", ...(lasts < 59_999 && { second: "2-digit" }) });
  return "Candle " + (day === at(now, { day: "numeric", month: "short" }) ? "" : day + ", ") + time;
}

export type ActiveFilter = Readonly<{ key: string; words: string; clear: Partial<Filters> }>;

/** The filters with no button of their own on screen, each in its own words and with what takes it off. */
export function activeFilters(filters: Filters): ActiveFilter[] {
  const active: ActiveFilter[] = [];
  if (filters.period) active.push({ key: "period", words: filters.period === "candle" ? candleWords(filters.since!, filters.until!) : PERIODS[filters.period], clear: periodFilter("any") });
  for (const [key, name, sign] of RANGES) {
    const min = filters[`min${key}`], max = filters[`max${key}`];
    if (min || max) active.push({ key, words: name + " " + rangeWords(sign, min, max), clear: { [`min${key}`]: undefined, [`max${key}`]: undefined } });
  }
  if (!filters.period && filters.since !== undefined) active.push({ key: "since", words: "From " + localTime(filters.since).replace("T", " "), clear: { since: undefined } });
  if (!filters.period && filters.until !== undefined) active.push({ key: "until", words: "Until " + localTime(filters.until).replace("T", " "), clear: { until: undefined } });
  return active;
}

/** The start of the viewer's own day. */
export function periodFilter(period: Period, now = new Date()): Partial<Filters> {
  if (period === "any") return { period: undefined, since: undefined, until: undefined };
  if (period === "hour") return { period, since: undefined, until: undefined };
  return { period, since: new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime(), until: undefined };
}

type Field = (name: string) => string;

/** The typed amounts and times as filters, or what is wrong with them. */
export function parseExact(field: Field, filters: Filters): Filters | string {
  const bounds: Record<string, string | undefined> = {};
  for (const [key, name] of RANGES) {
    const min = field("min" + key), max = field("max" + key);
    const low = exactDecimal(min), high = exactDecimal(max);
    if ((min && !low) || (max && !high)) return "Enter a number for " + name.toLowerCase() + ".";
    if (low && high && compareExact(low, high) > 0) return "The smallest " + name.toLowerCase() + " is above the largest.";
    bounds["min" + key] = min || undefined;
    bounds["max" + key] = max || undefined;
  }
  const since = field("since") ? Date.parse(field("since")) : undefined;
  const until = field("until") ? Date.parse(field("until")) + 59_999 : undefined;
  if (since !== undefined && until !== undefined && since > until) return "Choose an end after the start.";
  const times = since === undefined && until === undefined ? {} : { period: undefined, since, until };
  return { ...CLEAR, ...filters, ...(filters.period ? {} : { since, until }), ...times, ...bounds };
}
