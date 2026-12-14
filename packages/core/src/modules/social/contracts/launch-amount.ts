import { createQuoteOf } from "./create.ts";

/** Keep existing limits. Two-decimal BLUB needs trillions of units for an ordinary raise.
 * At 10T its atom count is 10^15, below both Number.MAX_SAFE_INTEGER and u64. */
export function launchMaxAmount(quoteType: string): number {
  return createQuoteOf(quoteType)?.decimals === 2 ? 10_000_000_000_000 : 1_000_000_000;
}

export function validLaunchAmount(amount: number, quoteType: string): boolean {
  const precision = Math.min(4, createQuoteOf(quoteType)?.decimals ?? 4);
  return amount >= 0 && amount <= launchMaxAmount(quoteType) && Number(amount.toFixed(precision)) === amount;
}
