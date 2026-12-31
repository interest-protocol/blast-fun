import { errorLabel, observeMetric, recordMetric } from "@blast/core/lib/metrics.ts";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import { POOL_KEY } from "@blast/core/modules/launchpad-contract/venues.ts";
import { readSizedTrades, TRADE_PAGE, type TradeSource } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { MarketDataDependencies } from "@blast/core/modules/read-routing/market-data.ts";
import { createSemaphore } from "@blast/server/lib/concurrency.ts";
import type { ListedCoinMarket } from "../coin-theses/coins.ts";
import { optionalSource } from "../optional-source.ts";
import { createCheck } from "./reach.ts";
import { standingOf, WATCH_ROWS, type CheckedAlert, type StoredAlert } from "./store.ts";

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
/** Pages that one walk reads in a turn: up to some 3,700 trades. A longer way back goes on in the coin's next turn. */
export const PRICE_ALERT_PAGES_A_TURN = 20;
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

const chunksOf = <T>(rows: readonly T[]): (readonly T[])[] => Array.from({ length: Math.ceil(rows.length / WATCH_ROWS) }, (_, index) => rows.slice(index * WATCH_ROWS, (index + 1) * WATCH_ROWS));

/**
 * Which of some coins ($1) traded since a time of their own ($2), on a curve or in a pool. It only says which coins to read
 * first: the replica can be behind, so the quiet ones are read too, once a minute.
 */
const TRADED_SQL = `SELECT asked.coin_type FROM unnest($1::text[], $2::bigint[]) AS asked(coin_type, since_ms)
  WHERE EXISTS (SELECT 1 FROM chain_read_v1.dex_swap_volume s WHERE s.coin_type = asked.coin_type AND s.timestamp_ms >= asked.since_ms)
    OR EXISTS (SELECT 1 FROM chain_read_v1.activity a WHERE a.coin_type = asked.coin_type AND a.timestamp_ms >= asked.since_ms AND a.venue = 'blast_curve')`;
assertChainReadThroughViews(TRADED_SQL);

export async function readTradedCoins(db: ReadableDatabase, since: readonly (readonly [coinType: string, sinceMs: number])[]): Promise<string[]> {
  const traded: string[] = [];
  for (const some of chunksOf(since)) {
    traded.push(...(await db.read<{ coin_type: string }>(TRADED_SQL, [some.map(([coinType]) => coinType), some.map(([, sinceMs]) => sinceMs)])).rows.map(({ coin_type }) => coin_type));
  }
  return traded;
}

/** The first checkpoint from one on ($1) that the replica holds. */
const CHECKPOINT_TIME_SQL = "SELECT timestamp_ms::text FROM chain_read_v1.checkpoint_headers WHERE checkpoint >= $1::bigint ORDER BY checkpoint LIMIT 1";
assertChainReadThroughViews(CHECKPOINT_TIME_SQL);

/** A time by which a checkpoint had passed, or null while the replica has none from it on. */
export async function readCheckpointTime(db: ReadableDatabase, checkpoint: string): Promise<number | null> {
  const found = (await db.read<{ timestamp_ms: string }>(CHECKPOINT_TIME_SQL, [checkpoint])).rows[0];
  return found ? Number(found.timestamp_ms) : null;
}

class TradesUnavailable extends Error {
  override readonly name = "PriceAlertTradesUnavailable";
}

export type PriceAlertWatchDependencies = Readonly<{
  /** The coins that any account's alert waits on, on the primary. */
  waitingCoins: () => Promise<readonly string[]>;
  /** Every account's waiting alerts on a coin, on the primary. */
  waitingAlerts: (coinType: string) => Promise<readonly StoredAlert[]>;
  coinOf: (coinType: string) => Promise<ListedCoinMarket | null>;
  /** The replica: which coins traded, and when a checkpoint was. */
  replica: () => ReadableDatabase;
  /** This server's blast-infra: the trades. */
  market: () => MarketDataDependencies;
  /** Saves each check whose alert is still as it was when the check began. */
  save: (checks: readonly CheckedAlert[]) => Promise<unknown>;
  /** Reads at a time. */
  coinsAtOnce: number;
  pagesATurn?: number;
}>;

/** A way back through a coin's trades, for the alerts that began it. */
type Walk = {
  /** Where the trades are read, as text. */
  readonly source: string;
  readonly check: ReturnType<typeof createCheck<StoredAlert>>;
  limit: number;
  /** The last trade handed over. */
  before: string | undefined;
  /** All that the engine still has was read. The alerts left need trades from before that, which nobody can read anymore. */
  over: boolean;
};

/**
 * Watches every waiting price alert. A coin's trades since its alerts were last checked are read once for all of them, newest
 * first, and judged in `reach.ts`, each alert as soon as all it needs was read. Nothing is saved of an alert before that, so a
 * failed or stopped check loses no trade and finds the same crossing again. A long way back is walked over several turns,
 * while newer alerts on the coin go on; this process remembers where it was, and one that takes over starts the walk again.
 * Two processes that check the same coin find the same, and the store takes only a check that goes on from where its alert
 * stands, so it does not matter which of them saves, or how late.
 */
export function createPriceAlertWatch({ waitingCoins, waitingAlerts, coinOf, replica, market, save, coinsAtOnce, pagesATurn = PRICE_ALERT_PAGES_A_TURN }: PriceAlertWatchDependencies) {
  const turns = createSemaphore(coinsAtOnce);
  /** The coins being checked, and the work that is doing it. */
  const running = new Set<string>();
  const going = new Set<Promise<void>>();
  /**
   * How far each coin's trades were read by this process, or null when no read has worked yet, the longest untried coin
   * first. It only decides which coins get a turn: what an alert was checked for is what the store says.
   */
  const readTo = new Map<string, number | null>();
  /** The walks of each coin that have alerts left. */
  const walks = new Map<string, readonly Walk[]>();

  /** A page of trades, and the time up to which its engine had them all. */
  async function readPage(source: TradeSource, limit: number, before: string | undefined) {
    const read = await readSizedTrades(source, { limit, before }, market());
    const { checkpoint, timestampMs: servedMs } = read.provenance;
    if (read.status === "unavailable" || read.data.kind === "refused" || checkpoint === null || servedMs === null) throw new TradesUnavailable();
    // Another engine answered, which has not got as far as the page before: trades between the two would be missing.
    if (before && Number(before.split(":")[0]) > checkpoint) throw new TradesUnavailable();
    return { ...read.data.value, servedMs };
  }

  /** Saves what was found, except that an alert went on by less than a minute. */
  async function keep(judged: readonly CheckedAlert[]): Promise<void> {
    const checks = judged.filter(({ alert, checkedMs, reachedMs }) => reachedMs !== null || checkedMs - alert.checkedMs >= PRICE_ALERT_SAVE_MS);
    for (const some of chunksOf(checks)) await save(some);
    const reached = checks.filter(({ reachedMs }) => reachedMs !== null).length;
    if (reached) recordMetric("social.price_alerts_reached", { reached });
  }

  /** Takes a page into a walk, and saves the alerts that needed no more than this. */
  async function take(walk: Walk, { trades, reachMs, archivedBefore: cut }: Awaited<ReturnType<typeof readPage>>): Promise<void> {
    // The engine has every trade from the cut on. What it may still have from before that has gaps.
    const held = cut ? trades.filter(({ cursor }) => compareEventCursors(cursor, cut) >= 0) : trades;
    walk.check.trades(held);
    walk.before = held.at(-1)?.cursor ?? walk.before;
    walk.limit = Math.min(5 * walk.limit, TRADE_PAGE.max);
    if (reachMs === null) walk.check.allSince(0);
    await keep(walk.check.take());
    if (!cut || walk.check.open().size === 0) return;
    const cutMs = await readCheckpointTime(replica(), cut.split(":")[0]!);
    if (cutMs === null) throw new TradesUnavailable();
    // What was archived came no later than the cut, in the same millisecond at most.
    walk.check.allSince(cutMs + 1);
    walk.over = true;
    await keep(walk.check.take());
    if (walk.check.open().size) observeMetric("social.price_alert_check", { outcome: "archived", alerts: walk.check.open().size });
  }

  /** Goes on with a walk until all of its alerts are judged, or it had its share of this turn. */
  async function goOn(walk: Walk, source: TradeSource, pages: number, signal: AbortSignal): Promise<void> {
    for (let left = pages; left > 0 && !walk.over && walk.check.open().size; left -= 1) {
      signal.throwIfAborted();
      await take(walk, await readPage(source, walk.limit, walk.before));
    }
  }

  /** The coin's walks that some alert still stands on, and the alerts that are on none. */
  function sortOut(coinType: string, source: string, alerts: readonly StoredAlert[]) {
    const fresh = new Map(alerts.map((alert) => [standingOf(alert), alert]));
    const going = (walks.get(coinType) ?? []).filter((walk) => {
      if (walk.source !== source) return false;
      walk.check.keep((alert) => fresh.delete(standingOf(alert)));
      return walk.check.open().size > 0;
    });
    return { fresh: [...fresh.values()], going };
  }

  /** One turn of a coin. Answers how far its trades were read, or null when no alert on it was new to this turn. */
  async function checkCoin(coinType: string, signal: AbortSignal): Promise<number | null> {
    const coin = await coinOf(coinType);
    const source = coin && tradeSourceOf(coin);
    if (!source) return null;
    const place = JSON.stringify(source);
    const { fresh, going } = sortOut(coinType, place, await waitingAlerts(coinType));
    walks.set(coinType, going);
    let through: number | null = null;
    if (fresh.length) {
      signal.throwIfAborted();
      const page = await readPage(source, FIRST_PAGE, undefined);
      through = page.servedMs;
      const check = createCheck(fresh, { through, decimals: coin.card.decimals, quoteDecimals: coin.quote.decimals });
      const walk: Walk = { source: place, check, limit: FIRST_PAGE, before: undefined, over: false };
      walks.set(coinType, [walk, ...going]);
      await take(walk, page);
      await goOn(walk, source, pagesATurn - 1, signal);
    }
    for (const walk of going) await goOn(walk, source, pagesATurn, signal);
    return through;
  }

  /** Checks a coin when its turn comes. What fails is left for another tick. */
  async function takeTurn(coinType: string, signal: AbortSignal): Promise<void> {
    try {
      const release = await turns.acquire(TURN_MS);
      try {
        signal.throwIfAborted();
        const through = await checkCoin(coinType, signal);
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

  /** The coins whose turn it is: new ones, those that traded since they were read, those with a walk to go on with, and a share of the quiet ones. */
  async function due(coinTypes: readonly string[]): Promise<ReadonlySet<string>> {
    const waiting = new Set(coinTypes);
    for (const known of [readTo, walks]) for (const coinType of known.keys()) if (!waiting.has(coinType)) known.delete(coinType);
    const fresh = coinTypes.filter((coinType) => !readTo.has(coinType));
    const idle = [...readTo].filter(([coinType]) => !running.has(coinType));
    const read = idle.filter((entry): entry is [string, number] => entry[1] !== null);
    const traded = await optionalSource("price_alert_trades", () => readTradedCoins(replica(), read), []);
    const underway = [...walks].filter(([, ways]) => ways.some(({ over, check }) => !over && check.open().size)).map(([coinType]) => coinType);
    const share = idle.slice(0, Math.ceil(coinTypes.length / ROUND_TICKS)).map(([coinType]) => coinType);
    return new Set([...fresh, ...traded, ...underway, ...share]);
  }

  return {
    /** Starts a check of each coin whose turn it is, unless its last one is still going. */
    async tick(signal: AbortSignal) {
      const coinTypes = await waitingCoins();
      const chosen = await due(coinTypes);
      // In the order they were chosen: those that traded go before the quiet ones.
      for (const coinType of chosen) {
        if (running.has(coinType)) continue;
        const last = readTo.get(coinType) ?? null;
        readTo.delete(coinType);
        readTo.set(coinType, last);
        running.add(coinType);
        const work = takeTurn(coinType, signal).finally(() => going.delete(work));
        going.add(work);
      }
      return { coins: coinTypes.length, checking: running.size };
    },
    /** Once the checks that are going have ended. */
    settled: async () => { await Promise.all(going); },
  };
}
