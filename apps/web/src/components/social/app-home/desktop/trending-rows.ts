/*
 * Trending's table rows from the Home read and its live figures.
 */
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import { holdersText } from "#web/components/blast-ui/blocks/home/holder-count-text.ts";
import { moveFigure, showsGain, spokenGain, type DesktopCoin, type QuickBuySetting, type TradePop } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import type { DesktopTrendingRow, TrendingChange } from "#web/components/blast-ui/blocks/home/desktop/DesktopTrending.tsx";
import { priceParts } from "#web/components/blast-ui/kit/Price.tsx";
import { readableUsdPrice } from "#web/lib/market-format.ts";
import { movePeriod, shorterPeriod } from "#web/lib/home-window.ts";

import type { LiveFigures, TrendingWindow } from "../app-home-model";
import { changeView, comparableMove, isNewInWindow, marketCapOf, rankedHomeCoinView, rowStats, SPOKEN_WINDOW, tradeCountLabel, tradeSidesLabel, windowHasTrades, windowTrades } from "../home-coin-view";
import type { RankedTrendingCoin } from "../use-trending-page.ts";

/** The table's second change column: the day, or the hour when the day is picked (as the boards show). */
export const OTHER_WINDOW: Readonly<Record<TrendingWindow, TrendingWindow>> = { "1m": "24h", "5m": "24h", "1h": "24h", "6h": "24h", "24h": "1h" };

/** The move a cell shows and a list ranks by. A daily fallback never becomes the selected short period's change. */
export function windowMove(row: AppHomeCoin, figures: LiveFigures, window: TrendingWindow, nowMs: number): number | null {
  if (figures.changeWindow !== window) return null;
  return comparableMove(row, figures, windowHasTrades(row, figures, window, nowMs));
}

/**
 * A row's figure for a browser-ranked Trending sort (Movers, Most holders or a List header's); null ranks last.
 * The trader stats rank by the value their cell shows, so a sold dev ranks as the riskiest.
 */
export function rankFigure(row: AppHomeCoin, figures: LiveFigures, sort: string, window: TrendingWindow, nowMs: number): number | null {
  switch (sort) {
    case "gainers": return windowMove(row, figures, window, nowMs);
    case "mostHeld": return figures.holders;
    case "tx": case "net": case "top10": case "dev": {
      const stat = rowStats(row, figures)[sort];
      return stat && !stat.none ? stat.value : null;
    }
    default: return null;
  }
}

/**
 * A row's figure for a sort over the Following list. No read orders those rows, so Trending ranks by
 * the window's volume (the Volume header's sort), Market cap and Newest by their own figure; every
 * other sort ranks as Trending's does (`rankFigure`).
 */
export function followedFigure(row: AppHomeCoin, figures: LiveFigures, sort: string, window: TrendingWindow, nowMs: number): number | null {
  if (sort === "trending" || sort === "volume") return figures.volume.usd === null ? null : Number(figures.volume.usd);
  if (sort === "marketCap") {
    const cap = marketCapOf(row, figures);
    return cap === null ? null : Number(cap);
  }
  if (sort === "newest") return row.launched_ms ?? null;
  return rankFigure(row, figures, sort, window, nowMs);
}

/** The viewer's gain in the change column's place. */
function gainChange(coin: DesktopCoin): TrendingChange {
  const gain = moveFigure(coin);
  return gain ? { ...gain, say: spokenGain(coin)! } : { text: "", dir: "flat", say: "", note: coin.held?.worth === HIDDEN_AMOUNT ? "Hidden" : "What you paid for this isn\u2019t known" };
}

export function trendingChange(row: AppHomeCoin, figures: LiveFigures, window: TrendingWindow, nowMs: number): TrendingChange {
  const period = SPOKEN_WINDOW[window];
  const view = changeView(windowMove(row, figures, window, nowMs));
  if (view) {
    const figure = view.text.replace(/^[+−-]/, "");
    const move = view.dir === "flat" ? figure : `${view.dir} ${figure}`;
    const shorter = shorterPeriod(row, window, nowMs);
    return { text: view.text, dir: view.dir, say: `${move} over ${movePeriod(row, window, nowMs)}`, ...(shorter && { period: shorter }) };
  }
  if (isNewInWindow(row.launched_ms, nowMs, window)) {
    return { text: "New", dir: "flat", say: `New: less than ${period} old`, note: `Launched less than ${period} ago` };
  }
  const note = windowHasTrades(row, figures, window, nowMs) === false
    ? `No trades in the last ${period}`
    : `Price comparison over the last ${period} unavailable`;
  return { text: "", dir: "flat", say: note, note };
}

/** A count the way the board writes it: grouped to 9,999 ("1,184"), then short ("18.4K", "2.1M"). */
export function countText(value: number): string {
  return holdersText(value);
}

function tradesView(row: AppHomeCoin, figures: LiveFigures, timeframe: TrendingWindow): DesktopTrendingRow["trades"] {
  const trades = windowTrades(row, figures, timeframe);
  if (!trades) return null;
  const sides = trades.buys !== undefined && trades.sells !== undefined ? { buys: trades.buys, sells: trades.sells } : null;
  const count = tradeCountLabel(trades.total, timeframe);
  return {
    text: countText(trades.total),
    buyPct: sides && trades.total > 0 ? sides.buys / trades.total * 100 : null,
    say: sides ? `${count}. ${tradeSidesLabel(sides, timeframe)}` : count,
  };
}

/**
 * The line's colour and words follow the period it really covers: the timeframe's change when the
 * line spans the timeframe; drawn neutral when it is the day line beside a shorter timeframe, as
 * on Home's rows, since the 24h column it matches can be hidden at narrow widths; its own shape when live.
 */
function chartOf({ row, coin, timeframe, nowMs }: TrendingRowInput, c1: TrendingChange, dayChange: ReturnType<typeof changeView>): Pick<DesktopTrendingRow, "chartSay" | "chartTrend"> {
  if (coin.sparkPeriod === "Live") return { chartSay: "Live price", chartTrend: undefined };
  if (coin.sparkPeriod === "Past") return { chartSay: `Price over its last ${coin.sparkSpan}`, chartTrend: "flat" };
  const period = coin.sparkPeriod ?? "24h";
  const change = period === timeframe ? (c1.note ? null : c1) : period === "24h" ? dayChange : null;
  return {
    // The moves are spoken once, by the change cells (the hidden 24h one through the first cell), never by the chart.
    chartSay: `Price over ${movePeriod(row, period, nowMs)}`,
    chartTrend: period !== timeframe ? "flat" : change?.dir === "up" || change?.dir === "down" ? change.dir : undefined,
  };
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
  pop?: TradePop;
  /** Now, to tell a coin too young for the window from one nobody traded. */
  nowMs: number;
}>;

export function trendingRow(input: TrendingRowInput): DesktopTrendingRow {
  const { row, coin, rank, timeframe, figures, other, quickBuy, busy, pop, nowMs } = input;
  const day = timeframe === "24h" ? figures : other;
  const dayChange = changeView(windowMove(row, day, "24h", nowMs));
  const c1 = trendingChange(row, figures, timeframe, nowMs);
  const price = figures.priceUsd ? readableUsdPrice(figures.priceUsd) : null;
  return {
    coin,
    rank,
    sub: coin.age ? `${coin.symbol} · ${coin.age}` : coin.symbol,
    blast: row.launch_id !== null || row.presale_id !== null,
    price: price ? { text: price, say: priceParts(price).plain } : null,
    c1: showsGain(coin) ? gainChange(coin) : c1,
    c2: trendingChange(row, other, OTHER_WINDOW[timeframe], nowMs),
    ...chartOf(input, c1, dayChange),
    volume: figures.volume.text,
    volumeLabel: figures.volume.label,
    // The coin's pool, else its bonding curve from the live feed (`liquidityStat`).
    liquidity: coin.stats?.liq?.text ?? null,
    holders: figures.holders === null ? null : countText(figures.holders),
    trades: tradesView(row, figures, timeframe),
    quickBuy,
    busy,
    pop,
  };
}

export function rankedTrendingRow(row: RankedTrendingCoin, rank: number, nowMs: number): DesktopTrendingRow {
  const coin = rankedHomeCoinView(row, nowMs);
  const volume = coin.activity?.volume;
  const count = row.metrics.trades;
  const sides = row.metrics.trade_sides;
  const counted = coin.activity?.trades;
  return {
    coin,
    rank,
    sub: coin.symbol,
    blast: row.presale_id !== null,
    price: null,
    c1: null,
    c2: null,
    chartSay: "Price history unavailable",
    volume: volume?.text ?? null,
    volumeLabel: volume?.label,
    holders: null,
    trades: counted && count !== null ? {
      text: countText(count),
      buyPct: sides && count > 0 ? sides.buys / count * 100 : null,
      say: sides ? `${counted.label}. ${tradeSidesLabel(sides, row.window)}` : counted.label,
    } : null,
    quickBuy: null,
    detailsPending: true,
  };
}
