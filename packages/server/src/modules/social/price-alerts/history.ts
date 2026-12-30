import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import { POOL_KEY } from "@blast/core/modules/launchpad-contract/venues.ts";
import { candleIntervalMs, readCoinCandles, readPoolCandles, type CandleRequest } from "@blast/core/modules/launchpad-contract/venue-history.ts";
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

const floorTo = (at: number, step: number) => Math.floor(at / step) * step;
const ceilTo = (at: number, step: number) => Math.ceil(at / step) * step;

/** Shares public market data between requests and servers. */
export type SharedRead = <T>(key: string, load: () => Promise<T>, ttlMs: number) => Promise<T>;

export type HistoryDependencies = Readonly<{
  /** The replica: the quote coin's dollar prices. */
  database: () => ReadableDatabase;
  /** This server's blast-infra: the candles. */
  market: () => MarketDataDependencies;
  shared: SharedRead;
}>;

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

/** $1 the quote coin, $2 the tier, $3 the first bucket: its recorded dollar prices, then the price now. */
const QUOTE_PRICES_SQL = `SELECT h.as_of_ms::text AS at_ms, h.usd_price::text AS usd FROM chain_read_v1.price_history h
    WHERE h.coin_type = $1 AND h.resolution = $2 AND h.bucket_ms >= $3::bigint AND h.usd_price > 0
  UNION ALL
  SELECT p.as_of_ms::text, p.usd_price::text FROM (SELECT $1::text AS coin_type) asked CROSS JOIN ${displayPriceOf("asked.coin_type")} p WHERE p.usd_price > 0`;
assertChainReadThroughViews(QUOTE_PRICES_SQL);

async function readQuotePrices(coinType: string, from: number, now: number, { database, shared }: HistoryDependencies): Promise<readonly QuotePrice[]> {
  // An hour earlier, so the first candle has a price before it. Whole hours, so everyone checked lately shares one read.
  const first = floorTo(from, HOUR) - HOUR;
  const tier = first >= now - FINE_PRICES_MS ? "5m" : "1h";
  const prices = await shared(`price-alerts.quote:${coinType}:${tier}:${first}`, async () => {
    const { rows } = await database().read<{ at_ms: string; usd: string }>(QUOTE_PRICES_SQL, [coinType, tier, first]);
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

/**
 * Everything recorded of a coin since `from`. Usually that is one shared page: the newest minutes that traded. When those
 * do not go back far enough, whole days are read from the oldest on, which everyone catching up on the coin shares.
 */
export async function readHistorySince(coin: ListedCoinMarket, from: number, now: number, dependencies: HistoryDependencies): Promise<CoinHistory> {
  const { market, shared } = dependencies;
  const page = (request: CandleRequest) => shared(
    `price-alerts.candles:${salePoolKey(coin) ?? coin.card.coin_type}:${request.from ?? ""}`, () => readCandles(coin, request, market()), SHARED_MS);
  // An alert is set within a minute, and that minute's candle holds trades from before it: its first seconds come one by
  // one. A sale's pool has no candles under a minute, so its alert counts trades from the next minute on.
  const minute = ceilTo(from, MINUTE);
  const [latest, opening, quoteUsd] = await Promise.all([
    page({ interval: "1m", limit: LATEST_CANDLES }),
    minute === from || salePoolKey(coin) !== null
      ? null
      : readCandles(coin, { interval: "1s", from: ceilTo(from, SECOND), to: minute + SECOND, limit: 61 }, market()),
    readQuotePrices(coin.quote.coinType, from, now, dependencies),
  ]);
  const seconds = opening?.candles.filter(({ start }) => start < minute) ?? [];
  // The seconds must be read as far as the minutes they stand in for.
  const reach = opening && opening.through < minute ? opening.through : Infinity;
  const oldest = latest.candles[0];
  const joined = (minutes: readonly AlertCandle[], through: number, more: boolean): CoinHistory => ({
    // The minute the seconds came from is left out, but not a close from before it.
    candles: [...minutes.filter(({ start }) => start + MINUTE <= from), ...seconds, ...minutes.filter(({ start }) => start >= minute)],
    // Prices after the last day read would be put on a close from days before them.
    quoteUsd: more ? quoteUsd.filter(([at]) => at < through) : quoteUsd,
    through: Math.min(through, reach), more,
  });
  if (latest.candles.length < LATEST_CANDLES || oldest!.start <= from) return joined(latest.candles, latest.through, false);

  const days = Array.from({ length: CATCH_UP_DAYS }, (_, index) => floorTo(from, DAY) + index * DAY).filter((day) => day <= oldest!.start);
  const pages = await Promise.all(days.map((day) => page({ interval: "1m", from: day, to: day + DAY, limit: DAY / MINUTE })));
  const end = days.at(-1)! + DAY;
  const caughtUp = end > oldest!.start;
  const older = pages.flatMap(({ candles }) => candles).filter(({ start }) => !caughtUp || start < oldest!.start);
  const through = Math.min(...pages.map((read, index) => read.through >= days[index]! + DAY ? Infinity : read.through), caughtUp ? latest.through : end);
  return joined(caughtUp ? [...older, ...latest.candles] : older, through, !caughtUp);
}
