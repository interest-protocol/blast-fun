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
