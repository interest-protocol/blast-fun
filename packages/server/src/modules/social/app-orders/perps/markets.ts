import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";
import {
  APP_PERP_CANDLES, APP_PERP_LINE_POINTS, type AppPerpCandle, type AppPerpCandleInterval, type AppPerpLines, type AppPerpMarket, type AppPerpRefusal, type AppPerpVenue,
} from "@blast/core/modules/social/contracts/app-perps.ts";

import { createReadCache, sharedLoad, type SharedPublicRead } from "../../read-cache.ts";
import { decimalText, usdText } from "../amounts.ts";
import type { AftermathApi, DayStats } from "./aftermath/api.ts";
import { LISTED_MARKETS, type MarketOnChain } from "@blast/core/modules/perps/aftermath/chain.ts";
import { marketKey, plain } from "./aftermath/lists.ts";
import { abs, BILLIONTH, hourlyFunding, leverageOf, markPrice, times } from "@blast/core/modules/perps/aftermath/numbers.ts";
import type { OpenPositions } from "./aftermath/open-positions.ts";
import { largestNew } from "./aftermath/plans.ts";
import { atomsUp, costText, dollarsText, priceText } from "./aftermath/shown.ts";
import type { AftermathState } from "./aftermath/state.ts";
import { MARKETS } from "./parchment/contracts.ts";
import type { MarketFacts, Parchment } from "./parchment/venue.ts";

/** The markets of both venues as the app shows them. They are the same for everybody, so one read serves all who look. */

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const LIST_MS = SECOND;
/** The last list serves this long while a slow venue is asked again. */
const LIST_STALE_MS = 10 * SECOND;
const STATS_MS = 30 * SECOND;
const PICTURES_MS = 60 * MINUTE;
/** A market keeps a field for everyone who ever traded there, so counting is a large read. */
const COUNTS_MS = 5 * MINUTE;
const RETRY_MS = 30 * SECOND;
const LINES_MS = MINUTE;
const LINES_STALE_MS = 10 * MINUTE;
/** Aftermath takes 1,000 requests in 10 seconds from all servers together. Every chart there in every interval, open at once, asks for 910. */
const CHART_MS = 10 * SECOND;
const TAIL_MS = 3 * SECOND;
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
  state: Pick<AftermathState, "markets">;
  api: Pick<AftermathApi, "dayStats" | "pictures" | "candles">;
  openPositions: (marketId: string) => Promise<OpenPositions>;
  parchment: Pick<Parchment, "markets" | "candles">;
  settings: () => PerpsMarketSettings;
  /** The tier that all servers share, for candles. Without it each process reads its own. */
  shared?: SharedPublicRead;
  now?: () => number;
}>;
type List = Readonly<{ markets: readonly AppPerpMarket[]; missing: readonly AppPerpVenue[] }>;
type Counted = OpenPositions & Readonly<{ atMs: number }>;

/** The last answer, and never a wait: asking for an old one starts the next read. A failed read keeps what was there. */
function background<Value>(label: string, everyMs: number, now: () => number, load: (last: Value | null) => Promise<Value>): () => Value | null {
  let last: Value | null = null;
  let nextMs = 0;
  return () => {
    if (now() >= nextMs) {
      nextMs = now() + everyMs;
      load(last).then((value) => { last = value; }, (error: unknown) => {
        nextMs = Math.min(nextMs, now() + RETRY_MS);
        observeMetric("read_cache.refresh", { cache: label, outcome: "failed", cause: errorLabel(error) });
      });
    }
    return last;
  };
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
  const day = stats?.get(marketId);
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
    open_interest_usd: dollarsText(times(market.openInterest, mark)), ...countsView(counts?.get(marketId) ?? null),
    ...leverage.view, min_size_usd: costText(atomsUp(market.leastOrderUsd)), maintenance_bps: decimalText(market.maintenanceRatio, 14), max_size_usd: { long: largest, short: largest }, funding_bps_hour: fundingText(hourlyFunding(market)), venue_fee_bps: decimalText(market.takerFee, 14),
    status: trades ? "open" : "paused", closes_at_ms: null, force_close: false,
    can_open: refusal === null, can_close: trades, can_increase: refusal === null, can_add_margin: trades, can_close_part: trades, refusal,
  };
}

function parchmentView(facts: MarketFacts, logo: string | null, { parchmentOpen, maxLeverage }: PerpsMarketSettings, nowMs: number): AppPerpMarket {
  const { market, status, stale, longsCount: longs, shortsCount: shorts } = facts;
  const leverage = leverageView(facts.minLeverage, facts.maxLeverage, maxLeverage);
  const refusal = firstOf([[!parchmentOpen, "perps_off"], [status !== "open", "market_closed"], [stale, "price_stale"], [!leverage.fits, "perps_leverage"]]);
  const closes = status === "open" || status === "close_only";
  return {
    market_id: parchmentKey(market.objectId), venue: "parchment", symbol: market.symbol, name: facts.name, logo_url: logo, category: "crypto",
    price_usd: facts.priceWad === null ? null : priceText(facts.priceWad), mark_price_usd: null, price_at_ms: facts.priceAtMs, stale,
    change_24h_bps: facts.change24hBps, volume_24h_usd: facts.volume24h === null ? null : usdText(facts.volume24h), open_interest_usd: usdText(facts.openInterest),
    ...countsView(longs === null || shorts === null ? null : { longs, shorts, atMs: nowMs }),
    ...leverage.view, min_size_usd: costText(facts.minSize), maintenance_bps: null, max_size_usd: { long: usdText(facts.mostNew.long), short: usdText(facts.mostNew.short) }, funding_bps_hour: null, venue_fee_bps: String(facts.winFeeBps),
    status, closes_at_ms: facts.closesAtMs, force_close: facts.closesAtMs !== null,
    can_open: refusal === null, can_close: closes, can_increase: false, can_add_margin: false, can_close_part: closes, refusal,
  };
}

export function createPerpsMarkets({ state, api, openPositions, parchment, settings, shared, now = Date.now }: PerpsMarketsDependencies) {
  const lists = createReadCache<List>(LIST_MS, 1, now, { ms: LIST_STALE_MS, label: "app_perps.markets" });
  const lines = createReadCache<Omit<AppPerpLines, "next_read_ms">>(LINES_MS, 1, now, { ms: LINES_STALE_MS, label: "app_perps.lines" });
  const charts = createReadCache<readonly AppPerpCandle[]>(CHART_MS, CHARTS, now);
  const tails = createReadCache<readonly AppPerpCandle[]>(TAIL_MS, CHARTS, now);

  const stats = background<ReadonlyMap<string, DayStats>>("app_perps.stats", STATS_MS, now, () => api.dayStats(LISTED_MARKETS));
  const pictures = background<ReadonlyMap<string, string>>("app_perps.pictures", PICTURES_MS, now, () => api.pictures(LISTED_MARKETS));
  const counts = background<ReadonlyMap<string, Counted>>("app_perps.counts", COUNTS_MS, now, async (last) => {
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

  async function readList(): Promise<List> {
    const extras = { stats: stats(), pictures: pictures(), counts: counts() };
    const [chain, facts] = await Promise.allSettled([state.markets(), parchment.markets()]);
    const [set, nowMs] = [settings(), now()];
    const own = chain.status === "fulfilled" ? chain.value.map((market) => aftermathView(market, extras, set, nowMs)) : [];
    // Parchment has no pictures. Each of its coins has a market at Aftermath too.
    const logos = new Map(own.map(({ symbol, logo_url: logo }) => [symbol, logo]));
    const other = facts.status === "fulfilled" ? facts.value.filter(({ category }) => category === "crypto").map((each) => parchmentView(each, logos.get(each.market.symbol) ?? null, set, nowMs)) : [];
    const missing: AppPerpVenue[] = [];
    if (chain.status === "rejected") missing.push("aftermath");
    if (facts.status === "rejected") missing.push("parchment");
    return { markets: [...own, ...other], missing };
  }
  const list = () => lists.read("all", readList);

  /** Oldest first, and the last one still grows. */
  async function readCandles(key: string, interval: AppPerpCandleInterval, limit: number): Promise<readonly AppPerpCandle[]> {
    const { venue, id } = LISTED.get(key)!;
    if (venue === "parchment") {
      return (await parchment.candles(id, interval, limit)).map(({ timeMs, openWad, highWad, lowWad, closeWad }) => ({
        bucket_start: timeMs, open: priceText(openWad), high: priceText(highWad), low: priceText(lowWad), close: priceText(closeWad), volume_usd: null,
      })).sort((a, b) => a.bucket_start - b.bucket_start);
    }
    const [step, toMs] = [STEP_MS[interval], now()];
    return (await api.candles(id, interval, toMs - (toMs % step) - (limit - 1) * step, toMs)).slice(-limit).map(({ timestamp, open, high, low, close, volume }) => ({
      bucket_start: timestamp, open: plain(open), high: plain(high), low: plain(low), close: plain(close), volume_usd: volume.toFixed(2),
    }));
  }

  async function readLine(key: string, fromMs: number): Promise<AppPerpLines["lines"][number]["prices_usd"]> {
    const step = STEP_MS[LINE_STEP];
    // A day more, for the price that a quiet market still had when the line starts.
    const candles = await readCandles(key, LINE_STEP, APP_PERP_LINE_POINTS * 2);
    let next = 0;
    let price: string | null = null;
    return Array.from({ length: APP_PERP_LINE_POINTS }, (_, point) => {
      for (; next < candles.length && candles[next]!.bucket_start <= fromMs + point * step; next += 1) price = candles[next]!.close;
      return price;
    });
  }

  return Object.freeze({
    list,
    has: (key: string) => LISTED.has(key),
    /** Null while its venue doesn't answer. */
    market: async (key: string): Promise<AppPerpMarket | null> => (await list()).markets.find(({ market_id }) => market_id === key) ?? null,
    lines: () => lines.read("all", async () => {
      const step = STEP_MS[LINE_STEP];
      const nowMs = now();
      const fromMs = nowMs - (nowMs % step) - (APP_PERP_LINE_POINTS - 1) * step;
      return { from_ms: fromMs, step_ms: step, lines: await Promise.all([...LISTED.keys()].map(async (key) => ({ market_id: key, prices_usd: await readLine(key, fromMs).catch(() => null) }))) };
    }),
    /** Everybody shares the longest chart, whatever part they ask for. */
    candles: async (key: string, interval: AppPerpCandleInterval, limit: number) =>
      (await charts.read(`${key}:${interval}`, sharedLoad(shared, `app_perps.chart:${key}:${interval}`, () => readCandles(key, interval, APP_PERP_CANDLES), now, CHART_MS))).slice(-limit),
    tail: (key: string, interval: AppPerpCandleInterval) => tails.read(`${key}:${interval}`, sharedLoad(shared, `app_perps.tail:${key}:${interval}`, () => readCandles(key, interval, TAIL_CANDLES), now, TAIL_MS)),
  });
}
export type PerpsMarkets = ReturnType<typeof createPerpsMarkets>;
