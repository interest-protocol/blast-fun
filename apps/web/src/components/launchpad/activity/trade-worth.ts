import { divideExact, exactAtoms, exactText, multiplyExact, type Exact } from "@blast/core/web/exact-amount.ts";
import { readableUsd, readableUsdPrice } from "#web/lib/market-format.ts";
import type { MarketCapSupply } from "../chart/chart-market-cap.ts";
import type { TradeWorthUnit } from "./CompactTradeList.tsx";

/** The market cap a fill of `coins` for `usd` was made at, or its price for a coin with no supply to count. Null while the supply is read. */
export function filledAt(usd: Exact, coins: Exact, supply: MarketCapSupply | null | undefined): string | null {
  if (supply === undefined) return null;
  // Same circulating supply as the chart. The feed has the fill, not a historical supply snapshot.
  const circulating = coinsInCirculation(supply);
  if (circulating) {
    const cap = divideExact(multiplyExact(usd, circulating), coins);
    return cap && readableUsd(exactText(cap));
  }
  const price = divideExact(usd, coins);
  return price && readableUsdPrice(exactText(price));
}

function coinsInCirculation(supply: MarketCapSupply | null | undefined) {
  const coins = supply && exactAtoms(supply.atoms, supply.decimals);
  return coins?.n ? coins : null;
}

/** A trade shows its market cap, or its price once the page knows it has no supply to count (SUI). One word for the whole list. */
export function tradeWorth(supply: MarketCapSupply | null | undefined): TradeWorthUnit {
  return supply === undefined || coinsInCirculation(supply) ? "MC" : "Price";
}
