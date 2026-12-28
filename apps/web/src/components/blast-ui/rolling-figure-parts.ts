/** A figure's text as NumberFlow takes it: the last run of digits is the number, what stands around it is kept as written. */
export type FigureParts = Readonly<{
  prefix: string;
  value: number;
  suffix: string;
  format: Readonly<{ useGrouping: boolean; minimumIntegerDigits: number; minimumFractionDigits: number; maximumFractionDigits: number }>;
}>;

export const FIGURE_LOCALE = "en-US";

/** `$84.2K`, `$1,204`, `$0.0₅265` (its small zeros stay in the prefix), `.38`. */
const FIGURE = /^(.*?)(\d[\d,]*(?:\.\d+)?)(\D*)$/su;
const GROUPED = /^\d{1,3}(?:,\d{3})+$/;
/** A double gives back every decimal of up to this many digits exactly. */
const EXACT_DIGITS = 15;

/**
 * Splits a figure the page already formatted, so the site's own formatters keep deciding what it says. Null for a text
 * NumberFlow would not write back exactly (hidden dots, a dash, a number past a double's digits): that one stays text.
 */
export function figureParts(text: string): FigureParts | null {
  const match = FIGURE.exec(text);
  if (!match) return null;
  const [, prefix = "", digits = "", suffix = ""] = match;
  const [whole = "", fraction = ""] = digits.split(".");
  const useGrouping = whole.includes(",");
  const plain = whole.replaceAll(",", "");
  if ((useGrouping && !GROUPED.test(whole)) || plain.length + fraction.length > EXACT_DIGITS) return null;
  const format = { useGrouping, minimumIntegerDigits: plain.length, minimumFractionDigits: fraction.length, maximumFractionDigits: fraction.length };
  const value = Number(fraction ? `${plain}.${fraction}` : plain);
  return { prefix, value, suffix, format };
}
