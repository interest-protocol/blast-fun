/*
 * Trending's table rows from the Home read and its live figures: the board's columns, each said
 * aloud, with the columns no read carries (liquidity, rank moves, a 7 day chart) left out.
 */
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { shortQty } from "@blast/core/lib/format.ts";
import type { DesktopCoin, QuickBuySetting } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import type { DesktopTrendingRow, TrendingChange, TrendingColumn } from "#web/components/blast-ui/blocks/home/desktop/DesktopTrending.tsx";
import { NO_FIGURE } from "#web/components/blast-ui/kit/Figures.tsx";
import { priceParts } from "#web/components/blast-ui/kit/Price.tsx";
import { readableUsd, readableUsdPrice } from "#web/lib/market-format.ts";

import type { LiveFigures, TrendingWindow } from "../app-home-model";
import { changeView, isNewInWindow, marketCapOf, SPOKEN_WINDOW, windowHasTrades } from "../home-coin-view";

/** The other timeframe: the table's second change column. */
export const OTHER_WINDOW: Readonly<Record<TrendingWindow, TrendingWindow>> = { "1h": "24h", "24h": "1h" };

/** A price comparison may be missing even when this coin traded during the displayed window. */
function windowMove(row: AppHomeCoin, figures: LiveFigures, window: TrendingWindow): number | null {
  return figures.changeWindow === window && windowHasTrades(row, figures, window) !== false ? figures.changeBps : null;
}

export function trendingChange(row: AppHomeCoin, figures: LiveFigures, window: TrendingWindow, nowMs: number): TrendingChange {
  const period = SPOKEN_WINDOW[window];
  const view = changeView(windowMove(row, figures, window));
  if (view) {
    const figure = view.text.replace(/^[+−-]/, "");
    return { ...view, say: `${view.dir === "flat" ? figure : `${view.dir} ${figure}`} over ${period}` };
  }
  if (isNewInWindow(row.launched_ms, nowMs, window)) {
    return { text: "New", dir: "flat", say: `New: less than ${period} old`, note: `Launched less than ${period} ago` };
  }
  const note = windowHasTrades(row, figures, window) === false
    ? `No trades in the last ${period}`
    : `Price comparison over the last ${period} unavailable`;
  return { text: NO_FIGURE, dir: "flat", say: note, note };
}

/** A count the way the board writes it: grouped to 9,999 ("1,184"), then short ("18.4K", "2.1M"). */
export function countText(value: number): string {
  return value < 10_000 ? value.toLocaleString("en-US") : shortQty(value);
}

/** The wire count includes commits and claims; the Trades column must not label those as swaps. */
function tradesCount(row: AppHomeCoin): number | null {
  const { events, backers, claimers } = row.activity;
  return backers > 0 || claimers > 0 ? null : events;
}

export type TrendingRowInput = Readonly<{
  row: AppHomeCoin;
  coin: DesktopCoin;
  rank: number;
  timeframe: TrendingWindow;
  /** The live figures over the picked timeframe, and over the other one. */
  figures: LiveFigures;
  other: LiveFigures;
  quickBuy: QuickBuySetting | null;
  busy: boolean;
  /** Now, to tell a coin too young for the window from one nobody traded. */
  nowMs: number;
}>;

export function trendingRow({ row, coin, rank, timeframe, figures, other, quickBuy, busy, nowMs }: TrendingRowInput): DesktopTrendingRow {
  const day = timeframe === "24h" ? figures : other;
  const dayChange = changeView(windowMove(row, day, "24h"));
  const price = figures.priceUsd ? readableUsdPrice(figures.priceUsd) : null;
  const { buyers, sellers } = row.activity;
  const trades = tradesCount(row);
  const people = buyers + sellers;
  return {
    coin,
    rank,
    sub: coin.age ? `${coin.symbol} · ${coin.age}` : coin.symbol,
    blast: row.launch_id !== null || row.presale_id !== null,
    price: price ? { text: price, say: priceParts(price).plain } : null,
    c1: trendingChange(row, figures, timeframe, nowMs),
    c2: trendingChange(row, other, OTHER_WINDOW[timeframe], nowMs),
    chartSay: dayChange ? `Price ${dayChange.text} over 24 hours` : "Price over 24 hours",
    volume: figures.volumeUsd === null ? null : readableUsd(figures.volumeUsd),
    holders: figures.holders === null ? null : countText(figures.holders),
    trades: trades === null ? null : {
      text: countText(trades),
      buyPct: people > 0 ? (buyers / people) * 100 : null,
      say: `${countText(trades)} trades: ${countText(buyers)} buyers, ${countText(sellers)} sellers`,
    },
    quickBuy,
    busy,
  };
}

/** A row's figure for a header sort; null sorts last. */
export function trendingFigure(row: AppHomeCoin, timeframe: TrendingWindow, figures: LiveFigures, other: LiveFigures, key: TrendingColumn | string): number | null {
  const number = (text: string | null) => (text === null ? null : Number(text));
  switch (key) {
    case "price": return number(figures.priceUsd);
    case "c1": return windowMove(row, figures, timeframe);
    case "c2": return windowMove(row, other, OTHER_WINDOW[timeframe]);
    case "vol": return number(figures.volumeUsd);
    case "mc": return number(marketCapOf(row, figures));
    case "hold": return figures.holders;
    case "tx": return tradesCount(row);
    default: return null;
  }
}
