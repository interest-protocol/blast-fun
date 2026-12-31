import { errorLabel, observeMetric, recordMetric } from "@blast/core/lib/metrics.ts";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { POOL_KEY } from "@blast/core/modules/launchpad-contract/venues.ts";
import { TRADE_PAGE, type TradeSource } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { MarketDataDependencies } from "@blast/core/modules/read-routing/market-data.ts";
import type { ListedCoinMarket } from "../coin-theses/coins.ts";
import { optionalSource } from "../optional-source.ts";
import { createJudge } from "./reach.ts";
import { WATCH_ROWS, type CheckedAlert, type Saved, type StoredAlert, type WaitingCoin } from "./store.ts";
import { readMark, Walk, type Mark } from "./walk.ts";

/** How often the coins that traded are checked. */
export const PRICE_ALERT_TICK_MS = 5_000;
/** Coins read at a time, unless `BLAST_PRICE_ALERT_COINS_AT_ONCE` says otherwise. */
export const PRICE_ALERT_COINS_AT_ONCE = 8;
/** How far an alert's check is written down when nothing was reached: what a process that takes over reads again. */
export const PRICE_ALERT_SAVE_MS = 60_000;
/** A coin whose turn is due for longer than this is worth a warning: there are more coins than the watch keeps up with. */
export const PRICE_ALERT_WAIT_MS = 60_000;
/** Ticks after which a coin gets a turn though it did not trade: a minute's. */
const QUIET_TICKS = 12;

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

/** How much the watch reads. */
export type WatchLimits = Readonly<{
  /** Coins read at a time. */
  coinsAtOnce: number;
  /** Pages of trades that all turns of one tick may read together, and those of one turn. */
  pagesATick: number;
  pagesATurn: number;
  /** Trades in the first page back from now, and in the largest. Most coins trade less than the first between two turns. */
  firstPage: number;
  page: number;
  /** Alerts read or saved at a time. */
  alerts: number;
}>;
export const PRICE_ALERT_LIMITS: WatchLimits = {
  coinsAtOnce: PRICE_ALERT_COINS_AT_ONCE, pagesATick: 400, pagesATurn: 20, firstPage: 10, page: TRADE_PAGE.max, alerts: WATCH_ROWS,
};
/** A turn begins no other page after this long. */
const TURN_MS = 15_000;
/** The time that the first walk over old trades takes on, and the turns that each one after it should take. */
const FIRST_SPAN_MS = 60_000;
const WALK_TURNS = 4;

export type PriceAlertWatchDependencies = Readonly<{
  /** The coins that any account's alert waits on, on the primary. */
  waitingCoins: () => Promise<readonly WaitingCoin[]>;
  /** The next of every account's waiting alerts on a coin, by id after one, on the primary. */
  waitingAlerts: (coinType: string, after: string | null, limit: number) => Promise<readonly StoredAlert[]>;
  coinOf: (coinType: string) => Promise<ListedCoinMarket | null>;
  /** The replica: which coins traded, and when a checkpoint was. */
  replica: () => ReadableDatabase;
  /** This server's blast-infra: the trades. */
  market: () => MarketDataDependencies;
  /** Saves each check whose alert is still as it was when the check began. */
  save: (checks: readonly CheckedAlert[]) => Promise<Saved>;
  limits?: Partial<WatchLimits>;
}>;

/** How a coin catches up that has more trades to read than one turn may. */
type CatchUp = {
  /** Turns go to the newest trades and to the old ones by turns, so alerts set since then do not wait for the old ones. */
  next: "old" | "new";
  /** How far back the newest trades were read, and so where the next turn on them stops. Infinity when it should go all the way. */
  newFromMs: number;
  /** The time that one walk over the old trades takes on. */
  spanMs: number;
  /** The walk that is going, forwards from the alert furthest behind. */
  walk: Checking | null;
};

/** A walk, and what it finds for a coin's alerts. */
type Checking = Readonly<{ walk: Walk; judge: ReturnType<typeof createJudge<StoredAlert>> }>;

/** A coin's place in the line. */
type Place = {
  oldestMs: number;
  /** The tick from which it is its turn. The coin whose turn came first is read first. */
  due: number;
  /** Counts turns: of coins due at once, the one served longest ago is first. */
  served: number;
  /** How far its newest trades were read. */
  readTo: number | null;
  coin: ListedCoinMarket | null;
  /** The tick from which it is looked up again. */
  lookUp: number;
  catchUp: CatchUp | null;
};

function warnLate(waitedMs: number, due: number): void {
  try {
    console.warn(JSON.stringify({ level: "warn", metric: "social.price_alert_watch", message: "Price alerts are checked late: more coins wait than one process keeps up with.", outcome: "late", waitedMs, due }));
  } catch { /* A log sink failure must not affect the watch. */ }
}

/**
 * Watches every waiting price alert.
 *
 * Coins stand in one line. A coin is due at once when it traded, a tick after a turn that failed or has more to read, and a
 * minute after any other. The one that has been due the longest is next, whatever happened in its last turn, so each coin
 * waits at most until every other had one turn. A tick reads at most `pagesATick` pages of trades, and what is left stays in
 * the line.
 *
 * A turn reads the coin's newest trades, at most `pagesATurn` pages, back to where its alerts were checked, and holds all of
 * them against those (`reach.ts`). When there are too many, the turns go by turns to the newest trades and to the old ones.
 * The old ones are read in walks (`walk.ts`), each over a time that should take it a few turns, from the alert furthest
 * behind on. A walk goes on until it is done, over as many turns as it takes, and what it found is saved then. So a restart
 * loses the walk that was going, and none before it.
 *
 * Nothing is saved of an alert before all its trades up to there were read, or it says that some may be missing. Two processes
 * that check the same coin find the same, and the store takes only a check that goes on from where its alert stands, so it
 * does not matter which of them saves, or how late.
 */
export function createPriceAlertWatch({ waitingCoins, waitingAlerts, coinOf, replica, market, save, limits: given }: PriceAlertWatchDependencies) {
  const limits = { ...PRICE_ALERT_LIMITS, ...given };
  const places = new Map<string, Place>();
  /** The coins being read, and the workers that take them from the line. */
  const running = new Set<string>();
  const workers = new Set<Promise<void>>();
  /** The coins whose turn it is, and the pages of this tick that no turn has taken. */
  let line: string[] = [];
  let pagesLeft = 0;
  let ticks = 0;
  let turns = 0;

  /** Its coin with where it trades. That hardly changes, so it is asked for once a minute. */
  async function lookUp(coinType: string, place: Place): Promise<ListedCoinMarket | null> {
    if (place.lookUp <= ticks) {
      place.coin = await coinOf(coinType);
      place.lookUp = ticks + QUIET_TICKS;
    }
    return place.coin;
  }

  /** Starts a walk for all the alerts there are on a coin now. */
  async function check(coinType: string, { card, quote }: ListedCoinMarket, source: TradeSource, end: Mark | null, backTo: number): Promise<Checking> {
    const alerts: StoredAlert[] = [];
    for (;;) {
      const some = await waitingAlerts(coinType, alerts.at(-1)?.alertId ?? null, limits.alerts);
      alerts.push(...some);
      if (some.length < limits.alerts) break;
    }
    const judge = createJudge(alerts, { decimals: card.decimals, quoteDecimals: quote.decimals });
    const walk = new Walk({
      coinType, source, end, backTo, limits: { first: end ? limits.page : limits.firstPage, max: limits.page }, onTrades: judge.trades, onMissing: judge.missing,
    }, market(), replica);
    return { walk, judge };
  }

  /** Saves what a walk settled. Answers whether every check was taken. */
  async function settle({ walk, judge }: Checking, all = walk.count >= limits.page): Promise<boolean> {
    let taken = true;
    const checks = judge.settled(walk.from, walk.through)
      // An alert that only went on by less than a minute can be read again. Not so where that is much to read.
      .filter(({ alert, checkedMs, reachedMs, tradesLost }) => all || reachedMs !== null || tradesLost || checkedMs - alert.checkedMs >= PRICE_ALERT_SAVE_MS);
    for (let index = 0; index < checks.length; index += limits.alerts) {
      const some = checks.slice(index, index + limits.alerts);
      const { saved, reached, lost } = await save(some);
      taken &&= saved === some.length;
      if (reached) recordMetric("social.price_alerts_reached", { reached });
      if (lost) observeMetric("social.price_alert_check", { outcome: "trades_lost", alerts: lost });
    }
    return taken;
  }

  /** The walk over the old trades that is going, or the next one. Null when there is none to read before the newest ones. */
  async function oldWalk(coinType: string, { oldestMs }: Place, catchUp: CatchUp, coin: ListedCoinMarket, source: TradeSource): Promise<Checking | null> {
    if (catchUp.walk) return catchUp.walk;
    const mark = await readMark(replica(), "timestamp_ms", oldestMs + catchUp.spanMs) ?? await readMark(replica(), "newest", 0);
    if (!mark || mark.ms <= oldestMs) return null;
    return catchUp.walk = await check(coinType, coin, source, mark, oldestMs);
  }

  /** Goes on with the old trades. Answers whether there were any to read. */
  async function readOld(coinType: string, place: Place, catchUp: CatchUp, coin: ListedCoinMarket, source: TradeSource, more: () => boolean): Promise<boolean> {
    // Whatever becomes of this turn, the newest trades have the next one.
    catchUp.next = "new";
    const old = await oldWalk(coinType, place, catchUp, coin, source);
    if (!old) return false;
    const { walk } = old;
    const { from } = walk;
    await walk.go(more);
    if (walk.done) {
      catchUp.walk = null;
      // The two have met: the next turn may read all there is left.
      if (walk.through >= catchUp.newFromMs) catchUp.newFromMs = Infinity;
      // The next one takes on as much time as should take it that many turns, going by this one.
      catchUp.spanMs = Math.ceil(catchUp.spanMs * Math.min(16, Math.max(1 / 16, (WALK_TURNS * limits.pagesATurn * limits.page) / walk.count)));
      await settle(old, true);
      return true;
    }
    // Going by this turn it would take many more: a shorter one that ends sooner saves what it found sooner. Not so where it
    // got past a trade that cannot be read, which would only be tried again.
    const turnMs = Math.max(1, from - walk.from);
    if (!walk.leftOut && walk.from - place.oldestMs > 2 * WALK_TURNS * turnMs) [catchUp.walk, catchUp.spanMs] = [null, WALK_TURNS * turnMs];
    return true;
  }

  /** Reads the newest trades. Answers whether the coin has more to do than wait for new ones. */
  async function readNewest(coinType: string, place: Place, coin: ListedCoinMarket, source: TradeSource, more: () => boolean): Promise<boolean> {
    const { oldestMs, catchUp } = place;
    const readMs = Date.now();
    const checking = await check(coinType, coin, source, null, catchUp && catchUp.newFromMs < Infinity ? Math.max(oldestMs, catchUp.newFromMs) : oldestMs);
    const { walk } = checking;
    const failed = await walk.go(more).then(() => null, (error: unknown) => ({ error }));
    const taken = await settle(checking);
    place.catchUp = walk.from <= oldestMs ? null : { spanMs: FIRST_SPAN_MS, walk: null, ...catchUp, next: "old", newFromMs: Math.min(walk.from, walk.through) };
    if (failed) throw failed.error;
    // What was set or traded since its alerts were read is not judged yet.
    if (taken) place.readTo = Math.min(walk.through, readMs);
    return !taken || place.catchUp !== null;
  }

  /** One turn of a coin. Answers whether it has more to do than wait for new trades. */
  async function turnOf(coinType: string, place: Place, used: () => void, signal: AbortSignal): Promise<boolean> {
    const coin = await lookUp(coinType, place);
    const source = coin && tradeSourceOf(coin);
    if (!source) return false;
    signal.throwIfAborted();
    const began = performance.now();
    let pages = 1;
    used();
    const more = () => {
      signal.throwIfAborted();
      if (pages >= limits.pagesATurn || performance.now() - began > TURN_MS) return false;
      pages += 1;
      used();
      return true;
    };
    if (place.catchUp?.next === "old" && await readOld(coinType, place, place.catchUp, coin, source, more)) return true;
    return readNewest(coinType, place, coin, source, more);
  }

  /** Takes coins from the line, one after the other, while this tick has pages for a whole turn. */
  async function work(signal: AbortSignal): Promise<void> {
    while (!signal.aborted && pagesLeft >= limits.pagesATurn && line.length) {
      const coinType = line.shift()!;
      const place = places.get(coinType)!;
      let left = limits.pagesATurn;
      pagesLeft -= left;
      running.add(coinType);
      let soon = true;
      try {
        soon = await turnOf(coinType, place, () => { left -= 1; }, signal);
      } catch (error) {
        if (!signal.aborted) observeMetric("social.price_alert_check", { outcome: "failed", error: errorLabel(error) });
      } finally {
        running.delete(coinType);
        pagesLeft += left;
        place.served = turns += 1;
        place.due = ticks + (soon ? 1 : QUIET_TICKS);
      }
    }
  }

  /** Brings the line up to date: coins that wait or no longer do, and those that traded since their turn. */
  async function lineUp(): Promise<void> {
    const waiting = new Map((await waitingCoins()).map(({ coinType, oldestMs }) => [coinType, oldestMs]));
    for (const coinType of places.keys()) if (!waiting.has(coinType) && !running.has(coinType)) places.delete(coinType);
    for (const [coinType, oldestMs] of waiting) {
      const place = places.get(coinType);
      if (!place) places.set(coinType, { oldestMs, due: ticks, served: 0, readTo: null, coin: null, lookUp: 0, catchUp: null });
      else if (!running.has(coinType)) place.oldestMs = oldestMs;
    }
    const resting = [...places].flatMap(([coinType, { due, readTo }]) => (due > ticks && readTo !== null && !running.has(coinType) ? [[coinType, readTo] as const] : []));
    for (const coinType of await optionalSource("price_alert_trades", () => readTradedCoins(replica(), resting), [])) places.get(coinType)!.due = ticks;
    line = [...places].filter(([coinType, { due }]) => due <= ticks && !running.has(coinType))
      .toSorted(([, left], [, right]) => left.due - right.due || left.served - right.served).map(([coinType]) => coinType);
  }

  return {
    /** Lines the coins up and sees that workers take them. A coin whose turn is still going keeps it. */
    async tick(signal: AbortSignal) {
      ticks += 1;
      line = [];
      await lineUp();
      const due = line.length;
      const waitedMs = due ? (ticks - places.get(line[0]!)!.due) * PRICE_ALERT_TICK_MS : 0;
      if (waitedMs > PRICE_ALERT_WAIT_MS) warnLate(waitedMs, due);
      pagesLeft = limits.pagesATick - running.size * limits.pagesATurn;
      while (workers.size < limits.coinsAtOnce && workers.size < running.size + line.length) {
        const worker: Promise<void> = work(signal).finally(() => workers.delete(worker));
        workers.add(worker);
      }
      return { coins: places.size, due, waitedMs, checking: running.size };
    },
    /** Once the turns that are going have ended. */
    settled: async () => { await Promise.all(workers); },
  };
}
