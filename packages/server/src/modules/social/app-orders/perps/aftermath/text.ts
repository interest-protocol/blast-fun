import { BILLIONTH, ceilTo, larger, MILLIONTH } from "@blast/core/modules/perps/aftermath/numbers.ts";

import { decimalText, usdText } from "../../amounts.ts";

/** Aftermath's prices and dollars as text. */

const CENT = 10_000n;
export const billionthsText = (value: bigint) => decimalText(value, 9);
/** Prices and sizes from 10^18ths. */
export const priceText = (wad: bigint) => billionthsText(wad / BILLIONTH);
/** Dollars from 10^18ths, rounded down. */
export const dollarsText = (wad: bigint) => usdText(larger(0n, wad) / MILLIONTH);
/** Atoms of a cost in 10^18ths. */
export const atomsUp = (wad: bigint) => ceilTo(wad, MILLIONTH) / MILLIONTH;

/** Against the person, to the cent: a cost is rounded up, and money back down. */
export function costText(atoms: bigint): string {
  if (atoms > 0n) return usdText(((atoms + CENT - 1n) / CENT) * CENT);
  const text = usdText(-atoms);
  return text === "0.00" ? text : `-${text}`;
}
