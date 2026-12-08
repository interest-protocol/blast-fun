/*
 * Trending's table rows from the Home read and its live figures.
 */
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { shortQty } from "@blast/core/lib/format.ts";
import type { DesktopCoin, QuickBuySetting, TradePop } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import type { DesktopTrendingRow, TrendingChange, TrendingColumn } from "#web/components/blast-ui/blocks/home/desktop/DesktopTrending.tsx";
import { NO_FIGURE } from "#web/components/blast-ui/kit/Figures.tsx";
import { priceParts } from "#web/components/blast-ui/kit/Price.tsx";
import { readableUsdPrice } from "#web/lib/market-format.ts";

import type { LiveFigures, TrendingWindow } from "../app-home-model";
import { changeView, currentPoolLiquidity, dexTradeSidesLabel, isNewInWindow, marketCapOf, rankedHomeCoinView, SPOKEN_WINDOW, tapeTradesLabel, windowHasTrades } from "../home-coin-view";
import type { RankedTrendingCoin } from "../use-trending-page.ts";

/** The other timeframe: the table's second change column. */
export const OTHER_WINDOW: Readonly<Record<TrendingWindow, TrendingWindow>> = { "1h": "24h", "24h": "1h" };

/** A price comparison may be missing even when this coin traded during the displayed window. */
function windowMove(row: AppHomeCoin, figures: LiveFigures, window: TrendingWindow, nowMs: number): number | null {
  return figures.changeWindow === window && windowHasTrades(row, figures, window, nowMs) === true ? figures.changeBps : null;
}

export function trendingChange(row: AppHomeCoin, figures: LiveFigures, window: TrendingWindow, nowMs: number): TrendingChange {
  const period = SPOKEN_WINDOW[window];
  const view = changeView(windowMove(row, figures, window, nowMs));
  if (view) {
    const figure = view.text.replace(/^[+−-]/, "");
    return { ...view, say: `${view.dir === "flat" ? figure : `${view.dir} ${figure}`} over ${period}` };
  }
  if (isNewInWindow(row.launched_ms, nowMs, window)) {
    return { text: "New", dir: "flat", say: `New: less than ${period} old`, note: `Launched less than ${period} ago` };
  }
  const note = windowHasTrades(row, figures, window, nowMs) === false
    ? `No trades in the last ${period}`
    : `Price comparison over the last ${period} unavailable`;
  return { text: NO_FIGURE, dir: "flat", say: note, note };
}

/** A count the way the board writes it: grouped to 9,999 ("1,184"), then short ("18.4K", "2.1M"). */
export function countText(value: number): string {
  return value < 10_000 ? value.toLocaleString("en-US") : shortQty(value);
}

/** Activity events give the scoped tape count when the physical swap count is unknown. */
function trackedTrades(row: AppHomeCoin, window: TrendingWindow): number | null {
  const { events, backers, claimers } = row.activity;
  return row.activity.window === window && events > 0 && backers === 0 && claimers === 0 ? events : null;
}

function tradesView(row: AppHomeCoin, figures: LiveFigures, timeframe: TrendingWindow): DesktopTrendingRow["trades"] {
  const tape = figures.tapeTrades;
  const total = tape ? tape.buys + tape.sells : null;
  const period = SPOKEN_WINDOW[timeframe];
  const tapeLabel = tape ? tapeTradesLabel(tape, timeframe) : null;
  const buyPct = tape && total ? tape.buys / total * 100 : null;
  if (figures.dexTrades !== null) {
    const count = countText(figures.dexTrades);
    const dexLabel = `${figures.dexTrades.toLocaleString("en-US")} Cetus and Bluefin swaps in the last ${period}`;
    const sides = figures.dexTradeSides;
    const label = sides ? dexTradeSidesLabel(sides, timeframe) : tapeLabel;
    return {
      text: `${count} DEX`, buyPct: sides && figures.dexTrades > 0 ? sides.buys / figures.dexTrades * 100 : null,
      say: label ? `${dexLabel}. ${label}` : dexLabel,
    };
  }
  if (total !== null && tapeLabel) return { text: countText(total), buyPct, say: tapeLabel };
  const trades = trackedTrades(row, timeframe);
  if (trades === null) return null;
  return { text: countText(trades), buyPct: null, say: `${trades.toLocaleString("en-US")} tracked trades in the last ${period}` };
}

/**
 * The line's colour and words follow the period it really covers: the timeframe's change when the
 * line spans the timeframe; drawn neutral when it is the day line beside a shorter timeframe, as
 * on Home's rows, since the 24h column it matches can be hidden at narrow widths; its own shape when live.
 */
function chartOf(coin: DesktopCoin, timeframe: TrendingWindow, c1: TrendingChange, dayChange: ReturnType<typeof changeView>): Pick<DesktopTrendingRow, "chartSay" | "chartTrend"> {
  if (coin.sparkPeriod === "Live") return { chartSay: "Live price", chartTrend: undefined };
  const period = coin.sparkPeriod ?? "24h";
  const change = period === timeframe ? (c1.note ? null : c1) : period === "24h" ? dayChange : null;
  const spoken = SPOKEN_WINDOW[period];
  return {
    // Spoken as "up 5%", not "−5%": some screen readers skip the minus sign.
    chartSay: change ? `Price ${change.dir === "flat" ? change.text : `${change.dir} ${change.text.replace(/^[+\u2212-]/, "")}`} over ${spoken}` : `Price over ${spoken}`,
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

export function trendingRow({ row, coin, rank, timeframe, figures, other, quickBuy, busy, pop, nowMs }: TrendingRowInput): DesktopTrendingRow {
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
    c1,
    c2: trendingChange(row, other, OTHER_WINDOW[timeframe], nowMs),
    ...chartOf(coin, timeframe, c1, dayChange),
    volume: figures.volume.text,
    volumeLabel: figures.volume.label,
    liquidity: coin.activity?.liquidity?.text ?? null,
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
  const dex = coin.activity?.dexSwaps;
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
    trades: dex && count !== null ? {
      text: `${countText(count)} DEX`,
      buyPct: sides && count > 0 ? sides.buys / count * 100 : null,
      say: sides ? `${dex.label}. ${dexTradeSidesLabel(sides, row.window)}` : dex.label,
    } : null,
    quickBuy: null,
    detailsPending: true,
  };
}

export function rankedTrendingFigure({ metrics }: RankedTrendingCoin, key: string): number | null {
  if (key === "tx") return metrics.trades;
  return key === "vol" && metrics.volume_usd !== null ? Number(metrics.volume_usd) : null;
}

/** A row's figure for a header sort; null sorts last. */
export function trendingFigure(row: AppHomeCoin, timeframe: TrendingWindow, figures: LiveFigures, other: LiveFigures, key: TrendingColumn | string, nowMs: number): number | null {
  const number = (text: string | null) => (text === null ? null : Number(text));
  switch (key) {
    case "price": return number(figures.priceUsd);
    case "c1": return windowMove(row, figures, timeframe, nowMs);
    case "c2": return windowMove(row, other, OTHER_WINDOW[timeframe], nowMs);
    case "vol": return number(figures.volume.usd);
    case "liq": return number(currentPoolLiquidity(row)?.usd ?? null);
    case "mc": return number(marketCapOf(row, figures));
    case "hold": return figures.holders;
    case "tx": return figures.dexTrades ?? (figures.tapeTrades ? figures.tapeTrades.buys + figures.tapeTrades.sells : trackedTrades(row, timeframe));
    default: return null;
  }
}
