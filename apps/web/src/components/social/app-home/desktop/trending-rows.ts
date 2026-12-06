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
import { changeView, marketCapOf } from "../home-coin-view";

/** The other timeframe: the table's second change column. */
export const OTHER_WINDOW: Readonly<Record<TrendingWindow, TrendingWindow>> = { "1h": "24h", "24h": "1h" };

const SPOKEN_WINDOW: Readonly<Record<TrendingWindow, string>> = { "1h": "1 hour", "24h": "24 hours" };

const WINDOW_MS: Readonly<Record<TrendingWindow, number>> = { "1h": 3_600_000, "24h": 86_400_000 };

/**
 * The move over one window as a cell. Two different things leave it unknown and the reader is
 * owed the difference: a coin younger than the window has no move to show yet and reads "New",
 * while an older one with nothing in the window reads as the dash. Either way the cell says why.
 */
export function trendingChange(figures: LiveFigures, window: TrendingWindow, launchedMs: number | null, nowMs: number): TrendingChange {
  const view = figures.changeWindow === window ? changeView(figures.changeBps) : null;
  if (!view) {
    const younger = launchedMs !== null && nowMs - launchedMs < WINDOW_MS[window];
    return younger
      ? { text: "New", dir: "flat", say: `New: less than ${SPOKEN_WINDOW[window]} old`, note: `Launched less than ${SPOKEN_WINDOW[window]} ago` }
      : { text: NO_FIGURE, dir: "flat", say: `No ${SPOKEN_WINDOW[window]} change yet`, note: `No trades in the last ${SPOKEN_WINDOW[window]}` };
  }
  const figure = view.text.replace(/^[+−-]/, "");
  return { ...view, say: `${view.dir === "flat" ? figure : `${view.dir} ${figure}`} over ${SPOKEN_WINDOW[window]}` };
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
  const dayChange = day.changeWindow === "24h" ? changeView(day.changeBps) : null;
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
    c1: trendingChange(figures, timeframe, row.launched_ms, nowMs),
    c2: trendingChange(other, OTHER_WINDOW[timeframe], row.launched_ms, nowMs),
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
    case "c1": return figures.changeWindow === timeframe ? figures.changeBps : null;
    case "c2": return other.changeWindow === OTHER_WINDOW[timeframe] ? other.changeBps : null;
    case "vol": return number(figures.volumeUsd);
    case "mc": return number(marketCapOf(row, figures));
    case "hold": return figures.holders;
    case "tx": return tradesCount(row);
    default: return null;
  }
}
