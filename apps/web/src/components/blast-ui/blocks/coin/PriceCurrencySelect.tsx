"use client";

import { createContext, useContext } from "react";
import { SelectField } from "../../kit/FormFields.tsx";
import styles from "#web/components/launchpad/chart/Chart.module.css";

export type Currency = "usd" | "quote";
export type CoinPriceCurrency = Readonly<{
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

export const CurrencyContext = createContext<CoinPriceCurrency | null>(null);

export function useCoinPriceCurrency() {
  return useContext(CurrencyContext);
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
