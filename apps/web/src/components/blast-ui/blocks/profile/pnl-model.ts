import { atLeastPow10, exactDecimal, fixedExact, groupDigits, groupedExact, numShortExact } from "@blast/core/web/exact-amount.ts";
import { HIDDEN_AMOUNT, NO_VALUE } from "@blast/core/web/format.ts";
import type { PnlFigures, SocialPnl } from "@blast/core/web/contracts/pnl.ts";

export function canCreatePnlCard(figures: PnlFigures): boolean {
  return [figures.realized_usd, figures.unrealized_usd, figures.total_usd].every((value) => value !== null && pnlFigure(value).text !== NO_VALUE);
}

/** Keep signed cents exact, including amounts beyond Number's safe range. */
export function pnlFigure(value: string | null, hidden = false, compact = false): Readonly<{ text: string; tone: "up" | "down" | null }> {
  if (hidden) return { text: HIDDEN_AMOUNT, tone: null };
  if (value === null) return { text: NO_VALUE, tone: null };
  const amount = exactDecimal(value.replace(/^-/, ""));
  if (!amount) return { text: NO_VALUE, tone: null };
  const negative = value.startsWith("-");
  const sign = amount.n === 0n ? "" : negative ? "−" : "+";
  const dollars = compact
    ? atLeastPow10(amount, 0) ? numShortExact(amount) : groupedExact(amount, 2)
    : groupDigits(fixedExact(amount, 2));
  return { text: `${sign}$${dollars}`, tone: amount.n === 0n ? null : negative ? "down" : "up" };
}

/** Signed cents strings ("-0.03") added exactly. */
function addCents(values: readonly string[]): string {
  const cents = values.reduce((total, value) => total + BigInt(value.replace(".", "")), 0n);
  const negative = cents < 0n;
  const digits = (negative ? -cents : cents).toString().padStart(3, "0");
  return (negative ? "-" : "") + digits.slice(0, -2) + "." + digits.slice(-2);
}

/**
 * The lifetime record without the coins it cannot value. The server leaves the whole total unknown when one coin's
 * figures are (an unpriced sale, a transfer in); the other coins' figures are still exact, so they are added here and
 * the left-out coins are named beside the figure. Null when the read is incomplete or nothing is left out.
 */
export function pricedTotals(value: SocialPnl): Readonly<{ totals: PnlFigures; excluded: readonly string[] }> | null {
  if (value.totals.total_usd !== null || !value.history_complete || value.wallet_sync.status !== "ready") return null;
  const known = value.assets.filter(asset => asset.total_usd !== null && asset.realized_usd !== null && asset.unrealized_usd !== null);
  const excluded = [...new Set(value.assets.filter(asset => !known.includes(asset)).map(asset => asset.symbol))];
  if (known.length === 0 || excluded.length === 0) return null;
  return {
    totals: {
      realized_usd: addCents(known.map(asset => asset.realized_usd!)),
      unrealized_usd: addCents(known.map(asset => asset.unrealized_usd!)),
      total_usd: addCents(known.map(asset => asset.total_usd!)),
    },
    excluded,
  };
}

/** The coins a lifetime read could not value, by symbol: what keeps a period from adding up. */
export function unvaluedCoins(value: SocialPnl | null): readonly string[] {
  return value ? [...new Set(value.assets.filter(asset => asset.total_usd === null).map(asset => asset.symbol))] : [];
}
