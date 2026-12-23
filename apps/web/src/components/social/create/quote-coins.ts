import { CREATE_QUOTES, type CreateDraft, type CreateQuote } from "@blast/core/web/contracts/create.ts";
import { coinDisplay } from "#web/components/social/coins/coin-display.ts";
import { bluefinTierSupported } from "@blast/core/modules/social/create/bluefin-options.ts";
import { cetusTiersForQuote } from "@blast/core/modules/social/create/cetus-options.ts";
import { draftQuote, venueTiers } from "@blast/core/modules/social/create/model.ts";
import { normalizeTradeCoinQuery } from "@blast/core/modules/social/contracts/trades.ts";
import { coinNameMatches, coreCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";

import type { CreateState } from "./create-store";

/**
 * R3-42: the "Raise in" picker's words and coins (`QuotePicker.tsx` draws
 * them), apart from the component so Fast Refresh keeps its state.
 */

/** The gate's copy, verbatim (R3-86: oa41's `openQuotePicker`, its footer under the grouped list). */
export const QUOTE_PICKER_COPY = Object.freeze({
  title: "Raise in",
  unchanged: "Amounts kept unchanged. Review them before publishing.",
  rounded: "Target rounded for this coin. Review the amounts before publishing.",
  converted: "Amounts converted at today’s SUI price",
});

/**
 * R3-86: a pick moves the check at once and the sheet closes a beat later, so
 * the choice is seen to land (oa41's `openQuotePicker`: 240 ms, none under
 * reduced motion).
 */
export function quotePickCloseMs(reduced: boolean): number {
  return reduced ? 0 : 240;
}

/**
 * R3-86: the row ↑ / ↓ moves focus to, as in any radio group: the next or the
 * previous, wrapping. Null for any other key, or when focus is on no row.
 */
export function quoteRowStep(key: string, index: number, count: number): number | null {
  if ((key !== "ArrowDown" && key !== "ArrowUp") || index < 0 || count === 0) return null;
  return (index + (key === "ArrowDown" ? 1 : -1) + count) % count;
}

/** The "Raised in" row's help line for the draft's coin (the gate's `crRow('Raised in', …)`). */
export function quoteRowHelp(symbol: string): string {
  if (symbol === "TEST_SUI" || symbol === "TSUI") return "Fake coins for testing. Buyers pay in TSUI.";
  return symbol === "SUI" ? "Buyers paying in USDC are swapped to SUI for them." : `Buyers paying in SUI are swapped to ${symbol} for them.`;
}

/**
 * R3-90: how the sheet draws the coins it was given. Up to six it is the plain
 * grouped list the gate drew. Past that — the launchpad admits ten from
 * 2026-12-11, and more each month — it gains a search field and splits into
 * the catalog's own groups, so the list never becomes a long scroll the trader
 * has to read end to end.
 */
export const QUOTE_SEARCH_FROM = 7;

export function quoteListSearchable(count: number): boolean {
  return count >= QUOTE_SEARCH_FROM;
}

/** SUI leads, because most launches raise in it; a category not named here follows, alphabetically. */
const QUOTE_GROUP_ORDER: readonly string[] = ["Sui ecosystem", "Stablecoins", "Bitcoin", "Memes"];

/**
 * A quote's group: the curated catalog's category, in the picker's words.
 * A community coin and a V1 launch are both memes to a trader, and neither is
 * a Blast coin (Jose, 2026-12-11: LOFI, BLUB, MANIFEST and ONE "are not blast
 * coins. They are meme coins"), so the two categories read as one group.
 */
export function quoteGroup(quoteType: string): string {
  const category = coreCoin(quoteType)?.category;
  if (!category) return "Test coins";
  if (category === "Stablecoin") return "Stablecoins";
  return category === "Community" || category === "Legacy" ? "Memes" : category;
}

/** Ticker, name or coin type, folded as the swap picker folds a search. */
export function quoteSearchMatch(quote: CreateQuote, query: string): boolean {
  const search = normalizeTradeCoinQuery(query).toLowerCase();
  if (search === "") return true;
  const type = quote.quote_type.toLowerCase();
  return quoteDisplaySymbol(quote.symbol).toLowerCase().includes(search) ||
    coinNameMatches(quote.quote_type, quote.name, search) ||
    (search.startsWith("0x") && (type.includes(search) || type.replace(/0x0+([0-9a-f])/g, "0x$1").includes(search)));
}

/** The swap picker's wording for a search that found nothing (`noMatchText`). */
export function quoteNoMatch(query: string): string {
  return `No coins match “${query.trim()}”.`;
}

/**
 * A row's second line. In the short list it is the row's own note, exactly as
 * the gate drew it. In a grouped list — seven coins and up — nine of ten rows
 * would repeat the ticker beside them ("LOFI" over "Target and prices in
 * LOFI"), and the search matches on a name the row never showed: typing
 * "walrus" found a row that only read WAL. So a grouped row carries the name
 * where it says something the ticker does not, and nothing where it does not.
 */
export function quoteSubtitle(quote: CreateQuote, grouped: boolean): string | null {
  if (!grouped) return quote.note;
  const plain = (text: string) => text.toLowerCase().replaceAll(" ", "");
  return plain(quote.name) === plain(quoteDisplaySymbol(quote.symbol)) ? null : quote.name;
}

export type QuoteGroup = Readonly<{ label: string; quotes: readonly CreateQuote[] }>;

/**
 * The rows the sheet draws: one unlabelled group in the list's own order while
 * it is short, else the catalog's groups, each keeping that order inside it.
 * A search narrows the rows and leaves the groups where they are.
 */
export function quoteGroups(quotes: readonly CreateQuote[], query: string): readonly QuoteGroup[] {
  const matched = quotes.filter((quote) => quoteSearchMatch(quote, query));
  if (!quoteListSearchable(quotes.length)) return matched.length > 0 ? [{ label: "", quotes: matched }] : [];
  const groups = new Map<string, CreateQuote[]>();
  for (const quote of matched) {
    const label = quoteGroup(quote.quote_type);
    const rows = groups.get(label);
    if (rows) rows.push(quote);
    else groups.set(label, [quote]);
  }
  return [...groups.entries()]
    .map(([label, rows]) => ({ label, quotes: rows as readonly CreateQuote[] }))
    .sort((a, b) => groupRank(a.label) - groupRank(b.label) || a.label.localeCompare(b.label));
}

function groupRank(label: string): number {
  const index = QUOTE_GROUP_ORDER.indexOf(label);
  return index < 0 ? QUOTE_GROUP_ORDER.length : index;
}

/** The coins the sheet lists, in the gate's order: those offered now, and the draft's own. */
export function pickerQuotes(offered: readonly string[], draft: Pick<CreateDraft, "quote_type">): readonly CreateQuote[] {
  const current = draftQuote(draft).quote_type;
  return CREATE_QUOTES.filter((quote) => offered.includes(quote.quote_type) || quote.quote_type === current);
}

/** Coin selection comes first; either verified venue can support a pick. */
export function quoteUnavailableReason(state: Pick<CreateState, "quotes" | "draft" | "cetusTiers" | "bluefinOptions">, quoteType: string): string | null {
  if (!state.quotes.includes(quoteType)) return "Not available for new presales";
  if (venueAvailable(state, "cetus", quoteType) || venueAvailable(state, "bluefin", quoteType)) return null;
  // Three answers, and only one of them is "no". A read that has not come
  // back yet, on either venue, is worth waiting for — Bluefin takes any pair,
  // so an unread Bluefin is never a refusal, and that is exactly the state the
  // meme quotes meet. Only when both venues have answered and neither carries
  // the coin does waiting help with nothing, and the next move is another coin.
  return state.cetusTiers === null || state.bluefinOptions.status === "unavailable"
    ? "Checking DEX support. Try again shortly."
    : "No DEX supports this coin. Raise in another one.";
}

/** Only SUI/USDC switches have an indexed conversion rate; any other keeps the amounts, but for the decimals of a target the new coin does not take. */
export function quoteSwitchMessage(from: CreateQuote, to: CreateQuote, rounded = false): string {
  const converts = [from.symbol, to.symbol].every((symbol) => symbol === "SUI" || symbol === "USDC");
  if (converts) return QUOTE_PICKER_COPY.converted;
  return rounded ? QUOTE_PICKER_COPY.rounded : QUOTE_PICKER_COPY.unchanged;
}

/** Offer policy-approved coins supported by at least one verified DEX. */
export function availablePickerQuotes(state: Pick<CreateState, "quotes" | "draft" | "cetusTiers" | "bluefinOptions">): readonly CreateQuote[] {
  return pickerQuotes(state.quotes, state.draft).filter((quote) => quoteUnavailableReason(state, quote.quote_type) === null);
}

export function venueAvailable(state: Pick<CreateState, "quotes" | "draft" | "cetusTiers" | "bluefinOptions">, venue: CreateDraft["venue"], quoteType = state.draft.quote_type): boolean {
  if (!state.quotes.includes(quoteType)) return false;
  return venue === "cetus"
    ? cetusTiersForQuote(quoteType, state.cetusTiers).length > 0
    : venueTiers("bluefin").some(([spacing, fee]) => bluefinTierSupported(state.bluefinOptions, spacing, fee));
}

/**
 * A quote's ticker as a trader reads it, from the one rule the whole app
 * shares (`coinDisplay`, which renames the test coin): a second copy here is
 * how the picker and the coin page drift apart. A symbol this build does not
 * know is shown as it came.
 */
export function quoteDisplaySymbol(symbol: string): string {
  const quote = CREATE_QUOTES.find((row) => row.symbol === symbol);
  return quote ? coinDisplay(quote.quote_type, quote.symbol, quote.name).symbol : symbol;
}
