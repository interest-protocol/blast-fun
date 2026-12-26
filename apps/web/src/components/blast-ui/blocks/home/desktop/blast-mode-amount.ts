import { compareExact, exactDecimal } from "@blast/core/lib/exact-amount.ts";

import type { PayCoin } from "../../../coin-brand.ts";

/** What the bar's minus and plus go through, smallest first. */
const AMOUNTS: Readonly<Record<PayCoin, readonly string[]>> = {
  SUI: ["0.1", "0.5", "1", "2", "5", "10", "25", "50"],
  USDC: ["0.01", "0.05", "0.1", "0.5", "1", "2", "5", "10", "25", "50", "100"],
};

/** The next amount below or above this one, or null when there is none. An amount typed between two steps goes to the nearest one on that side. */
export function stepAmount(pay: PayCoin, amount: string, way: "less" | "more"): string | null {
  const now = exactDecimal(amount);
  if (!now) return null;
  const than = (step: string) => compareExact(exactDecimal(step)!, now);
  const steps = AMOUNTS[pay];
  return (way === "more" ? steps.find((step) => than(step) > 0) : steps.findLast((step) => than(step) < 0)) ?? null;
}
