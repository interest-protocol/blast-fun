import { MARKET_CAP_RANGE, type MoneyRange } from "../money-range.ts";

/** One sort order: its value and its one-word name ("Gainers"). */
export type DesktopSortOption<V extends string> = Readonly<{ value: V; label: string }>;

/** Trending's orders on the board, the first is the default. */
export const TRENDING_SORTS = [
  { value: "trending", label: "Trending" },
  { value: "gainers", label: "Gainers" },
  { value: "volume", label: "Volume" },
  { value: "marketCap", label: "Market cap" },
  { value: "newest", label: "Newest" },
] as const satisfies readonly DesktopSortOption<string>[];

/** Every Home list but Trending: market cap and the day's volume. */
export const HOME_RANGES: readonly MoneyRange[] = [
  MARKET_CAP_RANGE,
  { id: "vol", label: "Volume 24h", low: 0, high: 500_000, placeholder: "e.g. 5K, 100K" },
];

/** Trending holds Sui coins too, so its ranges run to billions, and it adds liquidity; volume is over its timeframe. */
export function trendingRanges(timeframe: string): readonly MoneyRange[] {
  return [
    { id: "mc", label: "Market cap", low: 1_000, high: 10_000_000_000, placeholder: "e.g. 10K, 1B" },
    { id: "vol", label: `Volume ${timeframe}`, low: 0, high: 500_000_000, placeholder: "e.g. 5K, 10M" },
    { id: "liq", label: "Liquidity", low: 0, high: 100_000_000, placeholder: "e.g. 5K, 1M" },
  ];
}
