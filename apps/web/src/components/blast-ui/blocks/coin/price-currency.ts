"use client";

import { createContext, useContext } from "react";

export type Currency = "usd" | "quote";
export type CoinPriceCurrency = Readonly<{
  currency: Currency;
  setCurrency: (currency: Currency) => void;
  unit: string;
  quoteType: string | null;
  quoteSymbol: string;
  rate: string | null;
  /** When the rate was published, where that is known. */
  rateAsOf?: number | null;
  quoteUsd: string | null;
  /** The dollar view is chosen and its rate is still being read: show no quote-coin figure meanwhile. */
  pending: boolean;
  /** The rate is still being read, whichever view is chosen: USD stays pickable meanwhile. */
  reading: boolean;
  /** The rate stands in for one the tab lost with its connection: it is shown as delayed and prices no order. */
  late?: boolean;
}>;

export const CurrencyContext = createContext<CoinPriceCurrency | null>(null);

export function useCoinPriceCurrency() {
  return useContext(CurrencyContext);
}
