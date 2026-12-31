export type MoneyRange = Readonly<{
  id: string;
  label: string;
  low: number;
  high: number;
  placeholder: string;
}>;

export const MARKET_CAP_RANGE = { id: "mc", label: "Market cap", low: 1_000, high: 50_000_000, placeholder: "e.g. 10K, 1M" } satisfies MoneyRange;

/** A rounded slider step must stay on its side of the opposite exact dollar bound. */
export function boundedStep(end: "min" | "max", amount: number, opposite: number): number {
  return end === "min" ? Math.min(amount, opposite) : Math.max(amount, opposite);
}

/** Trending holds Sui coins too, so its ranges run to billions; volume is over its timeframe. */
export function trendingRanges(timeframe: string): readonly MoneyRange[] {
  return [
    { id: "mc", label: "Market cap", low: 1_000, high: 10_000_000_000, placeholder: "e.g. 10K, 1B" },
    { id: "vol", label: `Volume ${timeframe}`, low: 0, high: 500_000_000, placeholder: "e.g. 5K, 10M" },
    { id: "liq", label: "Liquidity", low: 0, high: 100_000_000, placeholder: "e.g. 1K, 1M" },
  ];
}
