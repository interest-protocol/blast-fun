import { errorLabel, observeMetric, recordMetric } from "@blast/core/lib/metrics.ts";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { POOL_KEY } from "@blast/core/modules/launchpad-contract/venues.ts";
import { readSizedTrades, TRADE_PAGE, type TradeSource } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { MarketDataDependencies } from "@blast/core/modules/read-routing/market-data.ts";
import { displayPriceOf } from "@blast/core/modules/social/prices/test-sui.ts";
import { createSemaphore } from "@blast/server/lib/concurrency.ts";
import type { ListedCoinMarket } from "../coin-theses/coins.ts";
import { optionalSource } from "../optional-source.ts";
import { createCheck, type QuoteRate } from "./reach.ts";
import type { CheckedAlert, StoredAlert } from "./store.ts";

/** How often every coin with a waiting alert is checked, unless its last check is still going. */
export const PRICE_ALERT_TICK_MS = 5_000;
/** Coins read at a time, unless `BLAST_PRICE_ALERT_COINS_AT_ONCE` says otherwise. */
export const PRICE_ALERT_COINS_AT_ONCE = 8;
/** How far an alert's check is written down when nothing was reached: what a process that takes over reads again. */
export const PRICE_ALERT_SAVE_MS = 60_000;
/** Rates held at most for a quote, about a day's: a coin that does not answer for longer loses the oldest. */
const RATES_HELD = 17_280;
/** Trades in a coin's first page. Most coins trade less between two checks, and reading more is most of a check's work. */
const FIRST_PAGE = 10;
/** Coins looked up in one read. */
const COINS_AT_A_TIME = 50;
/** A coin that gets no turn in this time tries again on the next tick. */
const TURN_MS = 60_000;

/** Where a coin's trades are read: a sale's coin has no list of its own, only its one pool's. Null for a coin with neither. */
export function tradeSourceOf({ card, venue, poolId }: ListedCoinMarket): TradeSource | null {
  if (card.presale_id === null) return { coinType: card.coin_type };
  const poolKey = `${venue}:${poolId}`;
  return POOL_KEY.test(poolKey) ? { poolKey } : null;
}

/** Each quote coin's dollar price as the indexer has it now, when it was published, and the indexer's own time: one snapshot. */
const RATES_SQL = `SELECT p.coin_type, w.market_timestamp_ms::text AS seen_ms, p.as_of_ms::text AS as_of_ms, trim_scale(p.usd_price)::text AS usd
  FROM unnest($1::text[]) AS asked(coin_type) CROSS JOIN chain_read_v1.watermark w
  CROSS JOIN ${displayPriceOf("asked.coin_type")} p WHERE p.usd_price > 0 AND w.market_timestamp_ms IS NOT NULL`;
assertChainReadThroughViews(RATES_SQL);

type RateRow = Readonly<{ coin_type: string; seen_ms: string; as_of_ms: string; usd: string }>;

/**
 * The rates of each quote coin that waiting alerts may still need. They are seen from tick to tick and live in this process
 * alone: of the time nothing watched, only the newest rate is known.
 */
function createRates(replica: () => ReadableDatabase) {
  const held = new Map<string, readonly QuoteRate[]>();
  return {
    of: (quote: string) => held.get(quote) ?? [],
    quotes: () => held.keys(),
    async observe(quotes: readonly string[]): Promise<void> {
      if (quotes.length === 0) return;
      const rows = await optionalSource("price_alert_rates", async () => (await replica().read<RateRow>(RATES_SQL, [quotes])).rows, []);
      for (const row of rows) {
        const rates = held.get(row.coin_type) ?? [];
        const rate = { asOf: Number(row.as_of_ms), seenAt: Number(row.seen_ms), usd: row.usd };
        const last = rates.at(-1);
        // A replica that is behind the one read before knows nothing new.
        if (last && (rate.asOf < last.asOf || rate.seenAt < last.seenAt)) continue;
        const same = last?.asOf === rate.asOf && last.usd === rate.usd;
        held.set(row.coin_type, [...(same ? rates.slice(0, -1) : rates.slice(-RATES_HELD)), rate]);
      }
    },
    /** Lets go of what was the newest rate only before a time, and of a quote that nothing waits for. */
    keep(since: (quote: string) => number): void {
      for (const [quote, rates] of held) {
        const from = since(quote);
        if (from === Infinity) held.delete(quote);
        else held.set(quote, rates.filter(({ seenAt }, index) => seenAt >= from || index === rates.length - 1));
      }
    },
  };
}

class TradesUnavailable extends Error {
  override readonly name = "PriceAlertTradesUnavailable";
}

class LeaseLost extends Error {
  override readonly name = "PriceAlertLeaseLost";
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
  /** Reads at a time. */
  coinsAtOnce: number;
}>;

/**
 * Watches every waiting price alert. Each coin's trades since its alerts were last checked are read once for all of them,
 * newest first, and judged in `reach.ts`, which also says how far each alert is checked. Nothing is saved of a check that
 * could not read all of it, so a failed, stopped or repeated check loses no trade and finds the same crossing again.
 */
export function createPriceAlertWatch({ waiting, coinsOf, replica, market, save, coinsAtOnce }: PriceAlertWatchDependencies) {
  const turns = createSemaphore(coinsAtOnce);
  /** The coins being checked, and the work that is doing it. */
  const running = new Set<string>();
  const going = new Set<Promise<void>>();
  const rates = createRates(replica);
  /** The quote of each coin looked up so far; null for one that is not listed. */
  const quoteOf = new Map<string, string | null>();

  async function checkCoin(coin: ListedCoinMarket, source: TradeSource, alerts: readonly StoredAlert[], signal: AbortSignal, held: () => boolean): Promise<void> {
    let check: ReturnType<typeof createCheck<StoredAlert>> | undefined;
    let before: string | undefined;
    // However many trades came since: a cap would have to skip some. A long way back holds up this one coin only.
    for (let limit = FIRST_PAGE; ; limit = Math.min(5 * limit, TRADE_PAGE.max)) {
      signal.throwIfAborted();
      const read = await readSizedTrades(source, { limit, before }, market());
      if (read.status === "unavailable" || read.data.kind === "refused" || read.provenance.timestampMs === null) throw new TradesUnavailable();
      check ??= createCheck(alerts, {
        through: read.provenance.timestampMs, rates: rates.of(coin.quote.coinType),
        decimals: coin.card.decimals, quote: coin.quote, circulating: coin.circulating,
      });
      // Nothing here can be judged now.
      if (check.whole()) return;
      const { trades, reachMs } = read.data.value;
      trades.forEach(check.trade);
      if (reachMs === null || check.whole()) break;
      before = trades.at(-1)?.cursor;
      // The rest was archived out of the engine's reach.
      if (!before) throw new TradesUnavailable();
    }
    const checks = check.done().filter(({ alert, checkedMs, reachedMs }) => reachedMs !== null || checkedMs - alert.checkedMs >= PRICE_ALERT_SAVE_MS);
    if (!checks.length) return;
    // Another process may have checked these since, knowing other rates.
    if (!held()) throw new LeaseLost();
    await save(checks);
    const reached = checks.filter(({ reachedMs }) => reachedMs !== null).length;
    if (reached) recordMetric("social.price_alerts_reached", { reached });
  }

  /** Runs one read's work when its turn comes. What fails is left for the next tick. */
  async function takeTurn(signal: AbortSignal, work: () => Promise<void>): Promise<void> {
    try {
      const release = await turns.acquire(TURN_MS);
      try {
        signal.throwIfAborted();
        await work();
      } finally {
        release();
      }
    } catch (error) {
      if (!signal.aborted) observeMetric("social.price_alert_check", { outcome: "failed", error: errorLabel(error) });
    }
  }

  /** Looks a few coins up in one read, then checks each in a turn of its own. */
  async function checkCoins(byCoin: ReadonlyMap<string, readonly StoredAlert[]>, signal: AbortSignal, held: () => boolean): Promise<void> {
    let coins: ReadonlyMap<string, ListedCoinMarket> = new Map();
    await takeTurn(signal, async () => {
      coins = await coinsOf([...byCoin.keys()]);
      for (const coinType of byCoin.keys()) quoteOf.set(coinType, coins.get(coinType)?.quote.coinType ?? quoteOf.get(coinType) ?? null);
      // The tick could not know these quotes. Read before the trades, so the trades reach the rates' time.
      await rates.observe([...new Set([...coins.values()].map(({ quote }) => quote.coinType))].filter((quote) => rates.of(quote).length === 0));
    });
    await Promise.all([...byCoin].map(async ([coinType, alerts]) => {
      const coin = coins.get(coinType);
      const source = coin && tradeSourceOf(coin);
      if (source) await takeTurn(signal, () => checkCoin(coin, source, alerts, signal, held));
      running.delete(coinType);
    }));
  }

  return {
    /** Starts a check of every coin that has none going. `held` says whether this process may still save what it finds. */
    async tick(signal: AbortSignal, held: () => boolean) {
      const byCoin = Map.groupBy(await waiting(), (alert) => alert.coin_type);
      for (const coinType of quoteOf.keys()) if (!byCoin.has(coinType)) quoteOf.delete(coinType);
      // A coin that was not looked up yet may need any of them.
      rates.keep((quote) => [...byCoin].reduce((since, [coinType, alerts]) =>
        !quoteOf.has(coinType) || quoteOf.get(coinType) === quote ? alerts.reduce((oldest, { checkedMs }) => Math.min(oldest, checkedMs), since) : since, Infinity));
      await rates.observe([...new Set([...quoteOf.values(), ...rates.quotes()])].filter((quote) => quote !== null));
      const idle = [...byCoin].filter(([coinType]) => !running.has(coinType));
      for (let index = 0; index < idle.length; index += COINS_AT_A_TIME) {
        const some = new Map(idle.slice(index, index + COINS_AT_A_TIME));
        for (const coinType of some.keys()) running.add(coinType);
        const work = checkCoins(some, signal, held).finally(() => going.delete(work));
        going.add(work);
      }
      return { coins: byCoin.size, checking: running.size };
    },
    /** Once the checks that are going have ended. */
    settled: async () => { await Promise.all(going); },
  };
}
