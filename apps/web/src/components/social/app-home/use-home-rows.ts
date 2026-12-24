"use client";

/*
 * Home's reads over lists outside the board (Trending, Following), shared by the phone and desktop
 * trees: live figures from the pools and price stream already open, and the wallet's pay coins
 * from the shell's portfolio read.
 */
import { useMemo } from "react";

import { MARKET_STREAM_BUDGET } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import { useDebouncedValue } from "#web/lib/use-debounced-value.ts";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HOME_DEFAULT_WINDOW } from "@blast/core/modules/social/contracts/home.ts";

import { homeCoinKey } from "../coin-home/home-model.ts";
import { newerHomePrice, streamsPrice, useHomePrices } from "../coin-home/use-home-prices";
import { useHomeTradingPortfolio } from "./use-trading-portfolio";
import { followingPools } from "./app-home-following";
import { rowPool, statKey } from "./app-home-live";
import { liveFigures, type LiveInputs, type QuickPay, type TrendingWindow } from "./app-home-model";
import { useRowsInView } from "#web/lib/use-rows-in-view.ts";
import { type HomeTradeHistory, useHomeTrades } from "./use-home-board";
import { poolLive, usePoolStats } from "./use-following-live";

/** Live figures for a list of Home rows outside the board: curve pools in view and graduated prices. */
export function useRowFigures(rows: readonly AppHomeCoin[], { window, nowMs, rankMetrics, tradeHistory, trending }: Readonly<{
  trending?: boolean;
  window: TrendingWindow | typeof HOME_DEFAULT_WINDOW;
  nowMs: number;
  rankMetrics?: ReadonlyMap<string, NonNullable<LiveInputs["rank"]>>;
  tradeHistory?: HomeTradeHistory;
}>) {
  // Small lists fit in full. On longer Trending pages follow the actual rendered
  // rows, including after client-side sorting or switching from list to grid.
  const follow = Boolean(trending) && rows.length > MARKET_STREAM_BUDGET.maxPriceCoinsPerClient;
  const [visible, observe] = useRowsInView(follow);
  const settled = useDebouncedValue(visible, 200);
  const active = useMemo(() => follow && settled !== null
    ? rows.filter((row) => settled.has(statKey(row.coin_type))) : rows, [follow, rows, settled]);
  const all = useMemo(() => new Set(active.map((row) => statKey(row.coin_type))), [active]);
  const pools = useMemo(() => followingPools(active, all), [active, all]);
  const { stats, poolStates, priced } = usePoolStats(pools);
  const trades = useHomeTrades(rows, rows.length > 0, tradeHistory);
  const prices = useHomePrices(active as unknown as Parameters<typeof useHomePrices>[0], rows.length > 0, trades.onTrade, MARKET_STREAM_BUDGET.maxSetPriceCoins);
  /** A row's live figures over the list's window, or over `over` (Trending's second change column). */
  const figuresOf = (coin: AppHomeCoin, over: TrendingWindow | typeof HOME_DEFAULT_WINDOW = window) => liveFigures(coin, {
    price: newerHomePrice(prices, coin as unknown as Parameters<typeof newerHomePrice>[1], coin.live_inputs?.price_checkpoint ?? 0),
    stat: stats.get(statKey(coin.coin_type)),
    rank: rankMetrics?.get(homeCoinKey(coin)),
    window: over,
    // Each row by its own pool: a recovering pool's retained figures read "old" while the rest stay live.
    feedLive: poolLive(poolStates, rowPool(coin)),
    // A graduated coin's price can come from the price stream alone.
    priceLive: streamsPrice(prices, coin) || priced.has(rowPool(coin) ?? ""),
    nowMs,
  });
  // Whether these rows' pools are all delivering right now, which is the only state a figure may
  // take turns in: a turn on a parked or recovering socket shows a retained number as a new one.
  // `poolLive` is the strict question, pool by pool. `streamHealth` answers a different one — is it
  // worth telling the trader something is wrong — and so counts connecting, recovering, over_budget
  // and, for an offline phone, paused as "live", which would have kept the figures cycling in a
  // tunnel. Asking pool by pool over the current list also keeps a departed pool's last state out of
  // it: `poolStates` only ever grows, so a coin that left the list while stale would otherwise hold
  // every row still for as long as the list stayed mounted (HEAT-6, TRUE-3).
  const feedLive = pools.every((pool) => poolLive(poolStates, pool));
  return { observe: follow ? observe : undefined, stats, figuresOf, feedLive, pops: trades.state.pops, latestTrade: trades.state.latestTrade };
}

/** The active signing wallet's SUI and USDC in atoms, once its read is ready. */
export function usePayBalances(): Readonly<Record<QuickPay, string>> | null {
  const balances = useHomeTradingPortfolio()?.balances ?? null;
  return useMemo(() => balances ? { sui: balances.sui.atoms, usdc: balances.usdc.atoms } : null, [balances]);
}
