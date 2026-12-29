/** Exact amounts as text. Nothing here passes through a floating number. */

/** `atoms` as a plain number without trailing zeros. */
export function decimalText(atoms: bigint, decimals: number): string {
  const digits = atoms.toString().padStart(decimals + 1, "0");
  const whole = digits.slice(0, digits.length - decimals);
  const part = digits.slice(digits.length - decimals).replace(/0+$/, "");
  return part === "" ? whole : `${whole}.${part}`;
}

/** Dollars with two decimals, from 6-decimal atoms. Rounded down, so nobody is shown a cent they don't have. */
export function usdText(atoms: bigint): string {
  const cents = atoms / 10_000n;
  return `${cents / 100n}.${(cents % 100n).toString().padStart(2, "0")}`;
}
