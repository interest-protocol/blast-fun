import type { CoinLinks } from "@blast/core/modules/launchpad-contract/links.ts";

const DAY_MS = 86_400_000;

/** The first day a coin's map can show, and the last one that is over. Days are whole UTC days, counted from the epoch. */
export type DayRange = Readonly<{ first: number; last: number }>;

/** A map's past, as a screen hands it to the blocks. */
export type MapDays = DayRange & Readonly<{
  /** The day the reader chose; null is now. */
  day: number | null; choose: (day: number | null) => void;
  /** The chosen day's map, or the last past one read while it loads. Null when only the live map can show. */
  links: CoinLinks | null;
  pending: boolean; failed: boolean; retry: () => void;
}>;

export const dayNumber = (ms: number) => Math.floor(ms / DAY_MS);
/** The day as the API names it. */
export const dayKey = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);

const monthDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const fullDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

const fullTime = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" });

/** "Dec 12, 2026", and to the minute, as the transaction record has it. */
export const utcDay = (ms: number) => fullDate.format(ms);
export const utcMinute = (ms: number) => `${fullTime.format(ms)} UTC`;

/** "Dec 12", with its year once that is not `today`'s. */
export function dayLabel(day: number, today: number) {
  const date = new Date(day * DAY_MS);
  return (date.getUTCFullYear() === new Date(today * DAY_MS).getUTCFullYear() ? monthDay : fullDate).format(date);
}

/** The days to offer after one more live map. A late one, or one that names none, takes no day back. */
export function keptDays(before: DayRange | null, next: DayRange | null): DayRange | null {
  if (!before || !next) return next ?? before;
  if (next.first === before.first && next.last <= before.last) return before;
  return { first: next.first, last: Math.max(before.last, next.last) };
}

/** Whether a map is one of `day`'s, not a live one from an engine that knows no past. */
export function isDayMap({ balanceHistory, pastFromMs, timestampMs }: Pick<CoinLinks, "balanceHistory" | "pastFromMs" | "timestampMs">, day: number) {
  return balanceHistory === "full" && pastFromMs !== null && dayNumber(pastFromMs) <= day && dayNumber(timestampMs) <= day;
}

/** The past days a live map offers: from the coin's first to the last one over. Null for a coin with none, or launched today. */
export function pastDays({ pastFromMs, timestampMs }: Pick<CoinLinks, "pastFromMs" | "timestampMs">): DayRange | null {
  if (pastFromMs === null) return null;
  const range = { first: dayNumber(pastFromMs), last: dayNumber(timestampMs) - 1 };
  return range.first > range.last ? null : range;
}
