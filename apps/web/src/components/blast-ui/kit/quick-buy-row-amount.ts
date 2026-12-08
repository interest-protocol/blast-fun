/**
 * The phone row pill's amount, short enough to keep clear of the row's figures: at most four characters,
 * cut down and never up ("35.025" → "35", "105.075" → "105", "1.234567" → "1.23", "1930" → "1.9K").
 * The exact amount stays in the button's name and in the trade.
 */
export function rowAmount(amount: string): string {
  const match = /^(\d+)(?:\.(\d*))?$/.exec(amount);
  if (!match) return amount;
  const whole = BigInt(match[1]!);
  const frac = match[2] ?? "";
  const trim = (text: string) => text.replace(/\.?0+$/, "") || "0";
  for (const [suffix, scale] of [["B", 1_000_000_000n], ["M", 1_000_000n], ["K", 1_000n]] as const) {
    if (whole < scale) continue;
    const lead = whole / scale;
    return lead < 10n ? `${trim(`${lead}.${(whole % scale) * 10n / scale}`)}${suffix}` : `${lead}${suffix}`;
  }
  if (whole >= 100n) return `${whole}`;
  if (whole >= 10n) return trim(`${whole}.${frac.slice(0, 1) || "0"}`);
  const cut = trim(`${whole}.${(frac + "00").slice(0, 2)}`);
  return cut === "0" ? "<0.01" : cut;
}
