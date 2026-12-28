"use client";

import { useMemo, useState, type ReactNode } from "react";
import { CurrencyContext, type CoinPriceCurrency, type Currency } from "#web/components/blast-ui/blocks/coin/price-currency.ts";
import { useQuoteUsdState, type QuoteUsdState } from "#web/components/social/prices/use-quote-usd.ts";

export { useCoinPriceCurrency } from "#web/components/blast-ui/blocks/coin/price-currency.ts";

type Quote = Readonly<{ quoteType: string | null; quoteSymbol: string; children: ReactNode }>;

/** One quote rate and display choice for the price headline and the chart. */
export function CoinPriceCurrencyProvider(quote: Quote) {
  // The quote's live rate: the page's dollar figures move with each SUI or USDC tick.
  return <RatedCurrencyProvider {...quote} state={useQuoteUsdState(quote.quoteType, { live: true })} />;
}

/** The same choice over a rate someone else reads. */
export function RatedCurrencyProvider({ quoteType, quoteSymbol, state: { rate, rateAsOf, pending: reading, late }, children }: Quote & Readonly<{ state: QuoteUsdState }>) {
  const [selected, setCurrency] = useState<Currency>("usd");
  // USD holds while the first rate read is out; only a read that ends with no rate falls back to the quote coin.
  const currency = rate || reading ? selected : "quote";
  const pending = currency === "usd" && !rate;
  const value = useMemo<CoinPriceCurrency>(() => ({
    currency, setCurrency, quoteType, quoteSymbol, rate, rateAsOf, pending, reading, late,
    unit: currency === "usd" ? "USD" : quoteSymbol,
    quoteUsd: currency === "usd" ? rate : null,
  }), [currency, quoteType, quoteSymbol, rate, rateAsOf, pending, reading, late]);
  return <CurrencyContext value={value}>{children}</CurrencyContext>;
}
