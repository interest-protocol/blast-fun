import { COLUMN_WORD } from "./launch-columns.ts";

/** One order: its saved word and its name on a control. */
export type OrderOption<V extends string = string> = Readonly<{ value: V; label: string }>;

/** The lists inside Trending, under the names a Launches column gives them. */
export const TRENDING_LISTS = [
  { value: "trending", label: "Trending" },
  { value: "gainers", label: COLUMN_WORD.movers },
  { value: "mostHeld", label: COLUMN_WORD.holders },
] as const satisfies readonly OrderOption[];
export type TrendingListKey = (typeof TRENDING_LISTS)[number]["value"];
/** A list ranked by one figure, so it has no Sort of its own. */
export type RankedListKey = Exclude<TrendingListKey, "trending">;

/** How the Trending list itself can be sorted; the first is the default. */
export const TRENDING_SORTS = [
  { value: "trending", label: "Trending" },
  { value: "marketCap", label: "Market cap" },
  { value: "newest", label: "Newest" },
] as const satisfies readonly OrderOption[];
export type TrendingSortKey = (typeof TRENDING_SORTS)[number]["value"];

/** An order's name on its control. */
export function orderLabel<V extends string>(options: readonly OrderOption<V>[], value: V): string {
  return options.find((option) => option.value === value)?.label ?? value;
}

/** The list a saved order belongs to: Movers and Most holders have one each, every other order is Trending's. */
export function trendingListOf(sort: string): TrendingListKey {
  return TRENDING_LISTS.find((list) => list.value === sort)?.value ?? "trending";
}

/** The Sort a saved order shows inside Trending. */
export function trendingSortOf(sort: string): TrendingSortKey {
  return TRENDING_SORTS.find((option) => option.value === sort)?.value ?? "trending";
}

/** The Filters button's spoken name over Trending. */
export function filterLabel({ sorted, rangeOn }: Readonly<{ sorted?: string; rangeOn: boolean }>): string {
  const parts = [sorted ? `sorted by ${sorted}` : "", rangeOn ? "range set" : ""].filter(Boolean);
  return parts.length ? `Filters: ${parts.join(", ")}` : "Filters";
}
