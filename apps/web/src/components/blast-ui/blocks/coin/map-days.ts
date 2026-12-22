import type { CoinLinks } from "@blast/core/modules/launchpad-contract/links.ts";

const DAY_MS = 86_400_000;

/** A map's past, as a screen hands it to the blocks. Days are whole UTC days, counted from the epoch. */
export type MapDays = Readonly<{
  /** The first day this coin's map can show, and the last one that is over. */
  first: number; last: number;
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

/** "Dec 12", with its year once that is not `today`'s. */
export function dayLabel(day: number, today: number) {
  const date = new Date(day * DAY_MS);
  return (date.getUTCFullYear() === new Date(today * DAY_MS).getUTCFullYear() ? monthDay : fullDate).format(date);
}

/** The past days a live map offers: from the coin's first to the last one over. Null for a coin with none, or launched today. */
export function pastDays({ pastFromMs, timestampMs }: Pick<CoinLinks, "pastFromMs" | "timestampMs">) {
  if (pastFromMs === null) return null;
  const range = { first: dayNumber(pastFromMs), last: dayNumber(timestampMs) - 1 };
  return range.first > range.last ? null : range;
}
