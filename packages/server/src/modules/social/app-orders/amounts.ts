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

/** 6-decimal atoms from dollars as a person types them, or null when it isn't an amount above zero. */
export function usdAtoms(text: string): bigint | null {
  const match = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return null;
  const atoms = BigInt(match[1]!) * 1_000_000n + BigInt((match[2] ?? "").padEnd(6, "0"));
  return atoms > 0n ? atoms : null;
}

/** What a person counts: shares after splits and dividends for a stock, the plain amount for everything else. */
export function shownAmount(atoms: bigint, decimals: number, multiplier: string | null): string {
  if (multiplier === null) return decimalText(atoms, decimals);
  const [whole, part = ""] = multiplier.split(".");
  return decimalText(atoms * BigInt(whole! + part), decimals + part.length);
}
