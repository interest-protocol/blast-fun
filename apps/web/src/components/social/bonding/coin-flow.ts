import type { Candle } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { changeBps } from "@blast/core/modules/social/prices/change.ts";
import { FLOW_WINDOWS, type FlowWindow } from "#web/components/blast-ui/blocks/coin/flow-windows.ts";
import { sumUsd } from "#web/components/launchpad/chart/chart-live-model.ts";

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
/** What a window's page and the trades since come to. `usd` and `partial` are of the page alone. */
export type FlowCounts = Readonly<{ buys: number; sells: number; usd: string | null; partial: boolean }>;

const serves = (page: FlowPage | null | undefined, now: number): page is FlowPage => page != null && now - page.timestampMs <= FLOW_SERVES_MS;

/**
 * One window's buys and sells: the page's buckets inside it, then every streamed trade the page had not counted yet.
 * The clock moves the window, so a bucket leaves it without a read. A bucket on the left edge belongs to the side most
 * of it is on. `whole`: the page is all the coin ever traded (a launch); a listed coin's record starts when we began to
 * follow its pool, so a page that does not reach the window's start cannot stand for it.
 */
export function flowCounts(window: FlowWindow, page: FlowPage | null | undefined, trades: Iterable<FlowTrade>, now: number, whole: boolean): FlowCounts | null {
  if (!serves(page, now)) return null;
  const from = now - WINDOW_MS[window];
  const { stepMs } = FLOW_PAGES[PAGE_OF[window]];
  const first = page.candles[0];
  if (!whole && (!first || first.bucketStart > from)) return null;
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
 * pool's own coin, so a move of that coin's dollars is not in it. Null for a coin with no price that long ago.
 */
export function fiveMinuteMove(page: FlowPage | null | undefined, price: string | null, now: number): number | null {
  if (!serves(page, now)) return null;
  const from = now - WINDOW_MS["5m"];
  const before = page.candles.findLast(({ bucketStart }) => bucketStart + FLOW_PAGES.short.stepMs <= from);
  return before ? changeBps(price ?? page.candles.at(-1)!.close, before.close) : null;
}

/** Every window's counts from the two pages. */
export function flowOf(pages: Readonly<Record<FlowPageName, FlowPage | null | undefined>>, trades: Iterable<FlowTrade>, now: number, whole: boolean): Readonly<Record<FlowWindow, FlowCounts | null | undefined>> {
  const held = [...trades];
  return Object.fromEntries(FLOW_WINDOWS.map((window) => {
    const page = pages[PAGE_OF[window]];
    return [window, page === undefined ? undefined : flowCounts(window, page, held, now, whole)];
  })) as Record<FlowWindow, FlowCounts | null | undefined>;
}
