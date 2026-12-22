import { atLeastPow10, exactDecimal, fixedExact, shiftExact } from "@blast/core/lib/exact-amount.ts";

const UNITS = [[12, null], [9, "B"], [6, "M"], [3, "K"], [0, ""]] as const;

/**
 * The amount a one-tap Buy writes beside the pay coin's mark: `1.5`, `12.3`, `999`, `1.2K`, `3.4M`. At most
 * five characters, always rounded down, so any amount a trader types keeps the button on one line at one size.
 * Null below 1 and past every unit, where the button names only the coin; its label and tip always say the exact amount.
 */
export function buyAmountText(amount: string): string | null {
  const exact = exactDecimal(amount.replace(/^0+(?=\d)/, ""));
  const [power, suffix] = (exact && UNITS.find(([size]) => atLeastPow10(exact, size))) ?? [0, null];
  if (!exact || suffix === null) return null;
  const places = atLeastPow10(exact, power + 2) ? 0 : 1;
  return `${fixedExact(shiftExact(exact, power), places, "floor").replace(/\.0$/, "")}${suffix}`;
}
