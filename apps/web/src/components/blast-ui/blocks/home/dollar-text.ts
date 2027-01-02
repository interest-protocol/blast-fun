/*
 * Dollar amounts as Home writes them short, with K, M and B: the phone's filter chips and the
 * desktop's market cap boxes read and write the same text.
 */

import { wholeNumberAt } from "@blast/core/lib/exact-amount.ts";

export const SCALES = [["K", 1e3], ["M", 1e6], ["B", 1e9]] as const;

/** How many characters a desktop market cap box holds (the board's rule). */
export const CAP_BOX_CHARS = 8;

/**
 * A number with at most two decimals and K, M or B from a thousand: 5000 is "5K", 1234567 is
 * "1.23M". A value whose smaller suffix would round to 1000 takes the next one (999999 is "1M", not
 * "1000K"); one that only rounds up at the next suffix keeps its own (995001001 is "995M", not "1B").
 */
export function compactNumber(n: number): string {
  let text = String(n);
  for (const [suffix, scale] of SCALES) {
    const below = Number((n / (scale / 1e3)).toFixed(2));
    if (n >= scale || below >= 1e3) text = `${Number((n / scale).toFixed(2))}${suffix}`;
  }
  return text;
}

/**
 * A dollar box's text: a number with an optional K, M or B ("10K", "1.5M"). The filters and the cookie
 * read this one grammar, so every end that filters during the visit comes back on the next; its
 * length bound keeps typed text from outgrowing the cookie.
 */
const DOLLAR_TEXT = /^(\d{1,12}(?:\.\d{0,6})?|\.\d{1,6})([KMB])?$/i;
const DOLLAR_SCALE: Readonly<Record<string, number>> = { K: 1e3, M: 1e6, B: 1e9 };
const SCALE_DIGITS: Readonly<Record<string, number>> = { "": 0, K: 3, M: 6, B: 9 };

/** A dollar box's text in whole dollars ("5K" → 5000, "1.2M" → 1200000); null when it does not read. */
export function capNumber(text: string | undefined): number | null {
  const match = text ? DOLLAR_TEXT.exec(text.trim()) : null;
  if (!match) return null;
  return Math.round(Number(match[1]) * (match[2] ? DOLLAR_SCALE[match[2].toUpperCase()]! : 1));
}

/**
 * A dollar box's text in whole dollars, read as an exact decimal rather than a float, so "4103.430B"
 * is exactly 4103430000000 and "100.000001" is not 100. Null when it does not read, names part of a
 * dollar, or is past what a number holds exactly.
 */
function exactDollars(text: string): number | null {
  const match = DOLLAR_TEXT.exec(text);
  if (!match) return null;
  const number = match[1]!.replace(/^0+(?=\d)/, "").replace(/^\./, "0.").replace(/\.$/, "");
  return wholeNumberAt(number, SCALE_DIGITS[(match[2] ?? "").toUpperCase()]!);
}

/** The largest whole-billion text a market cap box holds. */
const BOX_MOST_BILLIONS = 10 ** (CAP_BOX_CHARS - 1) - 1;

/**
 * Whole dollars as a box shows them, always within the box's length: short when that reads back
 * exactly (5000 → "5K", 1200000 → "1.2M", 950 → "950"), else the shortest text that does (10004 →
 * "10004", 1000001000 → "1000001K"). A cap no text that fits says exactly shows short (1000001001 →
 * "1B"), past that in whole billions (12345670000000 → "12346B"), up to the most the box holds.
 */
export function capText(value: number): string {
  const short = compactNumber(value);
  const exact = [short, ...[["", 1] as const, ...SCALES].map(([suffix, scale]) => `${value / scale}${suffix}`)]
    .filter((text) => text.length <= CAP_BOX_CHARS && capNumber(text) === value)
    .sort((a, b) => a.length - b.length);
  if (exact[0] !== undefined) return exact[0];
  if (short.length <= CAP_BOX_CHARS) return short;
  return `${Math.min(Math.round(value / 1e9), BOX_MOST_BILLIONS)}B`;
}

/** A range field has room for all digits when the compact lane box would round them. */
export function exactRangeText(amount: number): string {
  const short = capText(amount);
  return capNumber(short) === amount ? short : String(amount);
}

export const dollars = (amount: number) => `$${exactRangeText(amount)}`;

/** A dollar range in words; null when neither end is set. */
export function rangeText(min: number | null, max: number | null): string | null {
  if (min !== null && max !== null) return `${dollars(min)}–${dollars(max)}`;
  if (min !== null) return `${dollars(min)}+`;
  return max === null ? null : `Up to ${dollars(max)}`;
}

/** Text on its way to a bound while it is typed ("1.", ".5", "2K"): K, M or B only after a digit. */
const BOX_TYPING = /^(?:\d*\.?\d{0,6}|(?:\d+\.?\d{0,6}|\.\d{1,6})[KMB])$/i;

/**
 * What a paste may hold, once trimmed: an amount with an optional "+" and "$", thousands grouped by
 * commas or spaces (plain, no-break, thin or ideographic, never a tab or newline, which split cells),
 * a decimal point, one K, M or B (a space may stand before it and after the "$") and a trailing comma
 * from a sentence. Anything else ("1e9", "-500",
 * "1,5", "100 bananas") is refused, since stripping what the box does not know would leave another
 * amount ("19", "500", "15", "100B"). A digit or dot anchors every optional part, so a long refused
 * paste fails in linear time.
 */
const PASTE_TEXT = /^\+?\$?[ \u00A0\u2009\u202F\u3000]?(?:(?:\d{1,3}(?:[, \u00A0\u2009\u202F\u3000]\d{3})+|\d+)(?:\.\d*)?|\.\d+)[ \u00A0\u2009\u202F\u3000]?[KMB]?,?$/i;

/** Full-width ASCII from an IME ("１０Ｋ") as plain ASCII; nothing else is rewritten. */
const halfWidth = (text: string): string => text.replace(/[\uFF01-\uFF5E]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0));

/** Keep a clear distinct from a malformed edit, and accept grouped dollar pastes. */
export function rangeInputText(raw: string): string | null {
  const text = halfWidth(raw).trim();
  if (text === "") return "";
  if (capNumber(text) !== null) return text;
  if (!PASTE_TEXT.test(text)) return null;
  const clean = text.replace(/[^0-9.kmbKMB]/g, "");
  return capNumber(clean) === null ? null : clean;
}

/**
 * A market cap box's text after a keystroke, or a paste or drop (`pasted`): digits, a dot and K/M/B,
 * with full-width characters read as plain ones. Null refuses it, so the box and its bound stay: text
 * that cannot become a bound ("1K4", "1..5"), a paste that is not an amount (`PASTE_TEXT`), typing
 * past `CAP_BOX_CHARS`, or a longer paste the box
 * cannot say exactly, which cutting or rounding would turn into another amount ("$1,000,000.49"). A
 * longer paste the box can say exactly ("$1,000,000.00") becomes that text ("1M").
 */
export function boxText(raw: string, pasted = false): string | null {
  const text = halfWidth(raw);
  if (pasted && !PASTE_TEXT.test(text.trim())) return null;
  const clean = text.replace(/[^0-9.kmbKMB]/g, "");
  if (clean.length <= CAP_BOX_CHARS) return BOX_TYPING.test(clean) ? clean : null;
  if (!pasted) return null;
  const value = exactDollars(clean);
  if (value === null) return null;
  const short = capText(value);
  return capNumber(short) === value ? short : null;
}

export function capRangeError(lower?: string, upper?: string) {
  const min = capNumber(lower);
  const max = capNumber(upper);
  return min !== null && max !== null && min > max ? `Max must be at least $${exactRangeText(min)}` : undefined;
}
