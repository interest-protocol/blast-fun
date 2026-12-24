import { atLeastPow10, exactDecimal, fixedExact, groupDigits, groupedExact, numShortExact } from "@blast/core/web/exact-amount.ts";
import { HIDDEN_AMOUNT, NO_VALUE } from "@blast/core/web/format.ts";
import type { PnlFigures, SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import { wholeCents } from "#web/lib/market-format.ts";

/** The periods a trader's PnL is read over, on a profile and on a wallet page alike. */
export const PNL_PERIODS = [{ value: "1w", label: "1W" }, { value: "1m", label: "1M" }, { value: "all", label: "All" }] as const;
export type PnlPeriod = (typeof PNL_PERIODS)[number]["value"];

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
    ? atLeastPow10(amount, 0) ? numShortExact(amount) : wholeCents(groupedExact(amount, 2))
    : groupDigits(fixedExact(amount, 2));
  return { text: `${sign}$${dollars}`, tone: amount.n === 0n ? null : negative ? "down" : "up" };
}

/** A result in a list row: cents while it is small, short from $10K ("+$84.2K"). */
export function rowFigure(value: string | null, hidden = false) {
  return pnlFigure(value, hidden, value !== null && Math.abs(Number(value)) >= 10_000);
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
 * the left-out coins are named beside the figure. Owner rule: never blank, so an incomplete history still sums the
 * coins it has. `excluded` holds one ticker per left-out coin, so two coins with one ticker count as two.
 * Null while the wallet syncs or when no coin has a figure.
 */
export function pricedTotals(value: Pick<SocialPnl, "assets" | "totals" | "wallet_sync">): Readonly<{ totals: PnlFigures; excluded: readonly string[] }> | null {
  if (value.totals.total_usd !== null || value.wallet_sync.status !== "ready") return null;
  const known = value.assets.filter(asset => asset.total_usd !== null && asset.realized_usd !== null && asset.unrealized_usd !== null);
  const counted = new Set(known);
  const excluded = value.assets.filter(asset => !counted.has(asset)).map(asset => asset.symbol);
  if (known.length === 0) return null;
  return {
    totals: {
      realized_usd: addCents(known.map(asset => asset.realized_usd!)),
      unrealized_usd: addCents(known.map(asset => asset.unrealized_usd!)),
      total_usd: addCents(known.map(asset => asset.total_usd!)),
    },
    excluded,
  };
}

/** Up to two coins by name, then how many more: "BCAT, NPCS and 4 more". */
export function coinList(symbols: readonly string[]): string {
  return symbols.length <= 2 ? symbols.join(" and ") : symbols.slice(0, 2).join(", ") + " and " + (symbols.length - 2) + " more";
}

/** Each ticker once, for a list that names the left-out coins. */
export function coinNames(excluded: readonly string[]): readonly string[] {
  return [...new Set(excluded)];
}

/** What an approximate total leaves out, in the profile badge's words: "Skips BCAT, NPCS and 4 more", or "Approximate". */
export function skipNote(excluded: readonly string[]): string {
  return excluded.length ? "Skips " + coinList(coinNames(excluded)) : "Approximate";
}

/** The same, counted: "Skips 2 coins". */
export function skipCount({ length }: readonly string[]): string {
  return "Skips " + length + (length === 1 ? " coin" : " coins");
}

/** Beyond this the card's note line would run into its chart tag, so it counts the coins instead of naming them. */
const CARD_NOTE_CHARS = 30;

/** The badge's words on the shareable card, counted rather than named when two long tickers would not fit its line. */
export function cardSkipNote(excluded: readonly string[]): string {
  const note = skipNote(excluded);
  return note.length <= CARD_NOTE_CHARS ? note : skipCount(excluded);
}
