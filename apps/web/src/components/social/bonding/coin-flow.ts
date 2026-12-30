import type { Candle } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { changeBps } from "@blast/core/modules/social/prices/change.ts";
import { FLOW_WINDOWS, type FlowWindow } from "#web/components/blast-ui/blocks/coin/flow-windows.ts";
import { sumUsd } from "#web/components/launchpad/chart/chart-live-model.ts";
import type { LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import type { Pressure } from "./CoinPageParts.tsx";
import type { PressureTrade } from "./coin-market-facts.ts";
import type { Heard } from "./heard-trades.ts";
import type { DayCounts, RecentTrades } from "./listed-pressure.ts";

/**
 * One rule for every figure of the block: its counts, its dollars and its bar are of one set of trades with a known
 * start and end. A read is such a set, up to its checkpoint. It goes on to now only with every trade since, which the
 * stream must have said it gave (`Heard.from`). Without them it ends where it was counted, and the block says when.
 * Two sets never stand together, and a window without a whole one shows no figure.
 */

const MINUTE = 60_000;
const WINDOW_MS: Readonly<Record<FlowWindow, number>> = { "5m": 5 * MINUTE, "1h": 60 * MINUTE, "6h": 360 * MINUTE, "24h": 1_440 * MINUTE };

/** The two pages every viewer of a coin reads. Each holds its longest window, the open bucket and one to spare. */
export const FLOW_PAGES = {
  short: { interval: "1m", stepMs: MINUTE, limit: 62 },
  long: { interval: "5m", stepMs: 5 * MINUTE, limit: 290 },
} as const;
export type FlowPageName = keyof typeof FLOW_PAGES;
const PAGE_OF: Readonly<Record<FlowWindow, FlowPageName>> = { "5m": "short", "1h": "short", "6h": "long", "24h": "long" };

/** A set that ended this long ago no longer stands for any window. */
export const FLOW_SERVES_MS = 10 * MINUTE;

export type FlowPage = Readonly<{
  checkpoint: number;
  timestampMs: number;
  candles: readonly Pick<Candle, "bucketStart" | "close" | "buys" | "sells" | "volumeUsd">[];
}>;
type Following = Pick<Heard, "from"> & Readonly<{ trades: Iterable<readonly [string, PressureTrade]> }>;
type Sides = Readonly<{ buys: number; sells: number }>;
/** `upTo`: the set ended then, and what was traded since is not in it. */
export type FlowCounts = Sides & Readonly<{ upTo?: number }>;

/** Both edges of a window are known to half a bucket of its candles. */
export const edgeMs = (window: FlowWindow) => FLOW_PAGES[PAGE_OF[window]].stepMs / 2;

/** Whether every trade after `checkpoint` was heard. */
export const goesOn = ({ from }: Pick<Heard, "from">, checkpoint: number) => from !== null && from <= checkpoint;

type End = Readonly<{ endMs: number; since: readonly PressureTrade[]; upTo?: number }>;
/** Where a set counted at `checkpoint` ends, and the trades that bring it there. Null when that is too long ago for the window. */
function setEnd(window: FlowWindow, { checkpoint, timestampMs }: Pick<FlowPage, "checkpoint" | "timestampMs">, heard: Following, now: number): End | null {
  if (goesOn(heard, checkpoint)) {
    const since: PressureTrade[] = [];
    for (const [, trade] of heard.trades) if (trade.checkpoint > checkpoint) since.push(trade);
    return { endMs: now, since };
  }
  const age = now - timestampMs;
  if (age > Math.min(FLOW_SERVES_MS, WINDOW_MS[window] / 2)) return null;
  return { endMs: timestampMs, since: [], ...(age > edgeMs(window) && { upTo: timestampMs }) };
}

/** The bucket a window opens with, by whichever side of its start most of that bucket is on. Candles and trades alike begin there. */
export function windowStart(window: FlowWindow, endMs: number): number {
  const { stepMs } = FLOW_PAGES[PAGE_OF[window]];
  return (Math.floor((endMs - WINDOW_MS[window] - stepMs / 2) / stepMs) + 1) * stepMs;
}

/**
 * The page's buckets from `start`. `whole`: a page that is not full holds all the coin ever traded (a launch). Any other
 * record starts where we began to follow the pool, or where the page ends, so it must reach `start`. A page with no trade
 * at all is one that could not be filled, not a coin that never traded: the coin's own frame says that.
 */
function bucketsFrom(name: FlowPageName, { candles }: FlowPage, start: number, whole: boolean): FlowPage["candles"] | null {
  const [first] = candles;
  if (!first || (first.bucketStart > start && !(whole && candles.length < FLOW_PAGES[name].limit))) return null;
  return candles.filter(({ bucketStart }) => bucketStart >= start);
}

/** One window's buys and sells: the page's buckets inside it, then every trade the page had not counted yet. */
export function flowCounts(window: FlowWindow, page: FlowPage | null, heard: Following, now: number, whole: boolean): FlowCounts | null {
  const end = page && setEnd(window, page, heard, now);
  if (!end) return null;
  const start = windowStart(window, end.endMs);
  const buckets = bucketsFrom(PAGE_OF[window], page, start, whole);
  if (!buckets) return null;
  const added = end.since.filter(({ timestampMs }) => timestampMs >= start);
  const count = (side: "buy" | "sell") => added.filter((trade) => trade.side === side).length;
  return {
    buys: buckets.reduce((sum, { buys }) => sum + buys, count("buy")),
    sells: buckets.reduce((sum, { sells }) => sum + sells, count("sell")),
    ...(end.upTo !== undefined && { upTo: end.upTo }),
  };
}

/** Every window's counts from the two pages. */
export function flowOf(pages: Readonly<Record<FlowPageName, FlowPage | null | undefined>>, heard: Following, now: number, whole: boolean): Readonly<Record<FlowWindow, FlowCounts | null | undefined>> {
  return Object.fromEntries(FLOW_WINDOWS.map((window) => {
    const page = pages[PAGE_OF[window]];
    return [window, page === undefined ? undefined : flowCounts(window, page, heard, now, whole)];
  })) as Record<FlowWindow, FlowCounts | null | undefined>;
}

/** The day's volume up to the page's own time. Null for a page that does not reach a day back, or is too old. */
export function pageDay(page: FlowPage, now: number): Readonly<{ usd: string | null; partial: boolean }> | null {
  if (now - page.timestampMs > FLOW_SERVES_MS) return null;
  const buckets = bucketsFrom("long", page, windowStart("24h", page.timestampMs), false);
  if (!buckets) return null;
  const priced = buckets.flatMap(({ volumeUsd }) => volumeUsd ?? []);
  return { usd: priced.reduce<string | null>((sum, usd) => sum === null ? usd : sumUsd(sum, usd), null), partial: priced.length < buckets.length };
}

/**
 * The price's move over five minutes, against the last close from before them. The candles and the price are in the
 * pool's own coin, so a move of that coin's dollars is not in it. `shown` counts only from the page's checkpoint on.
 * Null for a coin with no price that long ago, and where the last price is not known.
 */
export function fiveMinuteMove(page: FlowPage | null, shown: Readonly<{ price: string; checkpoint: number }> | null, heard: Following, now: number): number | null {
  const end = page && setEnd("5m", page, heard, now);
  if (!end || end.upTo !== undefined) return null;
  const start = windowStart("5m", end.endMs);
  const before = page.candles.findLast(({ bucketStart }) => bucketStart < start);
  // A later trade from before the window would have left another close there.
  if (!before || end.since.some(({ timestampMs }) => timestampMs < start)) return null;
  const last = shown && shown.checkpoint >= page.checkpoint ? shown.price : end.since.length ? null : page.candles.at(-1)!.close;
  return last === null ? null : changeBps(last, before.close);
}

/** Whether a frame's five-minute move is still the last one: no trade was missed since, and a price from after those that were made moves it on. */
export function frameMoves(stats: LiveCoinStats, shown: Readonly<{ checkpoint: number }> | null, heard: Following, now: number): boolean {
  const end = setEnd("5m", { checkpoint: stats.checkpoint, timestampMs: stats.asOfMs }, heard, now);
  return end !== null && end.upTo === undefined && (end.since.length === 0 || (shown !== null && shown.checkpoint > stats.checkpoint));
}

/** The day's dollars, up to now or to when they were counted. */
export type DayPressure = Pressure & Readonly<{ upTo?: number }>;
export type FlowSides = Readonly<{ trades: Sides | null | undefined; pressure: Pressure | null; lastTrades?: number; upTo?: number }>;

/**
 * A frame's own window and the trades since. Only a curve's frame counts every trade, and only while what left the
 * window since is less than its edge is known to. Its dollars go when the two sides they say were traded are not the
 * counts' (trades without a price), and its wallets once a trade was added, which may be of a wallet it had.
 */
function frameSides(window: FlowWindow, stats: LiveCoinStats | null, heard: Following, now: number): FlowSides | null {
  if (stats?.lifecycle !== "live" || now - stats.asOfMs > edgeMs(window)) return null;
  const { buys, sells, boughtUsd, soldUsd, buyers, sellers } = stats.windows[window];
  if (buys === null || sells === null) return null;
  const since = setEnd(window, { checkpoint: stats.checkpoint, timestampMs: stats.asOfMs }, heard, now)!.since;
  const [bought, sold] = (["buy", "sell"] as const).map((side) => since.filter((trade) => trade.side === side)) as [PressureTrade[], PressureTrade[]];
  const trades = { buys: buys + bought.length, sells: sells + sold.length };
  if (boughtUsd === null || soldUsd === null || since.some(({ usd }) => usd === null)) return { trades, pressure: null };
  const add = (sum: string, side: readonly PressureTrade[]) => side.reduce((total, { usd }) => total + usd!, Number(sum));
  const dollars = { bought: add(boughtUsd, bought), sold: add(soldUsd, sold) };
  const agree = (trades.buys > 0) === (dollars.bought > 0) && (trades.sells > 0) === (dollars.sold > 0);
  return { trades, pressure: agree ? { ...dollars, buyers: bought.length ? null : buyers, sellers: sold.length ? null : sellers, unpriced: 0, window } : null };
}

/**
 * What stands on the two sides of a window, from the first of these that has a whole set: a fresh frame, which says all
 * of it at once; for the day, the dollars Home or a graduated coin's frame split (`day`); the candles' counts; the DEX's
 * own count of the day; and by their own name, a listed coin's last trades.
 */
export function flowSides({ window, counts, stats, heard, day, listed, now }: Readonly<{
  window: FlowWindow; counts: FlowCounts | null | undefined; stats: LiveCoinStats | null; heard: Following; day: DayPressure | null;
  listed: Readonly<{ day: DayCounts | null; recent: RecentTrades | null }> | null; now: number;
}>): FlowSides {
  const framed = frameSides(window, stats, heard, now);
  if (framed) return framed;
  if (window === "24h" && day) return { trades: null, pressure: day, upTo: day.upTo };
  if (counts || window !== "24h" || !listed) return { trades: counts, pressure: null, upTo: counts?.upTo };
  if (listed.day) {
    const { atMs, ...trades } = listed.day;
    return { trades, pressure: null, ...(now - atMs > edgeMs(window) && { upTo: atMs }) };
  }
  if (counts === undefined || !listed.recent) return { trades: counts, pressure: null };
  return { trades: listed.recent.trades, pressure: listed.recent.pressure, lastTrades: listed.recent.count };
}
