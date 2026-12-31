import { exactAtoms, exactDecimal, exactText, multiplyExact } from "@blast/core/lib/exact-amount.ts";
import type { Candle } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { changeBps } from "@blast/core/modules/social/prices/change.ts";
import { FLOW_WINDOWS, type FlowWindow } from "#web/components/blast-ui/blocks/coin/flow-windows.ts";
import { sumUsd } from "#web/components/launchpad/chart/chart-live-model.ts";
import type { LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import type { Pressure } from "./CoinPageParts.tsx";
import type { DayCounts, RecentTrades } from "./listed-pressure.ts";

/**
 * One rule for every figure of the block: a window shows one answer of the server as it is. Its counts, dollars, bar and
 * move are all of that answer, a figure the answer lacks is a dash, and nothing is added to it here. Of two answers the
 * one with the higher checkpoint stands. Once it is late the block says the time it was counted to.
 */

const MINUTE = 60_000;
const WINDOW_MS: Readonly<Record<FlowWindow, number>> = { "5m": 5 * MINUTE, "1h": 60 * MINUTE, "6h": 360 * MINUTE, "24h": 1_440 * MINUTE };

/** The two candle pages that every viewer of a coin reads. Each holds its longest window, the open bucket and one to spare. */
export const FLOW_PAGES = {
  short: { interval: "1m", stepMs: MINUTE, limit: 62, everyMs: 30_000, lateMs: MINUTE },
  long: { interval: "5m", stepMs: 5 * MINUTE, limit: 290, everyMs: 230_000, lateMs: 5 * MINUTE },
} as const;
export type FlowPageName = keyof typeof FLOW_PAGES;
const PAGE_OF: Readonly<Record<FlowWindow, FlowPageName>> = { "5m": "short", "1h": "short", "6h": "long", "24h": "long" };

/** An answer this old no longer stands for any window. */
export const FLOW_SERVES_MS = 10 * MINUTE;
const servesMs = (window: FlowWindow) => Math.min(FLOW_SERVES_MS, WINDOW_MS[window] / 2);

export type FlowPage = Readonly<{
  checkpoint: number;
  timestampMs: number;
  candles: readonly Pick<Candle, "bucketStart" | "close" | "buys" | "sells" | "volumeQuote" | "volumeUsd">[];
}>;
/** One window as one answer gives it; `upTo` once that answer is late. */
export type FlowSides = Readonly<{
  trades: Readonly<{ buys: number; sells: number }> | null | undefined; pressure: Pressure | null; move: number | null | undefined;
  lastTrades?: number; upTo?: number;
}>;
type Answer = Readonly<{ checkpoint: number; atMs: number; sides: FlowSides }>;
const READING: FlowSides = { trades: undefined, pressure: null, move: undefined };
const UNKNOWN: FlowSides = { trades: null, pressure: null, move: null };

/** The bucket a window opens with. As on the server, a trade that has left the window is never in it. */
export function windowStart(window: FlowWindow, endMs: number): number {
  const { stepMs } = FLOW_PAGES[PAGE_OF[window]];
  return Math.ceil((endMs - WINDOW_MS[window]) / stepMs) * stepMs;
}

/**
 * The page's buckets from `start`. `whole`: a page that is not full holds all the coin ever traded (a launch). Any other
 * record starts where Blast began to follow the pool, so it must reach `start`. A page with no trade at all is one that
 * could not be filled, not a coin that never traded.
 */
function bucketsFrom(name: FlowPageName, { candles }: FlowPage, start: number, whole: boolean): FlowPage["candles"] | null {
  const [first] = candles;
  if (!first || (first.bucketStart > start && !(whole && candles.length < FLOW_PAGES[name].limit))) return null;
  return candles.filter(({ bucketStart }) => bucketStart >= start);
}

/**
 * The move between two closes in dollars, each at the quote coin's own rate in its bucket (its dollars over its volume).
 * The server prices a trade by the last feed update before it, so a bucket has the dollars of its trades or has none.
 */
function closesMove(last: FlowPage["candles"][number], before: FlowPage["candles"][number]): number | null {
  if (last === before) return 0;
  const side = (one: typeof last, other: typeof last) => {
    const [close, usd, volume] = [exactDecimal(one.close), exactDecimal(one.volumeUsd), exactAtoms(other.volumeQuote, 0)];
    // Dollars of zero are no price.
    return close && usd?.n && volume?.n ? exactText(multiplyExact(multiplyExact(close, usd), volume)) : null;
  };
  return changeBps(side(last, before), side(before, last));
}

function pageAnswer(window: FlowWindow, page: FlowPage | null | undefined, whole: boolean): Answer | null {
  if (!page) return null;
  const start = windowStart(window, page.timestampMs);
  const buckets = bucketsFrom(PAGE_OF[window], page, start, whole);
  if (!buckets) return null;
  const before = page.candles.findLast(({ bucketStart }) => bucketStart < start);
  return {
    checkpoint: page.checkpoint, atMs: page.timestampMs,
    sides: {
      trades: { buys: buckets.reduce((sum, { buys }) => sum + buys, 0), sells: buckets.reduce((sum, { sells }) => sum + sells, 0) },
      pressure: null, move: before ? closesMove(page.candles.at(-1)!, before) : null,
    },
  };
}

/**
 * A launch's stream message: the server's own windows over every pool of the coin, in dollars of one rate. A side that
 * traded for $0 has no price. Its wallets are the curve's alone, so after graduation it names none.
 */
function frameAnswer(window: FlowWindow, stats: LiveCoinStats | null): Answer | null {
  if (!stats) return null;
  const { buys, sells, boughtUsd, soldUsd, buyers, sellers, changeBps: move } = stats.windows[window];
  if (buys === null || sells === null) return null;
  const [bought, sold] = [Number(boughtUsd), Number(soldUsd)];
  const priced = boughtUsd !== null && soldUsd !== null && (buys > 0) === (bought > 0) && (sells > 0) === (sold > 0);
  const wallets = stats.lifecycle === "live" ? { buyers, sellers } : { buyers: null, sellers: null };
  return {
    checkpoint: stats.checkpoint, atMs: stats.asOfMs,
    sides: { trades: { buys, sells }, pressure: priced ? { bought, sold, ...wallets, unpriced: 0, window } : null, move },
  };
}

/** What a listed coin has for a day that its candles do not cover: the DEXes' own count, or its last trades by name. */
export type ListedDay = Readonly<{ day: DayCounts | null; recent: RecentTrades | null }>;

function listedSides({ day, recent }: ListedDay, now: number): FlowSides {
  if (day && now - day.atMs <= servesMs("24h")) return standing("24h", { checkpoint: day.checkpoint, atMs: day.atMs, sides: { ...UNKNOWN, trades: day.trades } }, now);
  return recent ? { trades: recent.trades, pressure: recent.pressure, move: null, lastTrades: recent.count } : UNKNOWN;
}

function standing(window: FlowWindow, { atMs, sides }: Answer, now: number): FlowSides {
  const age = now - atMs;
  if (age > servesMs(window)) return UNKNOWN;
  return age > FLOW_PAGES[PAGE_OF[window]].lateMs ? { ...sides, upTo: atMs } : sides;
}

/** Every window from its newest answer. `listed`: null for a launch, whose record is its whole life. */
export function flowOf({ pages, stats, listed, now }: Readonly<{
  /** Undefined while the page is read. */
  pages: Readonly<Record<FlowPageName, FlowPage | null | undefined>>; stats: LiveCoinStats | null; listed: ListedDay | null; now: number;
}>): Readonly<Record<FlowWindow, FlowSides>> {
  return Object.fromEntries(FLOW_WINDOWS.map((window): [FlowWindow, FlowSides] => {
    const page = pages[PAGE_OF[window]];
    const [paged, framed] = [pageAnswer(window, page, listed === null), frameAnswer(window, stats)];
    const newest = paged && framed ? (paged.checkpoint > framed.checkpoint ? paged : framed) : paged ?? framed;
    const sides = newest ? standing(window, newest, now) : UNKNOWN;
    if (sides !== UNKNOWN) return [window, sides];
    if (page === undefined) return [window, READING];
    return [window, window === "24h" && listed ? listedSides(listed, now) : UNKNOWN];
  })) as Record<FlowWindow, FlowSides>;
}

/** The day's volume up to the page's own time. Null for a page that does not reach a day back, or is too old. */
export function pageDay(page: FlowPage, now: number): Readonly<{ usd: string | null; partial: boolean }> | null {
  if (now - page.timestampMs > FLOW_SERVES_MS) return null;
  const buckets = bucketsFrom("long", page, windowStart("24h", page.timestampMs), false);
  if (!buckets) return null;
  const priced = buckets.flatMap(({ volumeUsd }) => volumeUsd ?? []);
  return { usd: priced.reduce<string | null>((sum, usd) => sum === null ? usd : sumUsd(sum, usd), null), partial: priced.length < buckets.length };
}
