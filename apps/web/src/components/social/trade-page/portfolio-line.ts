/* The line of the money over time: one saved value a day, never a made-up one. */
import type { PortfolioHistory } from "@blast/core/modules/social/contracts/portfolio.ts";

export const SPANS = ["1w", "1m", "all"] as const;
export type Span = (typeof SPANS)[number];
export const SPAN_NAMES: Readonly<Record<Span, string>> = { "1w": "1W", "1m": "1M", all: "All" };
const DAYS = { "1w": 7, "1m": 30 } as const;
const DAY_MS = 86_400_000;

/** A saved day may be missing. A span that would begin more than this before its first day is another span. */
const LATE_DAYS = 2;

type Points = PortfolioHistory["points"];

/** One value for each day, so that the line keeps time: over a day that was not saved it goes straight to the next one. */
function daily(points: Points): readonly number[] {
  return points.flatMap(({ day, value_usd }, at) => {
    const before = points[at - 1];
    if (!before) return [Number(value_usd)];
    const [from, to] = [Number(before.value_usd), Number(value_usd)];
    const days = Math.max(1, Math.round((Date.parse(day) - Date.parse(before.day)) / DAY_MS));
    return Array.from({ length: days }, (_, step) => from + (to - from) * (step + 1) / days);
  });
}

/** The values of a span, one a day, oldest first; null while fewer days are saved than it says. */
export function spanValues(points: Points, span: Span): readonly number[] | null {
  const last = points.at(-1);
  if (!last || points.length < 2) return null;
  if (span === "all") return daily(points);
  const start = Date.parse(last.day) - DAYS[span] * DAY_MS;
  const from = points.findLastIndex(({ day }) => Date.parse(day) <= start);
  return from < 0 || start - Date.parse(points[from]!.day) > LATE_DAYS * DAY_MS ? null : daily(points.slice(from));
}
