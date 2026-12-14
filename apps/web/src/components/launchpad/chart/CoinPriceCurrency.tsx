"use client";

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { SelectField } from "#web/components/blast-ui/kit/FormFields.tsx";
import styles from "./Chart.module.css";
import { useQuoteUsdState } from "#web/components/social/prices/use-quote-usd.ts";

type Currency = "usd" | "quote";
type CoinPriceCurrency = Readonly<{
  currency: Currency;
  setCurrency: (currency: Currency) => void;
  unit: string;
  quoteType: string | null;
  quoteSymbol: string;
  rate: string | null;
  quoteUsd: string | null;
  /** The dollar view is chosen and its rate is still being read: show no quote-coin figure meanwhile. */
  pending: boolean;
  /** The rate is still being read, whichever view is chosen: USD stays pickable meanwhile. */
  reading: boolean;
}>;

const CurrencyContext = createContext<CoinPriceCurrency | null>(null);

export function useCoinPriceCurrency() {
  return useContext(CurrencyContext);
}

/** One quote rate and display choice for the price headline and the chart. */
export function CoinPriceCurrencyProvider({ quoteType, quoteSymbol, children }: Readonly<{
  quoteType: string | null;
  quoteSymbol: string;
  children: ReactNode;
}>) {
  // The quote's live rate: the page's dollar figures move with each SUI or USDC tick.
  const { rate, pending: reading } = useQuoteUsdState(quoteType, { live: true });
  const [selected, setCurrency] = useState<Currency>("usd");
  // USD holds while the first rate read is out; only a read that ends with no rate falls back to the quote coin.
  const currency = rate || reading ? selected : "quote";
  const pending = currency === "usd" && !rate;
  const value = useMemo<CoinPriceCurrency>(() => ({
    currency, setCurrency, quoteType, quoteSymbol, rate, pending, reading,
    unit: currency === "usd" ? "USD" : quoteSymbol,
    quoteUsd: currency === "usd" ? rate : null,
  }), [currency, quoteType, quoteSymbol, rate, pending, reading]);
  return <CurrencyContext value={value}>{children}</CurrencyContext>;
}

/** The market cap stays in USD. Only the unit price and price chart change. */
export function PriceCurrencySelect() {
  const display = useCoinPriceCurrency();
  if (!display?.quoteType) return null;
  return <SelectField aria-label="Price currency" className={styles.priceCurrency} size="sm" variant="inline"
    value={display.currency} onChange={event => display.setCurrency(event.currentTarget.value === "quote" ? "quote" : "usd")}>
    <option value="usd" disabled={display.rate === null && !display.reading}>USD</option>
    <option value="quote">{display.quoteSymbol}</option>
  </SelectField>;
}
