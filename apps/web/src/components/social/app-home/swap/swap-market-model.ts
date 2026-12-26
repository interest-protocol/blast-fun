import type { AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import type { SocialTradeCoin } from "@blast/core/web/contracts/trades.ts";

import { homeBuyRoute, tradeCoinOf } from "../../coin-home/home-model";
import { priceText } from "../../coins/coin-model";
import { discoverRows, followingColumn } from "../app-home-following";
import { liveFigures } from "../app-home-model";
import { homeCoinView, type HomeCoinView } from "../home-coin-view";
import { listedFigures } from "../search/search-panel-model";
import type { DatedMarket } from "../../search/search-model";
import { quoteCoinOf } from "./swap-curve-model";
import type { CoinFigures, SwapMarket } from "./swap-dialog-model";

const shownPrice = (usd: string | null | undefined) => Number(usd ?? 0) > 0 ? priceText(Number(usd)) : null;

/** A coin the search found, with the figures the header's search shows for it. */
export function foundFigures(coin: SocialTradeCoin, market: DatedMarket): CoinFigures {
  const { cap, change } = listedFigures(market);
  return { coin, marketCap: cap, price: shownPrice(market.price_usd), change, verified: coin.verified_team };
}

/** Keep Home's trade route and display figures. A presale commitment is a separate action. */
export function swapMarketOf(home: HomeCoin, view: HomeCoinView, column: AppHomeColumn, nowMs: number): SwapMarket | null {
  const route = homeBuyRoute(home, nowMs);
  if (route !== "swap" && route !== "curve") return null;
  if (route === "curve" && quoteCoinOf(home.quote.type, []) === null) return null;
  return {
    coin: tradeCoinOf(home, route),
    column,
    marketCap: view.marketCap,
    price: shownPrice(view.priceUsd),
    change: view.change,
    verified: view.verified,
    spark: view.spark,
    sparkTrend: view.sparkTrend,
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
