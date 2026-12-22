"use client";

import { createContext, useContext, useState } from "react";
import { exactAtoms } from "@blast/core/web/exact-amount.ts";
import { marketCapRate } from "@blast/core/modules/social/prices/valuation.ts";
import { useCoinPriceCurrency } from "./CoinPriceCurrency";
import { saveChartPreference, useChartPreference } from "./chart-preferences";

/** The coin's supply in circulation, in atoms of a coin with `decimals`. */
export type MarketCapSupply = Readonly<{ atoms: bigint | string; decimals: number }>;

/** Circulating supply, undefined during the initial read, or null when unavailable. */
export const ChartMarketCapSupply = createContext<MarketCapSupply | null | undefined>(null);

/**
 * USD per quote coin times the whole coins in circulation. A whole-token price in the quote times
 * it is the market cap in USD, whichever currency the price line shows, so the headline and the
 * chart's axis read the same figure. Undefined when supply is unavailable or none is in circulation.
 * Null while supply is loading or the rate is unknown.
 */
export function useMarketCapRate(): string | null | undefined {
  const supply = useContext(ChartMarketCapSupply);
  const rate = useCoinPriceCurrency()?.rate;
  if (supply === undefined) return null;
  // No coins in circulation means no market cap to lead with: the price leads, as with no supply.
  if (!supply || !exactAtoms(supply.atoms, supply.decimals)?.n) return undefined;
  return marketCapRate(rate, supply.atoms, supply.decimals);
}

/** The whole coins in circulation: a dollar price times it is a market cap. Null when unknown or none circulate. */
export function useCirculating(): number | null {
  const supply = useContext(ChartMarketCapSupply);
  return Number(marketCapRate("1", supply?.atoms, supply?.decimals)) || null;
}

/**
 * Whether the page leads with the market cap: it has the inputs or is still reading them.
 * The cap shows a dash while loading. Returns undefined for unavailable or zero circulating supply
 * and false when the rate read ends without a rate.
 */
export function useMarketCapLeads(): boolean | undefined {
  const capRate = useMarketCapRate();
  const currency = useCoinPriceCurrency();
  const reading = currency?.reading === true;
  if (useContext(ChartMarketCapSupply) === undefined) return currency?.rate != null || reading;
  return capRate === undefined ? undefined : capRate !== null || reading;
}

type ChartUnit = "market-cap" | "price";

export type ChartUnitChoice = Readonly<{ value: ChartUnit; onChange: (value: ChartUnit) => void }>;

/**
 * Scale the plot with the selected unit. Compact coin charts with a cap also offer price in the selected currency.
 * Trade amounts use the quote's USD rate. Hold the plot while waiting for its selected rate.
 */
export function useChartUnits({ compact, standaloneRate = null }: Readonly<{ compact?: boolean; standaloneRate?: string | null }>) {
  const currency = useCoinPriceCurrency();
  const capRate = useMarketCapRate();
  const leads = useMarketCapLeads() === true;
  const saved = useChartPreference("unit");
  const [chosen, setChosen] = useState<ChartUnit>();
  const value = chosen ?? (saved === "price" ? "price" : "market-cap");
  const canChoose = compact && leads;
  const marketCap = leads && !(canChoose && value === "price");
  const tradeUsd = canChoose ? currency?.rate ?? null : currency ? currency.quoteUsd : standaloneRate;
  const quoteUsd = marketCap ? capRate ?? null : currency ? currency.quoteUsd : standaloneRate;
  const holding = marketCap ? capRate == null : currency?.pending === true;
  const unitChoice: ChartUnitChoice | undefined = canChoose ? {
    value,
    onChange: (unit) => {
      setChosen(unit);
      saveChartPreference("unit", unit);
    },
  } : undefined;
  return { quoteUsd, tradeUsd, marketCap, holding, unitChoice };
}
