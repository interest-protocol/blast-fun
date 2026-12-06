import type { AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";

import { homeBuyRoute, tradeCoinOf } from "../../coin-home/home-model";
import { priceText } from "../../coins/coin-model";
import { discoverRows, followingColumn } from "../app-home-following";
import { liveFigures } from "../app-home-model";
import { homeCoinView, type HomeCoinView } from "../home-coin-view";
import { quoteCoinOf } from "./swap-curve-model";
import type { SwapMarket } from "./swap-dialog-model";

/** Keep Home's trade route and display figures. A presale commitment is a separate action. */
export function swapMarketOf(home: HomeCoin, view: HomeCoinView, column: AppHomeColumn, nowMs: number): SwapMarket | null {
  const route = homeBuyRoute(home, nowMs);
  if (route !== "swap" && route !== "curve") return null;
  const quote = route === "curve" ? quoteCoinOf(home.quote.type, []) : null;
  if (route === "curve" && quote === null) return null;
  const price = view.priceUsd === null ? null : Number(view.priceUsd);
  return {
    coin: tradeCoinOf(home, route),
    column,
    quoteCoinType: quote?.coinType,
    marketCap: view.marketCap,
    price: price !== null && price > 0 ? priceText(price) : null,
    change: view.change,
    verified: view.verified,
  };
}

/** Keep the Trending read's order, with only markets that can be swapped. */
export function trendingSwapMarkets(coins: readonly HomeCoin[], nowMs: number): readonly SwapMarket[] {
  return discoverRows(coins).flatMap((row) => {
    const column = followingColumn(row);
    const view = homeCoinView(row, liveFigures(row), { column, hot: false, nowMs });
    const market = swapMarketOf(row as unknown as HomeCoin, view, column, nowMs);
    return market === null ? [] : [market];
  });
}
