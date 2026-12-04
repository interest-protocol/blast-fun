/*
 * Dollar amounts as Home writes them short, with K, M and B: the phone's filter chips and the
 * desktop's market cap boxes read and write the same text.
 */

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
