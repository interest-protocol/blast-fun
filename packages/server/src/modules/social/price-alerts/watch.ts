import { errorLabel, observeMetric, recordMetric } from "@blast/core/lib/metrics.ts";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { POOL_KEY } from "@blast/core/modules/launchpad-contract/venues.ts";
import { readSizedTrades, TRADE_PAGE, type TradeSource } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { MarketDataDependencies } from "@blast/core/modules/read-routing/market-data.ts";
import { installedCoinCatalog } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { displayPriceOf } from "@blast/core/modules/social/prices/test-sui.ts";
import { createSemaphore } from "@blast/server/lib/concurrency.ts";
import type { ListedCoinMarket } from "../coin-theses/coins.ts";
import { optionalSource } from "../optional-source.ts";
import { createReach, type QuoteRate } from "./reach.ts";
import type { CheckedAlert, StoredAlert } from "./store.ts";

/** How often every coin with a waiting alert is checked. */
export const PRICE_ALERT_TICK_MS = 5_000;
/** Coins read at a time, unless `BLAST_PRICE_ALERT_COINS_AT_ONCE` says otherwise. */
export const PRICE_ALERT_COINS_AT_ONCE = 8;
/** How far an alert's check is written down when nothing was reached: what a process that takes over reads again. */
export const PRICE_ALERT_SAVE_MS = 60_000;
/** A dollar rate is kept until the trades cover its time, on a coin that is slow to answer too. */
const RATE_KEEP_MS = 5 * 60_000;
/** A coin that gets no turn in this time tries again on the next tick. */
const TURN_MS = 60_000;

/** Where a coin's trades are read: a sale's coin has no list of its own, only its one pool's. Null for a coin with neither. */
export function tradeSourceOf({ card, venue, poolId }: ListedCoinMarket): TradeSource | null {
  if (card.presale_id === null) return { coinType: card.coin_type };
  const poolKey = `${venue}:${poolId}`;
  return POOL_KEY.test(poolKey) ? { poolKey } : null;
}

/** Each quote coin's dollar price as the indexer last saw it, and when that was: one snapshot. */
const RATES_SQL = `SELECT asked.coin_type, w.market_timestamp_ms::text AS at_ms, trim_scale(p.usd_price)::text AS usd
  FROM unnest($1::text[]) AS asked(coin_type) CROSS JOIN chain_read_v1.watermark w
  LEFT JOIN ${displayPriceOf("asked.coin_type")} p ON p.usd_price > 0
  WHERE w.market_timestamp_ms IS NOT NULL`;
assertChainReadThroughViews(RATES_SQL);

async function readRates(db: ReadableDatabase, quotes: readonly string[]): Promise<ReadonlyMap<string, QuoteRate>> {
  const { rows } = await db.read<{ coin_type: string; at_ms: string; usd: string | null }>(RATES_SQL, [quotes]);
  return new Map(rows.flatMap(({ coin_type, at_ms, usd }) => {
    // A dollar coin counts as $1 while its price is not known, as everywhere on the site.
    const known = usd ?? (installedCoinCatalog()?.byType.get(coin_type)?.usdStable ? "1" : null);
    return known === null ? [] : [[coin_type, { at: Number(at_ms), usd: known }] as const];
  }));
}

class TradesUnavailable extends Error {
  override readonly name = "PriceAlertTradesUnavailable";
}

export type PriceAlertWatchDependencies = Readonly<{
  /** Every account's waiting alerts, on the primary. */
  waiting: () => Promise<readonly StoredAlert[]>;
  coinsOf: (coinTypes: readonly string[]) => Promise<ReadonlyMap<string, ListedCoinMarket>>;
  /** The replica: the quote coins' dollar prices. */
  replica: () => ReadableDatabase;
  /** This server's blast-infra: the trades. */
  market: () => MarketDataDependencies;
  save: (checks: readonly CheckedAlert[]) => Promise<unknown>;
  /** Coins read at a time. */
  coinsAtOnce: number;
}>;

/**
 * Watches every waiting price alert. A tick reads each coin's trades since its alerts were last checked, newest first,
 * once for all of them, and judges them with `reach.ts`. `checked_ms` moves on only over time that was read whole, so a
 * failed, stopped or repeated check loses no trade and finds the same crossing again.
 *
 * Dollar rates between trades are seen from tick to tick and are not kept: a level that a resting coin reached only
 * because its quote moved, while nothing ran, is found when the watch is back only if it still holds.
 */
export function createPriceAlertWatch({ waiting, coinsOf, replica, market, save, coinsAtOnce }: PriceAlertWatchDependencies) {
  const turns = createSemaphore(coinsAtOnce);
  const running = new Map<string, Promise<void>>();
  const rates = new Map<string, readonly QuoteRate[]>();

  async function checkCoin(coin: ListedCoinMarket, source: TradeSource, alerts: readonly StoredAlert[], signal: AbortSignal): Promise<void> {
    const from = Math.min(...alerts.map(({ checkedMs }) => checkedMs));
    let reach: ReturnType<typeof createReach> | undefined;
    let through = 0;
    let before: string | undefined;
    // However many trades came since: a cap would have to skip some. A long way back holds up this one coin only.
    for (let limit: number = TRADE_PAGE.default; ; limit = TRADE_PAGE.max) {
      signal.throwIfAborted();
      const read = await readSizedTrades(source, { limit, before }, market());
      if (read.status === "unavailable" || read.data.kind === "refused" || read.provenance.timestampMs === null) throw new TradesUnavailable();
      if (!reach) {
        through = read.provenance.timestampMs;
        reach = createReach(alerts, rates.get(coin.quote.coinType) ?? [], { decimals: coin.card.decimals, quoteDecimals: coin.quote.decimals, circulating: coin.circulating }, through);
      }
      const { trades, reachMs } = read.data.value;
      trades.forEach(reach.trade);
      const oldest = trades.at(-1);
      // One trade from before the check is read too: it is the price until the first one after.
      if (!oldest || reachMs === null || oldest.timestampMs < from) break;
      before = oldest.cursor;
    }
    const { reached } = reach;
    const checks = alerts.flatMap((alert): CheckedAlert[] => {
      const reachedMs = reached.get(alert.alertId) ?? null;
      return reachedMs !== null || through - alert.checkedMs >= PRICE_ALERT_SAVE_MS ? [{ alert, checkedMs: Math.max(through, alert.checkedMs), reachedMs }] : [];
    });
    if (checks.length) await save(checks);
    if (reached.size) recordMetric("social.price_alerts_reached", { reached: reached.size });
  }

  async function takeTurn(...[coin, source, alerts, signal]: Parameters<typeof checkCoin>): Promise<void> {
    try {
      const release = await turns.acquire(TURN_MS);
      try {
        await checkCoin(coin, source, alerts, signal);
      } finally {
        release();
      }
    } catch (error) {
      if (!signal.aborted) observeMetric("social.price_alert_check", { outcome: "failed", error: errorLabel(error) });
    }
  }

  return {
    /** Starts a check of every coin that has none going. */
    async tick(signal: AbortSignal) {
      const byCoin = Map.groupBy(await waiting(), (alert) => alert.coin_type);
      const coins = byCoin.size ? await coinsOf([...byCoin.keys()]) : new Map<string, ListedCoinMarket>();
      // Read before the trades, so the trades cover the rates' time.
      const quotes = [...new Set([...coins.values()].map(({ quote }) => quote.coinType))];
      const now = quotes.length ? await optionalSource("price_alert_rates", () => readRates(replica(), quotes), new Map<string, QuoteRate>()) : new Map<string, QuoteRate>();
      for (const quote of rates.keys()) if (!quotes.includes(quote)) rates.delete(quote);
      for (const [quote, rate] of now) {
        const held = (rates.get(quote) ?? []).filter(({ at }) => at !== rate.at && at > rate.at - RATE_KEEP_MS);
        rates.set(quote, [...held, rate]);
      }
      for (const [coinType, alerts] of byCoin) {
        const coin = coins.get(coinType);
        const source = coin && tradeSourceOf(coin);
        if (!source || running.has(coinType)) continue;
        running.set(coinType, takeTurn(coin, source, alerts, signal).finally(() => running.delete(coinType)));
      }
      return { coins: byCoin.size, checking: running.size };
    },
    /** Once the checks that are going have ended. */
    settled: async () => { await Promise.all(running.values()); },
  };
}
