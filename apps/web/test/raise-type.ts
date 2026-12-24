import { createQuotes } from "@blast/core/modules/social/contracts/create.ts";

/** The long type of a coin a creator may raise in, by its ticker. */
export function raiseType(symbol: string): string {
  const quote = createQuotes().find((coin) => coin.symbol === symbol);
  if (!quote) throw new Error(`No raise coin ${symbol}.`);
  return quote.quote_type;
}
