import { errorLabel, observeMetric, recordMetric } from "@blast/core/lib/metrics.ts";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import { POOL_KEY } from "@blast/core/modules/launchpad-contract/venues.ts";
import { TRADE_PAGE, type TradeSource } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { MarketDataDependencies } from "@blast/core/modules/read-routing/market-data.ts";
import type { ListedCoinMarket } from "../coin-theses/coins.ts";
import { optionalSource } from "../optional-source.ts";
import { createJudge } from "./reach.ts";
import { readBack, type ReadBack } from "./read-back.ts";
import type { CoinState, CoinTurn, SavedTurn, Unread, WaitingCoin } from "./store.ts";

/** How often the coins that traded are checked. */
export const PRICE_ALERT_TICK_MS = 5_000;
/** Coins read at a time, unless `BLAST_PRICE_ALERT_COINS_AT_ONCE` says otherwise. */
export const PRICE_ALERT_COINS_AT_ONCE = 8;
/** A coin gets a turn at least this often, also when it did not trade. What it read is written down that often too. */
export const PRICE_ALERT_SAVE_MS = 60_000;
/** A coin whose turn is due for longer than this is worth a warning: there are more coins than the watch keeps up with. */
export const PRICE_ALERT_WAIT_MS = 60_000;
/** Trades that could not be read are asked for again after twice this, then twice as long each time, up to an hour. */
const AGAIN_MS = 5_000;
const LONGEST_AGAIN_MS = 3_600_000;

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
  return (await db.read<{ coin_type: string }>(TRADED_SQL, [since.map(([coinType]) => coinType), since.map(([, sinceMs]) => sinceMs)])).rows.map(({ coin_type }) => coin_type);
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
  /** Stretches of unread trades that are kept apart for one coin. With more, the two oldest become one, and what was read between them is read again. */
  unread: number;
}>;
export const PRICE_ALERT_LIMITS: WatchLimits = {
  coinsAtOnce: PRICE_ALERT_COINS_AT_ONCE, pagesATick: 400, pagesATurn: 20, firstPage: 50, page: TRADE_PAGE.max, unread: 8,
};
/** Of so many turns one goes to a coin that has more to read, however many others are due. */
const BEHIND_EVERY = 4;
/** A turn begins no other page after this long. */
const TURN_MS = 15_000;

export type PriceAlertWatchDependencies = Readonly<{
  /** The coins that any account's alert waits on, on the primary. */
  waitingCoins: () => Promise<readonly WaitingCoin[]>;
  /** One of them with its waiting alerts, on the primary. */
  coinState: (coinType: string) => Promise<CoinState | null>;
  coinOf: (coinType: string) => Promise<ListedCoinMarket | null>;
  /** The replica: which coins traded, and when an archive ended. */
  replica: () => ReadableDatabase;
  /** This server's blast-infra: the trades. */
  market: () => MarketDataDependencies;
  save: (turn: CoinTurn) => Promise<SavedTurn>;
  /** Leaves a coin that no alert waits on anymore. */
  drop: (coinType: string) => Promise<void>;
  limits?: Partial<WatchLimits>;
  now?: () => number;
}>;

/** The pages that a turn may read. */
type Pages = Readonly<{ left: () => boolean; take: () => boolean; unused: () => number }>;
/** What a turn found out, and whether that was much to read. */
type Turn = CoinTurn & Readonly<{ much: boolean }>;

/** A coin's place in the line. */
type Place = {
  /** When it is its turn. The coin whose turn came first is read first. */
  dueMs: number;
  /** Counts turns: of coins due at once, the one served longest ago is first. */
  served: number;
  /** How far its newest trades were read. */
  readMs: number;
  /** Whether it had more to read when its last turn ended. */
  behind: boolean;
  coin: ListedCoinMarket | null;
  /** When it is looked up again. */
  lookUpMs: number;
};

function warnLate(waitedMs: number, due: number): void {
  try {
    console.warn(JSON.stringify({ level: "warn", metric: "social.price_alert_watch", message: "Price alerts are checked late: more coins wait than one process keeps up with.", outcome: "late", waitedMs, due }));
  } catch { /* A log sink failure must not affect the watch. */ }
}

const olderOf = (left: string | null, right: string | null) => (left === null || (right !== null && compareEventCursors(right, left) < 0) ? right : left);

/** The unread trades that a coin's alerts need, the oldest first, and no more stretches of them than are kept. */
export function needed(unread: readonly Unread[], armedMs: number, most: number): readonly Unread[] {
  const some = unread.filter(({ toMs }) => toMs > armedMs).map((each) => ({ ...each, fromMs: Math.max(each.fromMs, armedMs) }))
    .toSorted((left, right) => compareEventCursors(left.before, right.before));
  while (some.length > most) {
    // Each begins at its own time, also an earlier one than an older stretch, when an alert was set late.
    const [old, next] = some.splice(0, 2) as [Unread, Unread];
    some.unshift({ ...next, toMs: Math.max(old.toMs, next.toMs), fromMs: Math.min(old.fromMs, next.fromMs), failed: olderOf(old.failed, next.failed) });
  }
  return some;
}

/**
 * Watches every waiting price alert.
 *
 * Coins stand in line. A coin is due at once when it traded, and a minute after its last turn when it did not. The one that
 * has been due the longest is next, whatever happened in its last turn, so each coin waits at most until every other had one
 * turn. A tick reads at most `pagesATick` pages of trades, and what is left stays in the line.
 *
 * A turn reads the coin's newest trades back to where the last turn began, and holds all its alerts against those
 * (`reach.ts`). What it does not get to, because there is too much of it or because it cannot be read, is written down as
 * unread, and the newest trades go on without it. With the pages that are left, a turn goes on with what is unread, the
 * newest first. THE rule: trades stay unread until they were read or no alert needs them, and an alert that needs one says
 * that it may have missed something. So they are asked for again and again, ever less often while that fails, and nothing is
 * passed over in silence.
 * A coin with more to read is due again at once. One turn in four is kept for those, so they catch up however many others
 * trade, and the others hardly wait for them.
 *
 * All of this is in the store, so a process that takes over goes on where the last one was. Two that read the same coin at once
 * do no harm (`saveTurn`).
 */
export function createPriceAlertWatch({ waitingCoins, coinState, coinOf, replica, market, save, drop, limits: given, now = Date.now }: PriceAlertWatchDependencies) {
  const limits = { ...PRICE_ALERT_LIMITS, ...given };
  const places = new Map<string, Place>();
  /** The coins being read, and the workers that take them from the line. */
  const running = new Set<string>();
  const workers = new Set<Promise<void>>();
  /** The coins whose turn it is, those with more to read apart, and the pages of this tick that no turn has taken. */
  let line: string[] = [];
  let behind: string[] = [];
  let pagesLeft = 0;
  let turns = 0;

  /** Its coin with where it trades. That hardly changes, so it is asked for once a minute. */
  async function lookUp(coinType: string, place: Place): Promise<ListedCoinMarket | null> {
    if (place.lookUpMs <= now()) {
      place.coin = await coinOf(coinType);
      place.lookUpMs = now() + PRICE_ALERT_SAVE_MS;
    }
    return place.coin;
  }

  /** What a read left unread of some trades, and when that is asked for again. */
  function leftOf({ rest, count, error }: ReadBack, fromMs: number, before?: Unread): readonly Unread[] {
    if (!rest) return [];
    // It got past a place where it failed before once it begins at an older one.
    const failed = before?.failed && compareEventCursors(rest.before, before.failed) >= 0 ? before.failed : null;
    if (error === undefined) return [{ ...rest, fromMs, failed, tries: 0, askMs: 0 }];
    observeMetric("social.price_alert_check", { outcome: "unread", error: errorLabel(error) });
    const tries = (count ? 0 : before?.tries ?? 0) + 1;
    return [{ ...rest, fromMs, failed: failed ?? rest.before, tries, askMs: now() + Math.min(LONGEST_AGAIN_MS, AGAIN_MS * 2 ** tries) }];
  }

  /** Reads a coin's newest trades and goes on with the unread ones, as far as it may, and holds its alerts against them. */
  async function read(state: CoinState, alerts: CoinState["alerts"], coin: ListedCoinMarket, source: TradeSource, pages: Pages): Promise<Turn> {
    const { readMs } = state;
    const judge = createJudge(alerts, { decimals: coin.card.decimals, quoteDecimals: coin.quote.decimals });
    const armedMs = alerts.reduce((first, alert) => Math.min(first, alert.armedMs), Infinity);
    const back = (start: Unread | null, backTo: number, first: number) =>
      readBack({ source, start, backTo, limits: { first, max: limits.page }, onTrades: judge.trades, more: pages.take }, market(), replica);

    const fromMs = Math.max(readMs, armedMs);
    const newest = await back(null, fromMs, limits.firstPage);
    if (newest.throughMs === null) throw newest.error;
    const { throughMs } = newest;
    const left: Unread[] = [];
    // The newest first: on a busy coin those are small and soon done, and the old ones have what is left.
    for (const some of needed(state.unread, armedMs, limits.unread).toReversed()) {
      if (some.askMs > now() || !pages.left()) left.unshift(some);
      // One trade shows whether it can be read now.
      else left.unshift(...leftOf(await back(some, some.fromMs, some.tries ? 1 : limits.page), some.fromMs, some));
    }
    const unread = needed([...left, ...leftOf(newest, fromMs)], armedMs, limits.unread);
    const reached = alerts.flatMap((alert) => {
      const reachedMs = judge.reached.get(alert.alertId);
      if (reachedMs === undefined) return [];
      return [{ alert, reachedMs, tradesLost: throughMs < reachedMs || unread.some(({ fromMs: from, toMs }) => toMs > alert.armedMs && from < reachedMs) }];
    });
    return { state, throughMs, unread, reached, much: newest.count >= limits.page };
  }

  /** Saves a turn. Answers how far the coin is read, null when another process went on with it meanwhile. */
  async function settle({ much, ...turn }: Turn): Promise<number | null> {
    const { state, throughMs, unread, reached } = turn;
    // A little time without anything in it can be read again. Not so where that is much to read.
    if (!much && !reached.length && throughMs - state.readMs < PRICE_ALERT_SAVE_MS && JSON.stringify(unread) === JSON.stringify(state.unread)) return throughMs;
    const saved = await save(turn);
    if (saved.reached) recordMetric("social.price_alerts_reached", { reached: saved.reached });
    return saved.readMs;
  }

  /** One turn of a coin. Answers whether it goes on at once, and else when it is due again. */
  async function turnOf(coinType: string, place: Place, pages: Pages): Promise<"more" | number> {
    const quietMs = now() + PRICE_ALERT_SAVE_MS;
    const state = await coinState(coinType);
    if (!state?.alerts.length) {
      await drop(coinType);
      return quietMs;
    }
    const coin = await lookUp(coinType, place);
    const source = coin && tradeSourceOf(coin);
    if (!source) return quietMs;
    // A level in another coin than the one it trades in now says nothing.
    const alerts = state.alerts.filter(({ quoteType }) => quoteType === null || quoteType === coin.quote.coinType);
    if (!alerts.length) return quietMs;
    const turn = await read(state, alerts, coin, source, pages);
    const readMs = await settle(turn);
    if (readMs === null) return now();
    place.readMs = readMs;
    if (turn.unread.some(({ askMs }) => askMs <= now())) return "more";
    // An alert that was set meanwhile needs trades that were read without it.
    return readMs < turn.throughMs ? now() : Math.min(quietMs, ...turn.unread.map(({ askMs }) => askMs));
  }

  /** The pages of one turn, which come out of the tick's. */
  function pagesOf(signal: AbortSignal): Pages {
    const began = performance.now();
    let used = 0;
    const left = () => used < limits.pagesATurn && performance.now() - began <= TURN_MS;
    return {
      left,
      take: () => {
        signal.throwIfAborted();
        if (!left()) return false;
        used += 1;
        return true;
      },
      unused: () => limits.pagesATurn - used,
    };
  }

  /** The next coin: every so often one that has more to read, and else one from the line, as long as there are both. */
  const next = () => (turns % BEHIND_EVERY === 0 ? behind.shift() ?? line.shift() : line.shift() ?? behind.shift());

  /** Takes coins, one after the other, while this tick has pages for a whole turn. */
  async function work(signal: AbortSignal): Promise<void> {
    while (!signal.aborted && pagesLeft >= limits.pagesATurn && line.length + behind.length) {
      const coinType = next()!;
      turns += 1;
      const place = places.get(coinType);
      if (!place) continue;
      const pages = pagesOf(signal);
      pagesLeft -= limits.pagesATurn;
      running.add(coinType);
      let due: "more" | number = now();
      try {
        due = await turnOf(coinType, place, pages);
      } catch (error) {
        if (!signal.aborted) observeMetric("social.price_alert_check", { outcome: "failed", error: errorLabel(error) });
      } finally {
        running.delete(coinType);
        pagesLeft += pages.unused();
        place.served = turns;
        place.behind = due === "more";
        place.dueMs = due === "more" ? now() : due;
        if (place.behind) behind.push(coinType);
      }
    }
  }

  /** Brings the line up to date: coins that wait or no longer do, and those that traded since their turn. */
  async function lineUp(): Promise<void> {
    const waiting = new Map((await waitingCoins()).map(({ coinType, readMs }) => [coinType, readMs]));
    for (const coinType of places.keys()) if (!waiting.has(coinType) && !running.has(coinType)) places.delete(coinType);
    // What another process read last is due since then.
    for (const [coinType, readMs] of waiting) if (!places.has(coinType)) places.set(coinType, { dueMs: Math.min(now(), readMs + PRICE_ALERT_SAVE_MS), served: 0, readMs, behind: false, coin: null, lookUpMs: 0 });
    const resting = [...places].flatMap(([coinType, { dueMs, readMs }]) => (dueMs > now() && !running.has(coinType) ? [[coinType, readMs] as const] : []));
    for (const coinType of await optionalSource("price_alert_trades", () => readTradedCoins(replica(), resting), [])) places.get(coinType)!.dueMs = now();
    const due = [...places].filter(([coinType, { dueMs }]) => dueMs <= now() && !running.has(coinType)).toSorted(([, left], [, right]) => left.dueMs - right.dueMs || left.served - right.served);
    line = due.filter(([, place]) => !place.behind).map(([coinType]) => coinType);
    behind = due.filter(([, place]) => place.behind).map(([coinType]) => coinType);
  }

  return {
    /** Lines the coins up and sees that workers take them. A coin whose turn is still going keeps it. */
    async tick(signal: AbortSignal) {
      [line, behind] = [[], []];
      await lineUp();
      const due = line.length + behind.length;
      const waitedMs = Math.max(0, ...[line, behind].flatMap(([first]) => (first ? now() - places.get(first)!.dueMs : [])));
      if (waitedMs > PRICE_ALERT_WAIT_MS) warnLate(waitedMs, due);
      pagesLeft = limits.pagesATick - running.size * limits.pagesATurn;
      while (workers.size < limits.coinsAtOnce && workers.size < running.size + line.length + behind.length) {
        const worker: Promise<void> = work(signal).finally(() => workers.delete(worker));
        workers.add(worker);
      }
      return { coins: places.size, due, waitedMs, checking: running.size };
    },
    /** Once the turns that are going have ended. */
    settled: async () => { await Promise.all(workers); },
  };
}
