import { decimalText, usdText } from "../amounts.ts";

/** Between a venue's whole numbers and the text that the app shows. Prices, sizes and dollars here count 10^18ths. */

const WAD_DIGITS = 18;
const MILLIONTH = 10n ** 12n;
const DIGITS = 6;
const WAD = 10n ** 18n;

const abs = (value: bigint) => (value < 0n ? -value : value);

/** A price with at least four decimals and six digits that count, rounded to the nearest. */
export function priceText(wad: bigint): string {
  const decimals = Math.min(WAD_DIGITS, Math.max(4, DIGITS - (wad.toString().length - WAD_DIGITS)));
  const step = 10n ** BigInt(WAD_DIGITS - decimals);
  return decimalText((wad + step / 2n) / step, decimals);
}
/** A price from the text that a person typed, or null when it isn't above zero. */
export function priceFrom(text: string): bigint | null {
  const match = /^(\d{1,9})(?:\.(\d{1,9}))?$/.exec(text);
  const price = match ? BigInt(match[1]! + (match[2] ?? "").padEnd(WAD_DIGITS, "0")) : 0n;
  return price > 0n ? price : null;
}
export const sizeText = (wad: bigint) => decimalText(abs(wad), WAD_DIGITS);
/** Rounded down, so nobody is shown a cent too much. */
export const dollarsText = (wad: bigint) => usdText((wad > 0n ? wad : 0n) / MILLIONTH);
/** A cost, rounded up. */
export const costText = (wad: bigint) => usdText(((wad > 0n ? wad : 0n) + MILLIONTH * 10_000n - 1n) / MILLIONTH / 10_000n * 10_000n);
/** A profit rounded down, or a loss rounded up. */
export function signedText(wad: bigint): string {
  if (wad >= 0n) return dollarsText(wad);
  const text = costText(-wad);
  return text === "0.00" ? text : `-${text}`;
}
/** How far a price is from another one, as a share of the first. */
export const distanceBps = (from: bigint, to: bigint) => Number((abs(from - to) * 10_000n) / from);
export const wadOf = (value: number) => BigInt(Math.round(value * 1e9)) * (WAD / 10n ** 9n);
