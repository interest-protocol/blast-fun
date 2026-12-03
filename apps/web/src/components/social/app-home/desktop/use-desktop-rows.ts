"use client";

/*
 * The desktop Home's reads over lists outside the board (Trending, Following), the same as the
 * phone's: live figures from the pools and price stream already open, and the wallet's pay coins
 * from the shell's portfolio read. Copies of `PhoneHome`'s private helpers until they move to a
 * shared module (the phone tree is not this folder's to edit).
 */
import { useMemo } from "react";

import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HOME_DEFAULT_WINDOW } from "@blast/core/modules/social/contracts/home.ts";

import { newerHomePrice, useHomePrices } from "../../coin-home/use-home-prices";
import { useShellPortfolioContext } from "../../shell-portfolio-context";
import { followingPools } from "../app-home-following";
import { statKey } from "../app-home-live";
import { liveFigures, type QuickPay } from "../app-home-model";
import type { TrendingWindow } from "../phone-home-model";
import { useHomeTrades } from "../use-home-board";
import { usePoolStats } from "../use-following-live";

/** Live figures for a list of Home rows outside the board: curve pools in view and graduated prices. */
export function useRowFigures(rows: readonly AppHomeCoin[], window: TrendingWindow | typeof HOME_DEFAULT_WINDOW) {
  const all = useMemo(() => new Set(rows.map((row) => statKey(row.coin_type))), [rows]);
  const stats = usePoolStats(useMemo(() => followingPools(rows, all), [rows, all]));
  const trades = useHomeTrades(rows, rows.length > 0);
  const prices = useHomePrices(rows as unknown as Parameters<typeof useHomePrices>[0], rows.length > 0, trades.onTrade);
  /** A row's live figures over the list's window, or over `over` (Trending's second change column). */
  const figuresOf = (coin: AppHomeCoin, over: TrendingWindow | typeof HOME_DEFAULT_WINDOW = window) => liveFigures(coin, {
    price: newerHomePrice(prices, coin as unknown as Parameters<typeof newerHomePrice>[1], coin.live_inputs?.price_checkpoint ?? 0),
    stat: stats.get(statKey(coin.coin_type)),
    window: over,
  });
  return { figuresOf, pops: trades.state.pops };
}

/** The wallet's SUI and USDC in atoms, once the shell's portfolio read lands. */
export function usePayBalances(): Readonly<Record<QuickPay, string>> | null {
  const balances = useShellPortfolioContext().portfolio?.balances ?? null;
  return useMemo(() => balances ? { sui: balances.sui.atoms, usdc: balances.usdc.atoms } : null, [balances]);
}
