import { errorLabel, observeMetric, recordMetric } from "@blast/core/lib/metrics.ts";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { POOL_KEY } from "@blast/core/modules/launchpad-contract/venues.ts";
import { readSizedTrades, TRADE_PAGE, type TradeSource } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { MarketDataDependencies } from "@blast/core/modules/read-routing/market-data.ts";
import { createSemaphore } from "@blast/server/lib/concurrency.ts";
import type { ListedCoinMarket } from "../coin-theses/coins.ts";
import { optionalSource } from "../optional-source.ts";
import { createCheck } from "./reach.ts";
import type { CheckedAlert, StoredAlert } from "./store.ts";

/** How often the coins that traded are checked. */
export const PRICE_ALERT_TICK_MS = 5_000;
/** Coins read at a time, unless `BLAST_PRICE_ALERT_COINS_AT_ONCE` says otherwise. */
export const PRICE_ALERT_COINS_AT_ONCE = 8;
/** How far an alert's check is written down when nothing was reached: what a process that takes over reads again. */
export const PRICE_ALERT_SAVE_MS = 60_000;
/** Ticks in which every quiet coin gets its turn too: a minute's. */
const ROUND_TICKS = 12;
/** Trades in a coin's first page. Most coins trade less between two checks, and reading more is most of a check's work. */
const FIRST_PAGE = 10;
/** A coin that gets no turn in this time waits for another tick. */
const TURN_MS = 60_000;

/**
 * Where the trades of a coin's chart are read. A launched coin's own list holds its curve and the pool it migrated to, which
 * is its chart. Any other coin's chart is one pool, and trades in its other pools are not on it. Null for a coin without one.
 */
export function tradeSourceOf({ card, launched, venue, poolId }: ListedCoinMarket): TradeSource | null {
  if (launched) return { coinType: card.coin_type };
  const poolKey = `${venue}:${poolId}`;
  return POOL_KEY.test(poolKey) ? { poolKey } : null;
}

/**
 * Which of some coins ($1) traded since a time of their own ($2), on a curve or in a pool. It only says which coins to read
 * first: the replica can be behind, so the quiet ones are read too, once a minute.
 */
const TRADED_SQL = `SELECT asked.coin_type FROM unnest($1::text[], $2::bigint[]) AS asked(coin_type, since_ms)
  WHERE EXISTS (SELECT 1 FROM chain_read_v1.dex_swap_volume s WHERE s.coin_type = asked.coin_type AND s.timestamp_ms >= asked.since_ms)
    OR EXISTS (SELECT 1 FROM chain_read_v1.activity a WHERE a.coin_type = asked.coin_type AND a.timestamp_ms >= asked.since_ms AND a.venue = 'blast_curve')`;
assertChainReadThroughViews(TRADED_SQL);

export async function readTradedCoins(db: ReadableDatabase, since: readonly (readonly [coinType: string, sinceMs: number])[]): Promise<string[]> {
  if (since.length === 0) return [];
  return (await db.read<{ coin_type: string }>(TRADED_SQL, [since.map(([coinType]) => coinType), since.map(([, sinceMs]) => sinceMs)])).rows.map(({ coin_type }) => coin_type);
}

class TradesUnavailable extends Error {
  override readonly name = "PriceAlertTradesUnavailable";
}

export type PriceAlertWatchDependencies = Readonly<{
  /** The coins that any account's alert waits on, on the primary. */
  waitingCoins: () => Promise<readonly string[]>;
  /** Every account's waiting alerts on some coins, on the primary. */
  waitingAlerts: (coinTypes: readonly string[]) => Promise<readonly StoredAlert[]>;
  coinOf: (coinType: string) => Promise<ListedCoinMarket | null>;
  /** The replica: which coins traded. */
  replica: () => ReadableDatabase;
  /** This server's blast-infra: the trades. */
  market: () => MarketDataDependencies;
  /** Saves each check whose alert is still as it was when the check began. */
  save: (checks: readonly CheckedAlert[]) => Promise<unknown>;
  /** Reads at a time. */
  coinsAtOnce: number;
}>;

/**
 * Watches every waiting price alert. A coin's trades since its alerts were last checked are read once for all of them, newest
 * first, and judged in `reach.ts`. Nothing is saved of a check that could not read all of it, so a failed or stopped check
 * loses no trade and finds the same crossing again. Two processes that check the same coin find the same, and the store takes
 * only a check that goes on from where its alert stands, so it does not matter which of them saves, or how late.
 */
export function createPriceAlertWatch({ waitingCoins, waitingAlerts, coinOf, replica, market, save, coinsAtOnce }: PriceAlertWatchDependencies) {
  const turns = createSemaphore(coinsAtOnce);
  /** The coins being checked, and the work that is doing it. */
  const running = new Set<string>();
  const going = new Set<Promise<void>>();
  /**
   * How far each coin's trades were read by this process, or null when no read has worked yet, the longest untried coin
   * first. It only decides which coins get a turn: what an alert was checked for is what the store says.
   */
  const readTo = new Map<string, number | null>();

  /** A page of trades, and the time up to which its engine had them all. */
  async function readPage(source: TradeSource, limit: number, before: string | undefined) {
    const read = await readSizedTrades(source, { limit, before }, market());
    const { checkpoint, timestampMs: servedMs } = read.provenance;
    if (read.status === "unavailable" || read.data.kind === "refused" || checkpoint === null || servedMs === null) throw new TradesUnavailable();
    // Another engine answered, which has not got as far as the page before: trades between the two would be missing.
    if (before && Number(before.split(":")[0]) > checkpoint) throw new TradesUnavailable();
    return { ...read.data.value, servedMs };
  }

  /** How far the coin's trades were read, or null when nothing on it can be judged now. */
  async function checkCoin(coinType: string, alerts: readonly StoredAlert[], signal: AbortSignal): Promise<number | null> {
    const coin = await coinOf(coinType);
    const source = coin && tradeSourceOf(coin);
    if (!source) return null;
    let through = 0;
    let check: ReturnType<typeof createCheck<StoredAlert>> | undefined;
    let before: string | undefined;
    // However many trades came since: a cap would have to skip some. A long way back holds up this one coin only.
    for (let limit = FIRST_PAGE; ; limit = Math.min(5 * limit, TRADE_PAGE.max)) {
      signal.throwIfAborted();
      const { trades, reachMs, servedMs } = await readPage(source, limit, before);
      if (!check) {
        through = servedMs;
        check = createCheck(alerts, { through, decimals: coin.card.decimals, quoteDecimals: coin.quote.decimals, circulating: coin.circulating });
      }
      // Nothing here can be judged now.
      if (check.whole()) return null;
      trades.forEach(check.trade);
      if (reachMs === null || check.whole()) break;
      before = trades.at(-1)?.cursor;
      // The rest was archived out of the engine's reach.
      if (!before) throw new TradesUnavailable();
    }
    const checks = check.done().filter(({ alert, checkedMs, reachedMs }) => reachedMs !== null || checkedMs - alert.checkedMs >= PRICE_ALERT_SAVE_MS);
    if (checks.length) await save(checks);
    const reached = checks.filter(({ reachedMs }) => reachedMs !== null).length;
    if (reached) recordMetric("social.price_alerts_reached", { reached });
    return through;
  }

  /** Checks a coin when its turn comes. What fails is left for another tick. */
  async function takeTurn(coinType: string, alerts: readonly StoredAlert[], signal: AbortSignal): Promise<void> {
    try {
      const release = await turns.acquire(TURN_MS);
      try {
        signal.throwIfAborted();
        const through = await checkCoin(coinType, alerts, signal);
        if (through !== null) readTo.set(coinType, through);
      } finally {
        release();
      }
    } catch (error) {
      if (!signal.aborted) observeMetric("social.price_alert_check", { outcome: "failed", error: errorLabel(error) });
    } finally {
      running.delete(coinType);
    }
  }

  /** The coins whose turn it is: new ones, those that traded since they were read, and a share of the quiet ones. */
  async function due(coinTypes: readonly string[]): Promise<ReadonlySet<string>> {
    const waiting = new Set(coinTypes);
    for (const coinType of readTo.keys()) if (!waiting.has(coinType)) readTo.delete(coinType);
    const fresh = coinTypes.filter((coinType) => !readTo.has(coinType));
    const idle = [...readTo].filter(([coinType]) => !running.has(coinType));
    const read = idle.filter((entry): entry is [string, number] => entry[1] !== null);
    const traded = await optionalSource("price_alert_trades", () => readTradedCoins(replica(), read), []);
    const share = idle.slice(0, Math.ceil(coinTypes.length / ROUND_TICKS)).map(([coinType]) => coinType);
    return new Set([...fresh, ...traded, ...share]);
  }

  return {
    /** Starts a check of each coin whose turn it is, unless its last one is still going. */
    async tick(signal: AbortSignal) {
      const coinTypes = await waitingCoins();
      const chosen = await due(coinTypes);
      const byCoin = Map.groupBy(chosen.size ? await waitingAlerts([...chosen]) : [], (alert) => alert.coin_type);
      // In the order they were chosen: those that traded go before the quiet ones.
      for (const coinType of chosen) {
        const alerts = byCoin.get(coinType);
        if (!alerts || running.has(coinType)) continue;
        const last = readTo.get(coinType) ?? null;
        readTo.delete(coinType);
        readTo.set(coinType, last);
        running.add(coinType);
        const work = takeTurn(coinType, alerts, signal).finally(() => going.delete(work));
        going.add(work);
      }
      return { coins: coinTypes.length, checking: running.size };
    },
    /** Once the checks that are going have ended. */
    settled: async () => { await Promise.all(going); },
  };
}
