import { coinDisplay } from "#web/components/social/coins/coin-display.ts";
import { CREATE_QUOTES, createQuoteOf, type CreateQuote } from "@blast/core/web/contracts/create.ts";
import { shortAddress } from "@blast/core/lib/format.ts";
import { coreCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { LAUNCH_AMOUNT_DECIMALS, launchCreatorFeeRecipient, type LaunchDraft } from "@blast/core/modules/social/launch/model.ts";
import { fieldNumber, NO_VALUE } from "@blast/core/web/format.ts";

export function creatorRecipientLabel(draft: LaunchDraft): string | null {
  const recipient = launchCreatorFeeRecipient(draft);
  if (recipient.kind === "address") return shortAddress(recipient.address);
  if (recipient.kind === "x") return `@${recipient.handle}`;
  return null;
}

/** A whole-coin figure, short: `10.2K`, `1.25M`, `840`, and to 4 places under 1 (`0.0228` hashiBTC). */
export function compact(value: number): string {
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: compactPlaces(value) }).format(value);
}

function compactPlaces(value: number): number {
  if (value >= 1_000) return 1;
  return value >= 1 ? 2 : 4;
}

/**
 * A typed amount in its quote: `4,800`, `0.0187`; `—` while empty. Every
 * place the draft stores (the field keeps no more), so the review never shows
 * a rounder amount than the launch submits.
 */
export function launchAmount(value: number): string {
  return value > 0 ? fieldNumber(value, LAUNCH_AMOUNT_DECIMALS) : NO_VALUE;
}

/**
 * The coins this launchpad admits, as the "Raise in" sheet's rows: the create
 * registry's own order first, then any coin the chain admits that this build
 * knows only from the catalog — admission happens on chain, a bundle ships
 * after it, and in between a creator would otherwise be offered nothing for a
 * coin we can name, price and already draw a mark for. A tag in neither place
 * is left out rather than offered with guessed decimals, which would send the
 * wrong amount to the contract.
 */
export function launchQuoteRows(quotes: readonly string[]): readonly CreateQuote[] {
  const admitted = new Set(quotes);
  const registry = CREATE_QUOTES.filter((quote) => admitted.has(quote.quote_type));
  const known = new Set(registry.map((quote) => quote.quote_type));
  const fromCatalog: CreateQuote[] = [];
  for (const quoteType of quotes) {
    if (known.has(quoteType)) continue;
    const coin = coreCoin(quoteType);
    if (coin) fromCatalog.push({ quote_type: quoteType, symbol: coin.symbol, decimals: coin.decimals, name: coin.name, note: `Target and prices in ${coin.symbol}` });
  }
  return [...registry, ...fromCatalog];
}

/**
 * The quote coin's symbol as amounts read (`SUI`, `USDC`). A coin the chain
 * admits before this build ships still has a name: the catalog's row, and
 * failing that the coin type's own struct name, shortened. Never an empty
 * label — a nameless row in a picker is a coin a creator cannot identify.
 */
export function quoteLabel(quoteType: string): string {
  const quote = createQuoteOf(quoteType);
  const known = quote ?? coreCoin(quoteType);
  const symbol = coinDisplay(quoteType, known?.symbol ?? "", known?.name ?? "").symbol;
  return symbol || structName(quoteType);
}

/** `0x…::lofi::LOFI` → `LOFI`, and an unreadable tag → its shortened address. */
function structName(coinType: string): string {
  const name = coinType.split("::").pop()?.trim();
  return name && /^[A-Za-z][\w]*$/.test(name) ? name : shortAddress(coinType);
}

/**
 * A share the curve projects (sold, unsold), in whole percent: `39%`. Shares
 * the creator or the contracts set keep `pct`, which reads them as set.
 */
export function share(bps: number): string {
  return `${Math.round(bps / 100)}%`;
}

/** The pool opens within half a percent of the curve's last price: one figure says both (TS-2). */
export function poolOpensAtGraduation(pool: number, terminal: number): boolean {
  return Math.abs(Math.round((pool / terminal - 1) * 10_000)) < 50;
}

/** Difference between the selected pool ratio and the projected terminal curve price, in whole percent. */
export function poolPriceDifference(pool: number, terminal: number): string {
  const gap = Math.round((pool / terminal - 1) * 10_000);
  if (poolOpensAtGraduation(pool, terminal)) return "Opens near the curve’s last price";
  return `Opens ${share(Math.abs(gap))} ${gap > 0 ? "above" : "below"} the curve’s last price`;
}
