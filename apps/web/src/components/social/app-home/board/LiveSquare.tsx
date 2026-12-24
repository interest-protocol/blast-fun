"use client";

import { track } from "@vercel/analytics";
import type { Ref } from "react";

import type { AppHomeCoin, AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import type { PortfolioCoin } from "@blast/core/modules/social/contracts/portfolio.ts";
import type { BoardRankCoin } from "#web/components/blast-ui/blocks/home/board/board-seats.ts";
import { BoardSquare, type BoardCoin } from "#web/components/blast-ui/blocks/home/board/BoardSquare.tsx";
import type { BuyModeCoin, BuyModeSide } from "#web/components/blast-ui/blocks/home/desktop/buy-mode.ts";
import { STAT_WORD } from "#web/components/blast-ui/blocks/home/coin-stats.ts";
import type { TradePop } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import type { QuickSellControl } from "#web/components/blast-ui/blocks/home/portfolio/PortfolioSell.tsx";
import { readableUsdWhole } from "#web/lib/market-format.ts";

import { statKey, type Trail } from "../app-home-live.ts";
import type { LiveFigures, QuickBuy, QuickPay } from "../app-home-model.ts";
import { buyModeCoin } from "../buy-mode/buy-mode-coin.ts";
import { portfolioCoinOf } from "../desktop/desktop-home-model.ts";
import { homeCoinView, type HomeCoinView } from "../home-coin-view.ts";
import { rowBuy, rowSell, type RowBuy } from "../phone-home-model.ts";
import type { Portfolio } from "../portfolio/index.ts";
import { useCoinBuy, type QuickBuys } from "../use-home-controller.ts";
import type { QuickBuyTap } from "../use-quick-buy.tsx";
import { PRICES_STOPPED, priceStopped, type BoardWorth } from "./board-coin.ts";

/** One coin on the board as Home's lists, the live feed and your wallet have it now. */
export type BoardRow = Readonly<{
  row: AppHomeCoin;
  column: AppHomeColumn;
  figures: LiveFigures;
  /** Its price since the page opened. */
  trail?: Trail;
  /** What you hold of it. */
  held?: PortfolioCoin;
  worth: BoardWorth | null;
  rank: BoardRankCoin;
}>;

/** What every square trades with. */
export type BoardTrading = Readonly<{
  quick: QuickBuy;
  quickBuys: QuickBuys;
  tap: QuickBuyTap;
  quickSell: Portfolio["quickSell"];
  balances: Readonly<Record<QuickPay, string>> | null;
  /** The wallet that signs. Null when the account has none here. */
  wallet: string | null;
  nowMs: number;
  /** What a press does while nobody can trade: sign in, or say why not. */
  instead: BuyModeSide | null;
}>;

/**
 * What a press on the coin does now, on the paths its own ⚡ and Sell use. Without a wallet that signs, it runs the quick
 * buy all the same: that finds the wallet again, or says what is wrong with it, and buys nothing.
 */
function tradesOf({ row, held, figures }: BoardRow, view: HomeCoinView, buy: RowBuy | null, sell: QuickSellControl | undefined, buying: boolean, trading: BoardTrading): BuyModeCoin {
  const { wallet, quick, nowMs, balances, tap } = trading;
  const { key, symbol, href, logo } = view;
  const coin = {
    ...buyModeCoin({
      key, symbol, href, logo, coinType: row.coin_type, wallet: wallet ?? "", row, quick, nowMs, trading: true, balances, buying,
      sell: sell && { ...sell, onSell: (pct) => { sell.onSell(pct); track("board_trade", { side: "sell" }); } },
      tap: (picked) => { tap(picked, view); track("board_trade", { side: "buy" }); },
    }),
    // On the board a coin is gray until it is known to be yours.
    held: held !== undefined,
  };
  const both = (side: BuyModeSide): BuyModeCoin => ({ ...coin, terms: "", buy: side, sell: side });
  const instead = trading.instead ?? (priceStopped(row, figures) && PRICES_STOPPED);
  if (instead) return both(instead);
  if (wallet === null) return both({ steps: ["Reconnect wallet"], covered: 1, send: () => { if (buy) tap(buy, view); } });
  return coin;
}

/** Its market cap, or how much money is in its curve, named as on Home's cards. */
function worthText({ usd, is }: BoardWorth): string {
  const text = readableUsdWhole(usd.toFixed(2));
  return is === "cap" ? text : `${STAT_WORD.liq} ${text}`;
}

function ownOf(held: PortfolioCoin | undefined, hidden: boolean): BoardCoin["own"] {
  if (!held) return null;
  const { value, amount, gain } = portfolioCoinOf(held, hidden);
  return { value: value || (amount ?? "Yours"), gain: gain && { dir: gain.dir, text: gain.pct ?? gain.amount } };
}

/** One square of the board, live, with real trades on it. */
export function LiveSquare({ w, h, coin, trading, hidden, pop, observe }: Readonly<{
  w: number;
  h: number;
  coin: BoardRow;
  trading: BoardTrading;
  /** Your amounts are hidden. */
  hidden: boolean;
  pop: TradePop | null;
  /** Watches the square, on a relay that streams only the coins in view. */
  observe?: Ref<HTMLDivElement>;
}>) {
  const { row, column, figures, trail, worth } = coin;
  const view = homeCoinView(row, figures, { column, hot: false, nowMs: trading.nowMs, trail });
  const { busy: buying } = useCoinBuy(trading.quickBuys, view.key);
  const buy = rowBuy(row, trading.quick, trading.nowMs, true, trading.balances);
  const sell = rowSell(buy) ? trading.quickSell(row) : undefined;
  return (
    <BoardSquare
      coin={{
        symbol: view.symbol, address: view.address, logo: view.logo, stage: column, progress: view.progress,
        cap: worth && worthText(worth), change: view.change, line: view.spark, own: ownOf(coin.held, hidden),
      }}
      h={h} pop={pop} ref={observe} stat={statKey(row.coin_type)} trades={tradesOf(coin, view, buy, sell, buying, trading)} w={w}
    />
  );
}
