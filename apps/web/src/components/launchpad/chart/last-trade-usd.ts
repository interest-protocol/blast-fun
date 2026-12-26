import { exactDecimal, exactText, type exactAtoms } from "@blast/core/web/exact-amount.ts";
import { isParQuote, quotePriceType } from "@blast/core/web/contracts/create.ts";

/** A recorded dollar value, only when it is above zero: a recorded zero is an unknown, never $0. */
export function recordedTradeUsd(recordedUsd: string | null | undefined): string | null {
  return typeof recordedUsd === "string" && (exactDecimal(recordedUsd)?.n ?? 0n) > 0n ? recordedUsd : null;
}

/** Use the fill's recorded USD or its stable quote at par. Do not reprice old swaps at today's rate. */
export function executionUsd(recorded: string | undefined, quoteType: string | null | undefined, paid: ReturnType<typeof exactAtoms>) {
  return recordedTradeUsd(recorded) ?? (paid?.n && isParQuote(quoteType) ? exactText(paid) : null);
}

/** Whether the trade's quote is a different coin from the page's, so the page's rate cannot price it. */
export function tradeInOtherQuote(tradeQuoteType: string | null | undefined, pageQuoteType: string | null | undefined): boolean {
  return !!tradeQuoteType && !!pageQuoteType && quotePriceType(tradeQuoteType) !== quotePriceType(pageQuoteType);
}
