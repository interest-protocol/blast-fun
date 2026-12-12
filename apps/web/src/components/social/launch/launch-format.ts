import { coinDisplay } from "#web/components/social/coins/coin-display.ts";
import { CREATE_QUOTES, createQuoteOf, type CreateQuote } from "@blast/core/web/contracts/create.ts";
import { launchAmountDecimals } from "@blast/core/modules/social/launch/model.ts";
import { fieldNumber, NO_VALUE } from "@blast/core/web/format.ts";

/** A whole-coin figure, short: `10.2K`, `1.25M`, `840`, and to 4 places under 1 (`0.0228` hashiBTC). */
export function compact(value: number): string {
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: compactPlaces(value) }).format(value);
}

function compactPlaces(value: number): number {
  if (value >= 1_000) return 1;
  return value >= 1 ? 2 : 4;
}

/** A typed amount in its quote, at the places the field keeps: `4,800`, `0.0187`; `—` while empty. */
export function launchAmount(value: number, quoteType: string): string {
  return value > 0 ? fieldNumber(value, launchAmountDecimals(quoteType)) : NO_VALUE;
}

/**
 * The coins this launchpad admits, as the "Raise in" sheet's rows: the create
 * registry's own order, so a coin the deployed `LaunchConfig` has not admitted
 * never shows and an unknown tag is left out rather than drawn without a name.
 */
export function launchQuoteRows(quotes: readonly string[]): readonly CreateQuote[] {
  const admitted = new Set(quotes);
  return CREATE_QUOTES.filter((quote) => admitted.has(quote.quote_type));
}

/** The quote coin's symbol as amounts read (`SUI`, `USDC`). */
export function quoteLabel(quoteType: string): string {
  const quote = createQuoteOf(quoteType);
  return coinDisplay(quoteType, quote?.symbol ?? "", quote?.name ?? "").symbol;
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
