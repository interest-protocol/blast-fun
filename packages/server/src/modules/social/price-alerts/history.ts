import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import { POOL_KEY } from "@blast/core/modules/launchpad-contract/venues.ts";
import { candleIntervalMs, readCoinCandles, readPoolCandles, readSizedTrades, TRADE_PAGE, type CandleRequest } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { MarketDataDependencies } from "@blast/core/modules/read-routing/market-data.ts";
import { installedCoinCatalog } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { displayPriceOf } from "@blast/core/modules/social/prices/test-sui.ts";
import type { ListedCoinMarket } from "../coin-theses/coins.ts";
import type { AlertCandle, QuotePrice } from "./reach.ts";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The newest minutes with a trade in them, read for every check. Two hours on a coin that never rests, weeks on a quiet one. */
const LATEST_CANDLES = 120;
/** Days of candles one coin reads at most per request after a long absence. The next request goes on from there. */
export const CATCH_UP_DAYS = 6;
/** How long one answer serves everyone's alerts on the coin. */
const SHARED_MS = 5_000;
/** `5m` prices are kept seven days, `1h` prices over a year. */
const FINE_PRICES_MS = 6 * DAY;
/** How long one request follows the quote coin's hourly prices on a coin that rests. */
const QUOTE_DAYS = 60;
/** How far back the quote's price is looked for when none was recorded just before a check. */
const QUOTE_GAP_MS = 30 * DAY;
/** Trades of a sale's pool read at most to find those after an alert was set, inside its first minute. */
const OPENING_TRADE_PAGES = 5;

const floorTo = (at: number, step: number) => Math.floor(at / step) * step;

/** Shares public market data between requests and servers. */
export type SharedRead = <T>(key: string, load: () => Promise<T>, ttlMs: number) => Promise<T>;

export type HistoryDependencies = Readonly<{
  /** The replica: the quote coin's dollar prices. */
  database: () => ReadableDatabase;
  /** This server's blast-infra: the candles. */
  market: () => MarketDataDependencies;
  shared: SharedRead;
}>;

/** The days of candles a request may still read, over all its coins. */
export type SpareReads = { days: number };

/** A coin's candles, and the time up to which its trades are all in them. */
type CandlePage = Readonly<{ candles: readonly AlertCandle[]; through: number }>;

class CandlesUnavailable extends Error {
  override readonly name = "PriceAlertCandlesUnavailable";
}

/** The one pool of a sale's coin, whose trades have no list of their own; null for a coin that has one. */
export function salePoolKey({ card, venue, poolId }: ListedCoinMarket): string | null {
  return card.presale_id === null ? null : `${venue}:${poolId}`;
}

/** Whether a coin has candles to check an alert against. */
export function hasCandles(coin: ListedCoinMarket): boolean {
  const pool = salePoolKey(coin);
  return pool === null || POOL_KEY.test(pool);
}

async function readCandles(coin: ListedCoinMarket, request: CandleRequest, market: MarketDataDependencies): Promise<CandlePage> {
  const pool = salePoolKey(coin);
  const read = pool === null ? await readCoinCandles(coin.card.coin_type, request, market) : await readPoolCandles(pool, request, market);
  if (read.status === "unavailable" || read.data.kind === "refused" || read.provenance.timestampMs === null) throw new CandlesUnavailable();
  const ms = candleIntervalMs(request.interval);
  return {
    through: read.provenance.timestampMs,
    candles: read.data.value.candles.map((candle) => ({
      start: candle.bucketStart, ms, high: Number(candle.high), low: Number(candle.low), close: Number(candle.close),
    })),
  };
}

/**
 * The trades of a sale's pool since `from`, each as a candle of its own: blast-infra has no candles under a minute for it.
 * Null when so many followed that they are out of reach.
 */
async function readOpeningTrades(poolKey: string, from: number, to: number, market: MarketDataDependencies): Promise<CandlePage | null> {
  const candles: AlertCandle[] = [];
  let through: number | null = null;
  let before: string | undefined;
  for (let page = 0; page < OPENING_TRADE_PAGES; page += 1) {
    const read = await readSizedTrades({ poolKey }, { limit: TRADE_PAGE.max, before }, market);
    if (read.status === "unavailable" || read.data.kind === "refused" || read.provenance.timestampMs === null) throw new CandlesUnavailable();
    through ??= read.provenance.timestampMs;
    const { trades, reachMs } = read.data.value;
    for (const { timestampMs: start, price } of trades) {
      if (price !== null && start >= from && start < to) candles.push({ start, ms: 0, high: Number(price), low: Number(price), close: Number(price) });
    }
    if (reachMs === null || reachMs < from) return { candles: candles.reverse(), through };
    before = trades.at(-1)?.cursor;
    if (before === undefined) return null;
  }
  return null;
}

/** $1 the quote coin, $2 the tier, $3 and $4 the first and last bucket, $5 the oldest price that still counts before them: its recorded dollar prices, then the price now. */
const QUOTE_PRICES_SQL = `SELECT h.as_of_ms::text AS at_ms, h.usd_price::text AS usd FROM chain_read_v1.price_history h
    WHERE h.coin_type = $1 AND h.resolution = $2 AND h.bucket_ms BETWEEN $3::bigint AND $4::bigint AND h.usd_price > 0
  UNION ALL
  (SELECT e.as_of_ms::text, e.usd_price::text FROM chain_read_v1.price_history e
    WHERE e.coin_type = $1 AND e.resolution = $2 AND e.bucket_ms < $3::bigint AND e.bucket_ms >= $5::bigint AND e.usd_price > 0
    ORDER BY e.bucket_ms DESC LIMIT 1)
  UNION ALL
  SELECT p.as_of_ms::text, p.usd_price::text FROM (SELECT $1::text AS coin_type) asked CROSS JOIN ${displayPriceOf("asked.coin_type")} p WHERE p.usd_price > 0`;
assertChainReadThroughViews(QUOTE_PRICES_SQL);

async function readQuotePrices(coinType: string, from: number, to: number, now: number, { database, shared }: HistoryDependencies): Promise<readonly QuotePrice[]> {
  // An hour earlier, so the first candle has a price before it. Whole hours, so everyone checked lately shares one read.
  const first = floorTo(from, HOUR) - HOUR;
  const last = floorTo(to, HOUR) + HOUR;
  const tier = first >= now - FINE_PRICES_MS ? "5m" : "1h";
  const prices = await shared(`price-alerts.quote:${coinType}:${tier}:${first}:${last}`, async () => {
    const { rows } = await database().read<{ at_ms: string; usd: string }>(QUOTE_PRICES_SQL, [coinType, tier, first, last, first - QUOTE_GAP_MS]);
    return rows.map(({ at_ms, usd }): QuotePrice => [Number(at_ms), Number(usd)]).sort(([left], [right]) => left - right);
  }, SHARED_MS);
  // A dollar coin counts as $1 while its price is not known, as everywhere on the site.
  return prices.length || !installedCoinCatalog()?.byType.get(coinType)?.usdStable ? prices : [[first, 1]];
}

export type CoinHistory = Readonly<{
  candles: readonly AlertCandle[];
  quoteUsd: readonly QuotePrice[];
  /** Every trade from `from` until here is in `candles`. */
  through: number;
  /** The absence was too long for one request. */
  more: boolean;
}>;

/** The minutes since `from`; null when this request has read its share of days. */
async function readMinutes(coin: ListedCoinMarket, from: number, { market, shared }: HistoryDependencies, spare: SpareReads): Promise<(CandlePage & { more: boolean }) | null> {
  const page = (request: CandleRequest) => shared(
    `price-alerts.candles:${salePoolKey(coin) ?? coin.card.coin_type}:${request.from ?? ""}`, () => readCandles(coin, request, market()), SHARED_MS);
  const latest = await page({ interval: "1m", limit: LATEST_CANDLES });
  const oldest = latest.candles[0]?.start;
  if (oldest === undefined || latest.candles.length < LATEST_CANDLES || oldest <= from) return { ...latest, more: false };

  const behind = Math.floor((oldest - floorTo(from, DAY)) / DAY) + 1;
  const days = Array.from({ length: Math.min(behind, CATCH_UP_DAYS, spare.days) }, (_, index) => floorTo(from, DAY) + index * DAY);
  if (days.length === 0) return null;
  spare.days -= days.length;
  const pages = await Promise.all(days.map((day) => page({ interval: "1m", from: day, to: day + DAY, limit: DAY / MINUTE })));
  const caughtUp = days.length === behind;
  const end = caughtUp ? oldest : days.at(-1)! + DAY;
  const older = pages.flatMap(({ candles }) => candles).filter(({ start }) => start < end);
  // A page that was read before its day was over ends there, unless the newest minutes go on from it.
  const cut = pages.find((read, index) => read.through < Math.min(days[index]! + DAY, end));
  if (cut) return { candles: older, through: cut.through, more: true };
  return caughtUp ? { candles: [...older, ...latest.candles], through: latest.through, more: false } : { candles: older, through: end, more: true };
}

/**
 * Everything recorded of a coin since `from`. Usually that is one shared page: the newest minutes that traded. When those
 * do not go back far enough, whole days are read from the oldest on, which everyone catching up on the coin shares. Null
 * when this request has read its share of days.
 */
export async function readHistorySince(coin: ListedCoinMarket, from: number, now: number, dependencies: HistoryDependencies, spare: SpareReads): Promise<CoinHistory | null> {
  // An alert is set within a minute, and that minute's candle holds trades from before it, so its seconds are read one by
  // one. They start with the minute, for the price the alert was set at.
  const setIn = floorTo(from, MINUTE);
  const pool = salePoolKey(coin);
  const [minutes, opening] = await Promise.all([
    readMinutes(coin, from, dependencies, spare),
    setIn === from ? null
      : pool === null ? readCandles(coin, { interval: "1s", from: setIn, to: setIn + MINUTE, limit: MINUTE / SECOND }, dependencies.market())
        : readOpeningTrades(pool, setIn, setIn + MINUTE, dependencies.market()),
  ]);
  if (!minutes) return null;
  const candles = opening
    ? [...minutes.candles.filter(({ start }) => start < setIn), ...opening.candles, ...minutes.candles.filter(({ start }) => start > setIn)]
    : minutes.candles;
  // The seconds must be read as far as the minutes they stand in for.
  const read = opening && opening.through < setIn + MINUTE ? Math.min(opening.through, minutes.through) : minutes.through;
  const through = Math.min(read, floorTo(from, DAY) + QUOTE_DAYS * DAY);
  const more = minutes.more || through < read;
  return {
    candles: candles.filter(({ start }) => (more ? start < through : start <= through)),
    quoteUsd: await readQuotePrices(coin.quote.coinType, from, through, now, dependencies),
    through, more,
  };
}
