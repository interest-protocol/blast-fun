import { assertPrice, type Price } from "#workers/modules/reward-plan/prices.ts";
import { DAY_MS } from "#workers/modules/reward-plan/budget.ts";

export { DAY_MS };
export const MAX_POSITIVE_LEAVES = 65_536n;

/** Convert the USD holding minimum to the smallest eligible daily weight. */
export function minimumWeight(tokenUsd: Price, minimumUsd: number): bigint {
  assertPrice(tokenUsd);
  const floor = BigInt(minimumUsd) * DAY_MS * tokenUsd.denominator;
  return (floor + tokenUsd.numerator - 1n) / tokenUsd.numerator;
}

/**
 * The contracts' cap on a round's gas reserve: at most 10% of its holder Quote, the allocated
 * `quote_amount` (`EGasReserveTooLarge`).
 */
export function gasReserveFits(reserve: bigint, holderQuote: bigint): boolean {
  if (reserve < 0n || holderQuote < 0n) throw new Error("Invalid gas reserve.");
  return reserve * 10_000n <= holderQuote * 1_000n;
}
