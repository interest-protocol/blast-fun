"use client";

import { createContext, useContext } from "react";
import { exactAtoms } from "@blast/core/web/exact-amount.ts";
import { marketCapRate } from "@blast/core/modules/social/prices/valuation.ts";
import { useCoinPriceCurrency } from "./CoinPriceCurrency";

/** The coin's supply in circulation, in atoms of a coin with `decimals`. */
export type MarketCapSupply = Readonly<{ atoms: bigint | string; decimals: number }>;

/** Set by a coin page that knows its supply in circulation; without it, the headline and the chart show the price. */
export const ChartMarketCapSupply = createContext<MarketCapSupply | null>(null);

/**
 * USD per quote coin times the whole coins in circulation. A whole-token price in the quote times
 * it is the market cap in USD, whichever currency the price line shows, so the headline and the
 * chart's axis read the same figure. Undefined on a page with no supply, or none in circulation;
 * null while the rate is unknown.
 */
export function useMarketCapRate(): string | null | undefined {
  const supply = useContext(ChartMarketCapSupply);
  const rate = useCoinPriceCurrency()?.rate;
  // No coins in circulation means no market cap to lead with: the price leads, as with no supply.
  if (!supply || !exactAtoms(supply.atoms, supply.decimals)?.n) return undefined;
  return marketCapRate(rate, supply.atoms, supply.decimals);
}

/**
 * Whether the page leads with the market cap: it knows its supply and has the rate, or is still reading
 * the rate (the cap shows a dash meanwhile, so the labels do not change when it lands). Undefined on a
 * page with no supply, or none in circulation; false once a read ends with no rate, and the price leads.
 */
export function useMarketCapLeads(): boolean | undefined {
  const capRate = useMarketCapRate();
  const reading = useCoinPriceCurrency()?.reading === true;
  return capRate === undefined ? undefined : capRate !== null || reading;
}

/**
 * The chart's unit. `quoteUsd` scales every price the chart shows: to market cap in USD when the
 * page has a supply and a rate, else to the price in the chosen currency. `tradeUsd` stays the
 * quote's own rate, for each trade's dollar size. `marketCap` holds from the first paint on a page
 * that will lead with the cap; `holding` is set until its rate lands (the chart keeps its loading frame
 * rather than plot prices under a market-cap label), and while the page's USD rate is still out.
 */
export function useChartUnits(standaloneRate: string | null = null) {
  const currency = useCoinPriceCurrency();
  const capRate = useMarketCapRate();
  const leads = useMarketCapLeads() === true;
  const tradeUsd = currency ? currency.quoteUsd : standaloneRate;
  return { quoteUsd: capRate ?? tradeUsd, tradeUsd, marketCap: leads, holding: currency?.pending === true || (leads && capRate == null) };
}
