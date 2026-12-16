import { exactAtoms, exactDecimal, exactText, multiplyExact } from "@blast/core/web/exact-amount.ts";
import { CREATE_QUOTE_TYPE, quotePriceType } from "@blast/core/web/contracts/create.ts";
import { readableUsd } from "#web/lib/market-format.ts";

/** A recorded dollar value, only when it is above zero: a recorded zero is an unknown, never $0. */
export function recordedTradeUsd(recordedUsd: string | null | undefined): string | null {
  return typeof recordedUsd === "string" && (exactDecimal(recordedUsd)?.n ?? 0n) > 0n ? recordedUsd : null;
}

/** Use the fill's recorded USD or its stable quote at par. Do not reprice old swaps at today's rate. */
export function executionUsd(recorded: string | undefined, quoteType: string | null | undefined, paid: ReturnType<typeof exactAtoms>) {
  return recordedTradeUsd(recorded) ?? (paid?.n && quoteType && quotePriceType(quoteType) === CREATE_QUOTE_TYPE ? exactText(paid) : null);
}

/** Whether the trade's quote is a different coin from the page's, so the page's rate cannot price it. */
export function tradeInOtherQuote(tradeQuoteType: string | null | undefined, pageQuoteType: string | null | undefined): boolean {
  return !!tradeQuoteType && !!pageQuoteType && quotePriceType(tradeQuoteType) !== quotePriceType(pageQuoteType);
}

/**
 * The trade in dollars when the page shows USD: its recorded value, else its quote amount at its own
 * quote's rate: the page's rate when the trade is in the page's quote, else `ownQuoteUsd`, that
 * quote's own rate. Null keeps the quote amount: an unknown value is never priced at another coin's rate.
 */
export function lastTradeUsd(
  quoteAmount: bigint,
  recordedUsd: string | null | undefined,
  source: Readonly<{ quoteType?: string | null; decimals: number | null }>,
  currency: Readonly<{ currency: "usd" | "quote"; quoteType: string | null; quoteUsd: string | null }> | null,
  ownQuoteUsd: string | null = null,
): string | null {
  if (currency?.currency !== "usd") return null;
  const recorded = recordedTradeUsd(recordedUsd);
  if (recorded) return readableUsd(recorded);
  const samePair = !!source.quoteType && currency.quoteType !== null && quotePriceType(source.quoteType) === quotePriceType(currency.quoteType);
  const otherPair = tradeInOtherQuote(source.quoteType, currency.quoteType);
  const rate = exactDecimal(samePair ? currency.quoteUsd : otherPair ? ownQuoteUsd : null);
  const amount = exactAtoms(quoteAmount, source.decimals);
  return rate && amount ? readableUsd(exactText(multiplyExact(amount, rate))) : null;
}
