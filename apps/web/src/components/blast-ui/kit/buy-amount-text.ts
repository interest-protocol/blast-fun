import { atLeastPow10, exactDecimal, fixedExact, shiftExact } from "@blast/core/lib/exact-amount.ts";

const UNITS = [[12, null], [9, "B"], [6, "M"], [3, "K"], [0, ""]] as const;

/**
 * The amount a one-tap Buy writes beside the pay coin's mark: `1.09`, `12.39`, `105.6`, `1.23K`, `3.4M`. At most
 * five characters, so any amount a trader types keeps the button on one line at one size. What does not fit is cut
 * off, always less than 1% of it.
 * Null below 1 and past every unit, where the button names only the coin; its label and tip always say the exact amount.
 */
export function buyAmountText(amount: string): string | null {
  const exact = exactDecimal(amount.replace(/^0+(?=\d)/, ""));
  const [power, suffix] = (exact && UNITS.find(([size]) => atLeastPow10(exact, size))) ?? [0, null];
  if (!exact || suffix === null) return null;
  const text = fixedExact(shiftExact(exact, power), 3, "floor").slice(0, 5 - suffix.length);
  return `${text.replace(/\.0*$|(\.\d*?)0+$/, "$1")}${suffix}`;
}
