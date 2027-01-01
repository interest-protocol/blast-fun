import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";
import {
  APP_PERP_CANDLES, APP_PERP_LINE_POINTS, APP_PERP_VENUES, appPerpMarketSchema, type AppPerpCandle, type AppPerpCandleInterval, type AppPerpLines, type AppPerpMarket, type AppPerpRefusal, type AppPerpVenue,
} from "@blast/core/modules/social/contracts/app-perps.ts";

import { outlivingRequest } from "../../../../lib/request-work.ts";
import { createReadCache, type SharedPublicRead } from "../../read-cache.ts";
import { decimalText, usdText } from "../amounts.ts";
import type { AftermathApi, DayStats } from "./aftermath/api.ts";
import { LISTED_MARKETS, type MarketOnChain } from "@blast/core/modules/perps/aftermath/chain.ts";
import { marketKey, plain } from "./aftermath/market-lists.ts";
import { abs, BILLIONTH, hourlyFunding, largestNew, leverageOf, markPrice, times } from "@blast/core/modules/perps/aftermath/numbers.ts";
import type { OpenPositions } from "./aftermath/open-positions.ts";
import { atomsUp, costText, dollarsText, priceText } from "./aftermath/text.ts";
import type { ParchmentApi } from "./parchment/api.ts";
import { MARKETS } from "./parchment/contracts.ts";
import type { MarketFacts } from "./parchment/market-facts.ts";
import { background } from "./background.ts";
import { inTurns, isResting, patience, restAfterFailure, sharedVenueRead, VENUE_WAITERS } from "./venue-limits.ts";

/** The markets of both venues as the app shows them. They are the same for everybody, so one read serves all who look. */

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const LIST_MS = SECOND;
/** The last list serves this long while a slow venue is asked again. */
const LIST_STALE_MS = 10 * SECOND;
const STATS_MS = 30 * SECOND;
/** The first list waits this long for them: the app orders its rows by them. */
const STATS_WAIT_MS = 1_500;
/** Older numbers of the day are nobody's. */
const STATS_MOST_MS = 5 * MINUTE;
const PICTURES_MS = 60 * MINUTE;
/** A market keeps a field for everyone who ever traded there, so counting is a large read. */
const COUNTS_MS = 5 * MINUTE;
const COUNTS_MOST_MS = 60 * MINUTE;
const LINES_MS = MINUTE;
const LINES_STALE_MS = 10 * MINUTE;
/** The lines need a chart of every market. */
const LINES_AT_ONCE = 8;
/** A venue that failed isn't asked for the same again for this long. */
const REST_MS = 2 * SECOND;
const CHART_MS = 10 * SECOND;
const TAIL_MS = 3 * SECOND;
/** While candles are read again, the last ones serve this long. */
const CANDLES_STALE_MS = 10 * SECOND;
/** The price of an open market doesn't wait longer for its candles. */
const TAIL_WAIT_MS = 250;
/** Nobody waits longer for a slow venue. */
const CHART_WAIT_MS = 1_500;
/** The other venue is there already, so the list doesn't wait long for a slow one. */
const VENUE_WAIT_MS = SECOND;
const LINES_WAIT_MS = 3 * SECOND;
export const TAIL_CANDLES = 60;
const CHARTS = 200;

const STEP_MS: Readonly<Record<AppPerpCandleInterval, number>> = { "1m": MINUTE, "5m": 5 * MINUTE, "15m": 15 * MINUTE, "1h": 60 * MINUTE, "4h": 240 * MINUTE, "1d": 1_440 * MINUTE };
const LINE_STEP: AppPerpCandleInterval = "15m";

const COINS = MARKETS.filter(({ category }) => category === "crypto").map(({ objectId }) => objectId);
const parchmentKey = (marketId: string) => `parchment:${marketId}`;
/** Only a market of the app's own list reaches a venue. */
const LISTED = new Map<string, Readonly<{ venue: AppPerpVenue; id: string }>>([
  ...LISTED_MARKETS.map((id) => [marketKey(id), { venue: "aftermath", id }] as const),
  ...COINS.map((id) => [parchmentKey(id), { venue: "parchment", id }] as const),
]);

/** What new positions may do now. The rest of the settings is checked with the price. */
export type PerpsMarketSettings = Readonly<{ aftermathOpen: boolean; parchmentOpen: boolean; maxLeverage: number | null }>;
export type PerpsMarketsDependencies = Readonly<{
  state: Readonly<{ markets: () => Promise<readonly MarketOnChain[]> }>;
  api: Pick<AftermathApi, "dayStats" | "pictures" | "candles">;
  openPositions: (marketId: string) => Promise<OpenPositions>;
  parchment: Pick<ParchmentApi, "candles"> & Readonly<{ markets: () => Promise<readonly MarketFacts[]> }>;
  settings: () => PerpsMarketSettings;
  /** The tier that all servers share, for candles. Without it each process reads its own. */
  shared?: SharedPublicRead;
  now?: () => number;
}>;
type Facts = Readonly<{ extras: Extras; own: readonly MarketOnChain[] | null; other: readonly MarketFacts[] | null }>;
/** Candles, and when the venue was asked for them. */
export type TimedCandles = Readonly<{ candles: readonly AppPerpCandle[]; readAtMs: number }>;
type List = Readonly<{ markets: readonly AppPerpMarket[]; missing: readonly AppPerpVenue[] }>;
/** `readAtMs`: when the older of the venues in it was asked. Null without any. */
type TimedList = List & Readonly<{ readAtMs: number | null }>;
type Counted = OpenPositions & Readonly<{ atMs: number }>;

/** What one market shows. A number that makes no sense takes out that market, and not the list. */
function orNone(symbol: string, view: () => AppPerpMarket): AppPerpMarket[] {
  try {
    return [appPerpMarketSchema.parse(view())];
  } catch (error) {
    observeMetric("app_perps.market_unreadable", { symbol, cause: errorLabel(error) });
    return [];
  }
}

const shareOf = (counts: OpenPositions | null) => (counts && counts.longs + counts.shorts > 0 ? Math.round((counts.longs * 10_000) / (counts.longs + counts.shorts)) : null);
const countsView = (counts: Counted | null) => ({
  longs_share_bps: shareOf(counts), longs_count: counts?.longs ?? null, shorts_count: counts?.shorts ?? null, longs_count_of: "open_positions" as const, longs_at_ms: counts?.atMs ?? null,
});
function fundingText(perHour: bigint): string {
  // Ten thousandths of a basis point.
  const text = decimalText(abs(perHour) / 10n ** 10n, 4);
  return perHour < 0n && text !== "0" ? `-${text}` : text;
}
/** Our own limit can be under what the market starts with. Then nobody can open there. */
function leverageView(least: number, most: number, limit: number | null) {
  const top = limit === null ? most : Math.min(most, limit);
  return { fits: top >= least, view: { min_leverage: least, max_leverage: Math.max(least, top) } };
}
const firstOf = (checks: readonly (readonly [boolean, AppPerpRefusal["code"]])[]): AppPerpRefusal | null => {
  const found = checks.find(([refuses]) => refuses);
  return found ? { code: found[1] } : null;
};

type Extras = Readonly<{ stats: ReadonlyMap<string, DayStats> | null; pictures: ReadonlyMap<string, string> | null; counts: ReadonlyMap<string, Counted> | null }>;

function aftermathView(market: MarketOnChain, { stats, pictures, counts }: Extras, { aftermathOpen, maxLeverage }: PerpsMarketSettings, nowMs: number): AppPerpMarket {
  const { marketId, symbol, name, index, money, bestBid, bestAsk } = market;
  const [day, counted] = [stats?.get(marketId), counts?.get(marketId)];
  const mark = markPrice(market, nowMs);
  const leverage = leverageView(1, leverageOf(market.initialRatio), maxLeverage);
  const stale = [index, money].some(({ atMs, goodForMs }) => nowMs - atMs > goodForMs);
  const trades = market.paused === 0;
  const largest = dollarsText(times(largestNew(market, 0n) * BILLIONTH, mark));
  const refusal = firstOf([
    [!aftermathOpen, "perps_off"], [!trades, "market_closed"], [market.openInterest >= market.mostOpenInterest, "market_full"], [stale, "price_stale"], [!leverage.fits, "perps_leverage"],
  ]);
  return {
    market_id: marketKey(marketId), venue: "aftermath", symbol, name, logo_url: pictures?.get(marketId) ?? null, category: "crypto",
    // The middle of the order book, as in the candles.
    price_usd: priceText(bestBid === null || bestAsk === null ? index.price : ((bestBid + bestAsk) / 2n) * BILLIONTH), mark_price_usd: priceText(mark), price_at_ms: index.atMs, stale,
    change_24h_bps: day ? Math.round(day.priceChangePercentage * 10_000) : null, volume_24h_usd: day ? day.volumeUsd.toFixed(2) : null,
    open_interest_usd: dollarsText(times(market.openInterest, mark)), ...countsView(counted && nowMs - counted.atMs <= COUNTS_MOST_MS ? counted : null),
    ...leverage.view, min_size_usd: costText(atomsUp(market.leastOrderUsd)), maintenance_bps: decimalText(market.maintenanceRatio, 14), max_size_usd: { long: largest, short: largest }, win_limit: null, funding_bps_hour: fundingText(hourlyFunding(market)), venue_fee_bps: decimalText(market.takerFee, 14),
    status: trades ? "open" : "paused", closes_at_ms: null, force_close: false,
    can_open: refusal === null, can_close: trades, can_increase: refusal === null, can_add_margin: trades, can_close_part: trades, refusal,
  };
}

/** Every market of Parchment carries the same limit, so one that makes no sense must not take them all out. */
function winLimitView(limit: MarketFacts["winLimit"]): AppPerpMarket["win_limit"] {
  const read = appPerpMarketSchema.shape.win_limit.safeParse(limit && { usd: usdText(limit.most), steps: limit.steps });
  if (!read.success) observeMetric("app_perps.market_unreadable", { symbol: "win_limit", cause: errorLabel(read.error) });
  return read.data ?? null;
}

function parchmentView(facts: MarketFacts, logo: string | null, { parchmentOpen, maxLeverage }: PerpsMarketSettings, nowMs: number): AppPerpMarket {
  const { market, status, longsCount: longs, shortsCount: shorts, countedAtMs } = facts;
  const stale = facts.priceGoodUntilMs === null || nowMs > facts.priceGoodUntilMs;
  const leverage = leverageView(facts.minLeverage, facts.maxLeverage, maxLeverage);
  const refusal = firstOf([[!parchmentOpen, "perps_off"], [status !== "open", "market_closed"], [stale, "price_stale"], [!leverage.fits, "perps_leverage"]]);
  const closes = status === "open" || status === "close_only";
  return {
    market_id: parchmentKey(market.objectId), venue: "parchment", symbol: market.symbol, name: facts.name, logo_url: logo, category: "crypto",
    price_usd: facts.priceWad === null ? null : priceText(facts.priceWad), mark_price_usd: null, price_at_ms: facts.priceAtMs, stale,
    change_24h_bps: stale ? null : facts.change24hBps, volume_24h_usd: facts.volume24h === null ? null : usdText(facts.volume24h), open_interest_usd: usdText(facts.openInterest),
    ...countsView(longs === null || shorts === null || countedAtMs === null ? null : { longs, shorts, atMs: countedAtMs }),
    ...leverage.view, min_size_usd: costText(facts.minSize), maintenance_bps: null, max_size_usd: { long: usdText(facts.mostNew.long), short: usdText(facts.mostNew.short) },
    win_limit: winLimitView(facts.winLimit), funding_bps_hour: null, venue_fee_bps: String(facts.winFeeBps),
    status, closes_at_ms: facts.closesAtMs, force_close: facts.closesAtMs !== null,
    can_open: refusal === null, can_close: closes, can_increase: false, can_add_margin: false, can_close_part: closes, refusal,
  };
}

const sameFacts = (a: Facts, b: Facts): boolean =>
  a.own === b.own && a.other === b.other && a.extras.stats === b.extras.stats && a.extras.pictures === b.extras.pictures && a.extras.counts === b.extras.counts;

/** When the first of the prices that are still good gets old. */
function nextExpiry({ own, other }: Facts, nowMs: number): number {
  const ends = [...(own ?? []).flatMap(({ index, money }) => [index, money].map(({ atMs, goodForMs }) => atMs + goodForMs)), ...(other ?? []).map(({ priceGoodUntilMs }) => priceGoodUntilMs ?? 0)];
  return Math.min(...ends.filter((end) => end >= nowMs)) + 1;
}

export function createPerpsMarkets({ state, api, openPositions, parchment, settings, shared, now = Date.now }: PerpsMarketsDependencies) {
  const lines = createReadCache<Omit<AppPerpLines, "next_read_ms">>(LINES_MS, 1, now, { ms: LINES_STALE_MS, label: "app_perps.lines", quiet: isResting });
  const charts = createReadCache<TimedCandles>(CHART_MS, CHARTS, now, { ms: CANDLES_STALE_MS, label: "app_perps.charts", quiet: isResting });
  const tails = createReadCache<TimedCandles>(TAIL_MS, CHARTS, now, { ms: CANDLES_STALE_MS, label: "app_perps.tails", quiet: isResting });

  const stats = background<ReadonlyMap<string, DayStats>>({ label: "app_perps.stats", everyMs: STATS_MS, mostMs: STATS_MOST_MS, now }, () => api.dayStats(LISTED_MARKETS));
  const pictures = background<ReadonlyMap<string, string>>({ label: "app_perps.pictures", everyMs: PICTURES_MS, mostMs: Number.POSITIVE_INFINITY, now }, () => api.pictures(LISTED_MARKETS));
  const counts = background<ReadonlyMap<string, Counted>>({ label: "app_perps.counts", everyMs: COUNTS_MS, mostMs: COUNTS_MOST_MS, now }, async (last) => {
    const counted = new Map(last);
    // One after the other: nobody waits for this.
    for (const id of LISTED_MARKETS) {
      try {
        counted.set(id, { ...await openPositions(id), atMs: now() });
      } catch (error) {
        observeMetric("read_cache.refresh", { cache: "app_perps.counts", outcome: "failed", cause: errorLabel(error) });
      }
    }
    return counted;
  });

  const rest = restAfterFailure(REST_MS, now);
  const linesInTime = patience(LINES_WAIT_MS, now);
  /** Each venue is read alone, so a slow one never holds the other one's markets. */
  function venueOf<Value>(venue: AppPerpVenue, load: () => Promise<Value>) {
    const cache = createReadCache<Value>(LIST_MS, 1, now, { ms: LIST_STALE_MS, label: `app_perps.${venue}`, quiet: isResting });
    const inTime = patience(VENUE_WAIT_MS, now, VENUE_WAITERS);
    const read = rest(venue, load);
    let last: Readonly<{ value: Value; atMs: number }> | null = null;
    // Kept as the read ends, whether or not somebody still waits for it.
    const kept = inTime.timed(venue, () => outlivingRequest(async () => {
      const atMs = now();
      const value = await read();
      last = { value, atMs };
      return value;
    }));
    return {
      /** Null when it is away or slow. */
      read: (): Promise<Value | null> => inTime.wait(venue, cache.read(venue, kept)).catch(() => null),
      /** Has the next answer read for whoever asks then. Nobody waits. */
      refresh: (): void => void cache.read(venue, kept).catch(() => undefined),
      last: (): Value | null => (last && now() - last.atMs <= LIST_MS + LIST_STALE_MS ? last.value : null),
      readAtMs: (): number => last?.atMs ?? Number.POSITIVE_INFINITY,
    };
  }
  const own = venueOf("aftermath", state.markets);
  const other = venueOf("parchment", parchment.markets);
  function viewOf({ extras, own: chain, other: facts }: Facts, nowMs: number): List {
    const set = settings();
    const own = (chain ?? []).flatMap((market) => orNone(market.symbol, () => aftermathView(market, extras, set, nowMs)));
    // Parchment has no pictures. Each of its coins has a market at Aftermath too.
    const logos = new Map(own.map(({ symbol, logo_url: logo }) => [symbol, logo]));
    const other = (facts ?? []).filter(({ category }) => category === "crypto").flatMap((each) => orNone(each.name, () => parchmentView(each, logos.get(each.market.symbol) ?? null, set, nowMs)));
    const missing: AppPerpVenue[] = [];
    if (own.length === 0) missing.push("aftermath");
    if (other.length === 0) missing.push("parchment");
    return { markets: [...own, ...other], missing };
  }
  let shown: Readonly<{ facts: Facts; untilMs: number; list: List }> | null = null;
  /** The facts can be some seconds old, so whether a price is still good is asked now. Everybody who asks before the next one gets old shares the answer. */
  function show(): List {
    const nowMs = now();
    // What is known now, not when somebody began to wait.
    const facts: Facts = { own: own.last(), other: other.last(), extras: { stats: stats.latest(), pictures: pictures.latest(), counts: counts.latest() } };
    if (!shown || !sameFacts(shown.facts, facts) || nowMs >= shown.untilMs) shown = { facts, untilMs: Math.min(nowMs + LIST_MS, nextExpiry(facts, nowMs)), list: viewOf(facts, nowMs) };
    return shown.list;
  }
  async function list(): Promise<TimedList> {
    await Promise.all([own.read(), other.read(), stats.first(STATS_WAIT_MS)]);
    const shown = show();
    const venues = { aftermath: own, parchment: other };
    const readAtMs = Math.min(...APP_PERP_VENUES.filter((venue) => !shown.missing.includes(venue)).map((venue) => venues[venue].readAtMs()));
    return { ...shown, readAtMs: Number.isFinite(readAtMs) ? readAtMs : null };
  }
  /** One market waits for its own venue only. Null while that doesn't answer. */
  async function market(key: string): Promise<AppPerpMarket | null> {
    const [asked, beside] = LISTED.get(key)?.venue === "parchment" ? [other, own] : [own, other];
    // The other venue has the picture, so its next answer is on its way for whoever asks then.
    beside.refresh();
    await asked.read();
    return show().markets.find(({ market_id: id }) => id === key) ?? null;
  }

  /** Oldest first, and the last one still grows. */
  async function askCandles(key: string, interval: AppPerpCandleInterval, limit: number): Promise<readonly AppPerpCandle[]> {
    const { venue, id } = LISTED.get(key)!;
    if (venue === "parchment") {
      return (await parchment.candles(id, interval, limit)).map(({ timeMs, openWad, highWad, lowWad, closeWad }) => ({
        bucket_start: timeMs, open: priceText(openWad), high: priceText(highWad), low: priceText(lowWad), close: priceText(closeWad), volume_usd: null,
      }));
    }
    const [step, toMs] = [STEP_MS[interval], now()];
    return (await api.candles(id, interval, toMs - (toMs % step) - (limit - 1) * step, toMs)).slice(-limit).map(({ timestamp, open, high, low, close, volume }) => ({
      bucket_start: timestamp, open: plain(open), high: plain(high), low: plain(low), close: plain(close), volume_usd: volume.toFixed(2),
    }));
  }

  type Candles = "chart" | "tail";
  const kinds = {
    chart: { cache: charts, limit: APP_PERP_CANDLES, ttlMs: CHART_MS, inTime: patience(CHART_WAIT_MS, now) },
    tail: { cache: tails, limit: TAIL_CANDLES, ttlMs: TAIL_MS, inTime: patience(TAIL_WAIT_MS, now) },
  } as const;
  /** One read for all servers. */
  async function candlesOf(kind: Candles, key: string, interval: AppPerpCandleInterval): Promise<TimedCandles> {
    const { cache, limit, ttlMs, inTime } = kinds[kind];
    const load = sharedVenueRead({ rest, shared, key: `app_perps.${kind}:${key}:${interval}`, ttlMs, now, load: () => outlivingRequest(async () => {
      // The cache may count an earlier time as its age. This one says which candles are newer.
      const readAtMs = now();
      return { candles: await askCandles(key, interval, limit), readAtMs };
    }) });
    const name = `${key}:${interval}`;
    return inTime.wait(name, cache.read(name, inTime.timed(name, load)));
  }

  async function readLine(key: string, fromMs: number): Promise<AppPerpLines["lines"][number]["prices_usd"]> {
    const step = STEP_MS[LINE_STEP];
    // A day more, for the price that a quiet market still had when the line starts.
    const candles = await rest(`line:${key}`, () => askCandles(key, LINE_STEP, APP_PERP_LINE_POINTS * 2))();
    let next = 0;
    let price: string | null = null;
    return Array.from({ length: APP_PERP_LINE_POINTS }, (_, point) => {
      for (; next < candles.length && candles[next]!.bucket_start <= fromMs + point * step; next += 1) price = candles[next]!.close;
      return price;
    });
  }

  return Object.freeze({
    list,
    /** The list of what is known already. Null when that is nothing. */
    async heldList(): Promise<List | null> {
      const held = show();
      return held.markets.length > 0 ? held : null;
    },
    has: (key: string) => LISTED.has(key),
    market,
    lines: () => linesInTime.wait("all", lines.read("all", linesInTime.timed("all", () => outlivingRequest(async () => {
      const step = STEP_MS[LINE_STEP];
      const nowMs = now();
      const fromMs = nowMs - (nowMs % step) - (APP_PERP_LINE_POINTS - 1) * step;
      return { from_ms: fromMs, step_ms: step, lines: await inTurns([...LISTED.keys()], LINES_AT_ONCE, async (key) => ({ market_id: key, prices_usd: await readLine(key, fromMs).catch(() => null) })) };
    })))),
    /** Everybody shares the longest chart, whatever part they ask for. */
    candles: async (key: string, interval: AppPerpCandleInterval, limit: number): Promise<TimedCandles> => {
      const { candles, readAtMs } = await candlesOf("chart", key, interval);
      return { candles: candles.slice(-limit), readAtMs };
    },
    tail: (key: string, interval: AppPerpCandleInterval) => candlesOf("tail", key, interval),
  });
}
export type PerpsMarkets = ReturnType<typeof createPerpsMarkets>;
