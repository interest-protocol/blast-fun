import Decimal from "decimal.js";

/**
 * Exact decimal handling for USD strings as PostgreSQL renders `numeric`
 * (`-?digits[.digits]`, never an exponent). Values are compared and rounded
 * without binary floating-point arithmetic. Comparison and explicit
 * decimal-place formatting preserve all input digits without relying on
 * Decimal's global arithmetic precision.
 */

const DECIMAL = /^(-?)(\d+)(?:\.(\d+))?$/;

function decimal(value: string): Decimal {
  if (!DECIMAL.test(value)) throw new TypeError(`Not a decimal: ${JSON.stringify(value)}.`);
  return new Decimal(value);
}

/** -1, 0 or 1 as `a` is less than, equal to or greater than `b`. */
export function compareDecimal(a: string, b: string): -1 | 0 | 1 {
  const order = decimal(a).comparedTo(decimal(b));
  return order < 0 ? -1 : order > 0 ? 1 : 0;
}

/**
 * `value` times ten to the `places`, when that is a whole number a JavaScript number holds exactly;
 * null when a fraction is left or it is past `Number.MAX_SAFE_INTEGER`: ("4103.43", 9) is
 * 4103430000000, ("100.000001", 0) is null. Used to read a typed amount with a K/M/B suffix exactly.
 */
export function wholeNumberAt(value: string, places: number): number | null {
  if (!Number.isInteger(places) || places < 0) throw new TypeError(`Not a count of places: ${places}.`);
  const exact = decimal(value);
  // Read from the digits: arithmetic (`times`) would round to Decimal's 20 significant digits first.
  if (exact.decimalPlaces() > places) return null;
  const scaled = new Decimal(`${exact.toFixed()}e${places}`);
  return scaled.abs().greaterThan(Number.MAX_SAFE_INTEGER) ? null : scaled.toNumber();
}

/** `value` with exactly two places, rounded half away from zero (as PostgreSQL's `round(numeric, 2)`). */
export function toUsd(value: string): string {
  const text = decimal(value).toFixed(2, Decimal.ROUND_HALF_UP);
  return text === "-0.00" ? "0.00" : text;
}

/**
 * `value` to at most 12 places (rounded half away from zero), trailing zeros
 * dropped: a feed amount's USD unrounded, so a dust trade's price per token
 * never reads as $0.
 */
export function toUsdDecimal(value: string): string {
  const text = decimal(value).toDecimalPlaces(12, Decimal.ROUND_HALF_UP).toFixed();
  return text === "-0" ? "0" : text;
}
