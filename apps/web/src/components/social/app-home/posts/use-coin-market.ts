"use client";

import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_DEFAULT_WINDOW } from "@blast/core/modules/social/contracts/home.ts";
import { quickBuyLabel, quickBuyTip } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";

import { homeCoinKey } from "../../coin-home/home-model";
import type { QuickPay } from "../app-home-model";
import { homeCoinView, listStandouts, marketCapOf } from "../home-coin-view";
import { rowBuy, rowSell } from "../phone-home-model";
import type { HomeTradeHistory } from "../use-home-board";
import { useQuickBuyState, type HomeController } from "../use-home-controller";
import { useRowFigures } from "../use-home-rows";
import type { HomeBuyPress } from "../use-quick-buy";
import { saleFill, type BoardCoin, type LiveCoin } from "./posts-model";

/** What the coins on the Theses tab trade with, from the screen it is on. */
export type CoinMarketInput = Readonly<{
  home: Pick<HomeController, "quick" | "quickBuys">;
  /** The screen's clock (it ticks every 30 s). */
  nowMs: number;
  trading: boolean;
  balances: Readonly<Record<QuickPay, string>> | null;
  /** The screen's one-tap buy (`AppHomeScreen` owns `useQuickBuy` and renders its runner). */
  onBuy: HomeBuyPress;
  /** Absent on a page without the viewer's holdings: its coins are only bought there. */
  quickSell?: (row: AppHomeCoin) => NonNullable<LiveCoin["sell"]>;
  /** The screen's trade history, so a trade seen on the tab reaches the shared ticker. */
  tradeHistory?: HomeTradeHistory;
}>;

/** The live figures of the coins on screen (`rows`), and their one-tap buy. */
export function useCoinMarket({ home, nowMs, trading, balances, onBuy, quickSell, tradeHistory }: CoinMarketInput, rows: readonly AppHomeCoin[]) {
  const buys = useQuickBuyState(home.quickBuys);
  const { figuresOf } = useRowFigures(rows, { window: HOME_DEFAULT_WINDOW, nowMs, tradeHistory });
  // Pink marks the coins that stand out among the ones on screen.
  const standouts = listStandouts(rows, figuresOf);
  const buyOf = ({ row }: BoardCoin) => rowBuy(row, home.quick, nowMs, trading, balances);

  const market = (coin: BoardCoin) => {
    const figures = figuresOf(coin.row);
    const view = homeCoinView(coin.row, figures, { column: coin.column, hot: false, nowMs, ...(figures.asOfMs === null ? {} : { tick: figures.asOfMs }) });
    const buy = buyOf(coin);
    const live: LiveCoin = {
      marketCap: view.marketCap,
      price: null,
      change: view.change,
      spark: view.spark ?? null,
      curve: view.progress ?? (coin.raise ? saleFill(coin.raise, nowMs) : null),
      ...(view.tick === undefined ? {} : { tick: view.tick }),
      standout: standouts.get(homeCoinKey(coin.row)),
      sell: rowSell(buy) ? quickSell?.(coin.row) : undefined,
      buy: buy ? {
        label: quickBuyLabel(buy.pill, coin.row.name),
        disabled: !buy.pill.amount || (!buy.pill.enough && !buy.pill.routes),
        busy: buys.busy.has(homeCoinKey(coin.row)),
        signs: buy.pill.signs,
        tip: quickBuyTip(buy.pill, true),
        ...(buy.pill.amount ? { amount: buy.pill.amount, coin: buy.pill.coin, routed: !buy.pill.enough && buy.pill.routes } : {}),
      } : null,
    };
    return { live, view, usd: { priceUsd: figures.priceUsd, marketCapUsd: marketCapOf(coin.row, figures) } };
  };

  const buyCoin = (coin: BoardCoin, href: string, dialog: boolean) => {
    const buy = buyOf(coin);
    if (buy) onBuy(buy, { key: homeCoinKey(coin.row), href, symbol: coin.row.symbol }, dialog);
  };
  return { market, buyCoin };
}
