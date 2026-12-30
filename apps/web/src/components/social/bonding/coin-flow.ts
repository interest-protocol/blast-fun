import type { Candle } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { changeBps } from "@blast/core/modules/social/prices/change.ts";
import { FLOW_WINDOWS, type FlowWindow } from "#web/components/blast-ui/blocks/coin/flow-windows.ts";
import { sumUsd } from "#web/components/launchpad/chart/chart-live-model.ts";
import type { LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import type { Pressure } from "./CoinPageParts.tsx";
import { PRESSURE_SERVES_MS } from "./coin-market-facts.ts";
import type { RecentTrades, TradeCounts } from "./listed-pressure.ts";

const MINUTE = 60_000;
const WINDOW_MS: Readonly<Record<FlowWindow, number>> = { "5m": 5 * MINUTE, "1h": 60 * MINUTE, "6h": 360 * MINUTE, "24h": 1_440 * MINUTE };

/** The two pages every viewer of a coin reads. Each holds its longest window, the open bucket and one to spare. */
export const FLOW_PAGES = {
  short: { interval: "1m", stepMs: MINUTE, limit: 62 },
  long: { interval: "5m", stepMs: 5 * MINUTE, limit: 290 },
} as const;
export type FlowPageName = keyof typeof FLOW_PAGES;
const PAGE_OF: Readonly<Record<FlowWindow, FlowPageName>> = { "5m": "short", "1h": "short", "6h": "long", "24h": "long" };

/** A page this old no longer stands for a window that ends now: the trades on the stream may have gaps since. */
export const FLOW_SERVES_MS = 10 * MINUTE;

export type FlowPage = Readonly<{
  checkpoint: number;
  timestampMs: number;
  candles: readonly Pick<Candle, "bucketStart" | "close" | "buys" | "sells" | "volumeUsd">[];
}>;
export type FlowTrade = Readonly<{ checkpoint: number; timestampMs: number; side: "buy" | "sell" }>;
/** Times this device could not hear the coin's trades. `to` is null while it still cannot; `from` is null for before it first could. */
export type Unheard = Readonly<{ from: number | null; to: number | null }>;
/** What a window's page and the trades since come to. `usd` and `partial` are of the page alone. */
export type FlowCounts = Readonly<{ buys: number; sells: number; usd: string | null; partial: boolean }>;

const serves = (page: FlowPage | null | undefined, now: number): page is FlowPage => page != null && now - page.timestampMs <= FLOW_SERVES_MS;

/** How long after `sinceMs` the trades went unheard, up to `now`. */
export function unheardMs(unheard: readonly Unheard[], sinceMs: number, now: number): number {
  return unheard.reduce((sum, { from, to }) => sum + Math.max(0, Math.min(to ?? now, now) - Math.max(from ?? sinceMs, sinceMs)), 0);
}

/** The most of a window that may be missing before its count is no longer known: a tenth of it, never more than a page serves. */
const missable = (window: FlowWindow) => Math.min(WINDOW_MS[window] / 10, FLOW_SERVES_MS);

/** Whether the page and what was heard since still make up the window. A gap that is too long would read as trades that never happened. */
export function flowCovers(window: FlowWindow, page: FlowPage | null | undefined, unheard: readonly Unheard[], now: number): page is FlowPage {
  return serves(page, now) && page.candles.length > 0 && unheardMs(unheard, page.timestampMs, now) <= missable(window);
}

/**
 * One window's buys and sells: the page's buckets inside it, then every streamed trade the page had not counted yet.
 * The clock moves the window, so a bucket leaves it without a read. A bucket on the left edge belongs to the side most
 * of it is on. `whole`: the page is all the coin ever traded (a launch); a listed coin's record starts when we began to
 * follow its pool, so a page that does not reach the window's start cannot stand for it. A page with no trade at all is one that could not
 * be filled, not a coin that never traded: the coin's own frame says that.
 */
export function flowCounts(window: FlowWindow, page: FlowPage | null | undefined, trades: Iterable<FlowTrade>, now: number, whole: boolean, unheard: readonly Unheard[] = []): FlowCounts | null {
  if (!flowCovers(window, page, unheard, now)) return null;
  const from = now - WINDOW_MS[window];
  const { stepMs } = FLOW_PAGES[PAGE_OF[window]];
  if (!whole && page.candles[0]!.bucketStart > from) return null;
  let buys = 0;
  let sells = 0;
  let usd: string | null = null;
  let partial = false;
  for (const candle of page.candles) {
    if (candle.bucketStart <= from - stepMs / 2) continue;
    buys += candle.buys;
    sells += candle.sells;
    if (candle.volumeUsd === null) partial = true;
    else usd = sumUsd(usd ?? "0", candle.volumeUsd);
  }
  for (const trade of trades) {
    if (trade.checkpoint <= page.checkpoint || trade.timestampMs < from) continue;
    if (trade.side === "buy") buys += 1;
    else sells += 1;
  }
  return { buys, sells, usd, partial };
}

/**
 * The price's move over five minutes, against the last close from before them. The candles and the price are in the
 * pool's own coin, so a move of that coin's dollars is not in it. Null for a coin with no price that long ago, and while
 * trades go unheard: the last close would then read as a price that did not move.
 */
export function fiveMinuteMove(page: FlowPage | null | undefined, price: string | null, now: number, unheard: readonly Unheard[] = []): number | null {
  if (!flowCovers("5m", page, unheard, now)) return null;
  const from = now - WINDOW_MS["5m"];
  const before = page.candles.findLast(({ bucketStart }) => bucketStart + FLOW_PAGES.short.stepMs <= from);
  return before ? changeBps(price ?? page.candles.at(-1)!.close, before.close) : null;
}

/** Every window's counts from the two pages. */
export function flowOf(pages: Readonly<Record<FlowPageName, FlowPage | null | undefined>>, trades: Iterable<FlowTrade>, now: number, whole: boolean, unheard: readonly Unheard[] = []): Readonly<Record<FlowWindow, FlowCounts | null | undefined>> {
  const held = [...trades];
  return Object.fromEntries(FLOW_WINDOWS.map((window) => {
    const page = pages[PAGE_OF[window]];
    return [window, page === undefined ? undefined : flowCounts(window, page, held, now, whole, unheard)];
  })) as Record<FlowWindow, FlowCounts | null | undefined>;
}

type Sides = Readonly<{ buys: number; sells: number }>;

/** Dollars from one place may stand beside counts from another only while both say the same sides traded. */
export function sidesAgree(trades: Sides, dollars: Pick<Pressure, "bought" | "sold">): boolean {
  return (trades.buys > 0) === (dollars.bought > 0) && (trades.sells > 0) === (dollars.sold > 0);
}

export type FlowSides = Readonly<{ trades: Sides | null | undefined; pressure: Pressure | null; lastTrades?: number }>;

/** A frame's own window: its counts, dollars and wallets are of one moment. Only a curve's frame counts every trade, and only while it is fresh for the window. */
function frameSides(window: FlowWindow, stats: LiveCoinStats | null, now: number): FlowSides | null {
  if (stats?.lifecycle !== "live" || now - stats.asOfMs > Math.min(missable(window), PRESSURE_SERVES_MS)) return null;
  const { buys, sells, boughtUsd, soldUsd, buyers, sellers } = stats.windows[window];
  if (buys === null || sells === null) return null;
  const dollars = boughtUsd === null || soldUsd === null ? null : { bought: Number(boughtUsd), sold: Number(soldUsd), buyers, sellers, unpriced: 0, window };
  return { trades: { buys, sells }, pressure: dollars && sidesAgree({ buys, sells }, dollars) ? dollars : null };
}

/**
 * What stands on the two sides of a window. A fresh frame says all of it at once. Otherwise the counts are the candles',
 * and only the day has dollars (`day`, from the page's own reads and trades). Without counts, those dollars stand alone,
 * and a listed coin nobody counted shows its last trades, by their own name.
 */
export function flowSides({ window, counts, stats, day, listed, now }: Readonly<{
  window: FlowWindow; counts: FlowCounts | null | undefined; stats: LiveCoinStats | null; day: Pressure | null;
  listed: Readonly<{ day: TradeCounts | null; recent: RecentTrades | null }> | null; now: number;
}>): FlowSides {
  const framed = frameSides(window, stats, now);
  if (framed) return framed;
  if (window !== "24h") return { trades: counts, pressure: null };
  const trades = counts ?? listed?.day ?? counts;
  if (trades) return { trades, pressure: day && sidesAgree(trades, day) ? day : null };
  if (day || trades === undefined || !listed?.recent) return { trades, pressure: day };
  return { trades: listed.recent.trades, pressure: listed.recent.pressure, lastTrades: listed.recent.count };
}
