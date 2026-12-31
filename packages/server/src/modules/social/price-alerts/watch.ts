import { errorLabel, observeMetric, recordMetric } from "@blast/core/lib/metrics.ts";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { POOL_KEY } from "@blast/core/modules/launchpad-contract/venues.ts";
import { TRADE_PAGE, type TradeSource } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { MarketDataDependencies } from "@blast/core/modules/read-routing/market-data.ts";
import type { ListedCoinMarket } from "../coin-theses/coins.ts";
import { optionalSource } from "../optional-source.ts";
import { judgeAlerts } from "./reach.ts";
import { WATCH_ROWS, type CheckedAlert, type Saved, type StoredAlert, type WaitingCoin } from "./store.ts";
import { readMark, readStretch, type Mark } from "./stretch.ts";

/** How often the coins that traded are checked. */
export const PRICE_ALERT_TICK_MS = 5_000;
/** Coins read at a time, unless `BLAST_PRICE_ALERT_COINS_AT_ONCE` says otherwise. */
export const PRICE_ALERT_COINS_AT_ONCE = 8;
/** How far an alert's check is written down when nothing was reached: what a process that takes over reads again. */
export const PRICE_ALERT_SAVE_MS = 60_000;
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
  /** Alerts judged at a time, and how many times that a turn goes on with. */
  alerts: number;
  alertPagesATurn: number;
}>;
export const PRICE_ALERT_LIMITS: WatchLimits = {
  coinsAtOnce: PRICE_ALERT_COINS_AT_ONCE, pagesATick: 400, pagesATurn: 20, firstPage: 10, page: TRADE_PAGE.max, alerts: WATCH_ROWS, alertPagesATurn: 20,
};
/** A turn begins no other page after this long. */
const TURN_MS = 15_000;
/** The time that a turn on old trades takes on when there is nothing to tell it from. */
const FIRST_SPAN_MS = 60_000;

export type PriceAlertWatchDependencies = Readonly<{
  /** The coins that any account's alert waits on, on the primary. */
  waitingCoins: () => Promise<readonly WaitingCoin[]>;
  /** The next of every account's waiting alerts on a coin, by id after one, on the primary. */
  waitingAlerts: (coinType: string, after: string | null, limit: number) => Promise<readonly StoredAlert[]>;
  /** How far the furthest behind of a coin's alerts was checked, among those checked at least up to a time. */
  oldestSince: (coinType: string, sinceMs: number) => Promise<number | null>;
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
type CatchUp = Readonly<{
  /** Turns go to the newest trades and to the old ones by turns, so alerts set since then do not wait for the old ones. */
  next: "old" | "new";
  /** The time that one turn takes on, longer after each that worked and shorter after each that did not. */
  spanMs: number;
  /** Where the last turn on old trades ended if they could not all be read: the next one from the same place ends sooner. */
  failedMs: number | null;
  /** Where the next turn on old trades begins, unless all alerts are further. */
  startMs: number;
  /** How far back the last turn on the newest trades got: Infinity if not even the newest one could be read. */
  newFromMs: number;
}>;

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
  /** The last alert of a turn that could not go through all of them. */
  after: string | null;
};

type Turn = Readonly<{ startMs: number; stretch: Awaited<ReturnType<typeof readStretch>> }>;

/** What a turn on the newest trades leaves for the next one, once all alerts were held against what it read. */
function afterNew(last: CatchUp | null, oldestMs: number, { from, through }: Turn["stretch"]): CatchUp | null {
  if (from <= oldestMs) return null;
  const startMs = last?.startMs ?? 0;
  if (from === Infinity) {
    // Those before it may still be read. With no checkpoint yet where the old ones should end, they end sooner.
    const spanMs = last?.next === "old" ? halfOf(last.spanMs) : last?.spanMs ?? FIRST_SPAN_MS;
    return { next: "old", spanMs, failedMs: null, startMs, newFromMs: Infinity };
  }
  // As much time as half of what it got through is likely to fit into one turn.
  return { next: "old", spanMs: last?.spanMs ?? halfOf(through - from), failedMs: last?.failedMs ?? null, startMs, newFromMs: Math.min(from, through) };
}

/** The same for a turn on the old trades before `end`. `page` is the most trades in a page. */
function afterOld(last: CatchUp, end: Mark, { startMs, stretch: { from, through, error, trades } }: Turn, page: number): CatchUp {
  const { spanMs, failedMs } = last;
  const next = { ...last, next: "new", failedMs: null } as const;
  if (from <= startMs) {
    // Trades of one page leave room for many times as many in a turn. If it failed before, up to there: that may work now.
    const longerMs = (trades.length > page ? 2 : 16) * spanMs;
    return { ...next, startMs: through, spanMs: failedMs !== null && failedMs > through ? Math.min(longerMs, failedMs - through) : longerMs };
  }
  // What is still too much in the shortest time is left behind for now, so it does not hold up the alerts after it. The time
  // stays short: those that were set before the coin traded again need the same trade, and so each costs one turn.
  if (spanMs === 1) return { ...next, startMs: end.ms };
  // Too much for one turn, or something that cannot be read: a shorter time comes next, which gets to all that is before it.
  return error === undefined ? { ...next, spanMs: halfOf(Math.min(spanMs, end.ms - from)) } : { ...next, spanMs: halfOf(spanMs), failedMs: end.ms };
}

const halfOf = (ms: number) => Math.max(1, Math.floor(ms / 2));

/**
 * Watches every waiting price alert.
 *
 * Coins stand in one line. A coin is due at once when it traded, a tick after a turn that failed or has more to read, and a
 * minute after any other. The one that has been due the longest is next, whatever happened in its last turn, so each coin
 * waits at most until every other had one turn. A tick reads at most `pagesATick` pages of trades, and what is left stays in
 * the line.
 *
 * A turn reads one stretch of the coin's trades, at most `pagesATurn` pages, and holds all the coin's alerts against it
 * (`reach.ts`). That is mostly the newest trades, back to where the alerts were checked. When there are too many, the turns go
 * by turns to the newest and to the oldest that are needed, which are read a shorter time at once and forwards. Each such time
 * is saved when it is read, so however much there is, a stop or a restart loses at most one turn.
 *
 * Nothing is saved of an alert before all its trades up to there were read. Two processes that check the same coin find the
 * same, and the store takes only a check that goes on from where its alert stands, so it does not matter which of them saves,
 * or how late.
 */
export function createPriceAlertWatch({ waitingCoins, waitingAlerts, oldestSince, coinOf, replica, market, save, limits: given }: PriceAlertWatchDependencies) {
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

  /** The old trades to read next, or null when the newest are next. */
  async function oldTrades(coinType: string, place: Place): Promise<Readonly<{ end: Mark; startMs: number }> | null> {
    const { oldestMs, catchUp } = place;
    if (catchUp?.next !== "old") return null;
    const { startMs: began, failedMs, newFromMs } = catchUp;
    // The rest of the alerts get the same trades as the first of them did.
    const further = place.after !== null ? began : began > oldestMs ? await oldestSince(coinType, began) : oldestMs;
    // Once it is where the newest trades were read to, it begins again with the alert furthest behind.
    const startMs = further === null || further >= newFromMs ? oldestMs : further;
    if (startMs >= newFromMs) return null;
    for (let { spanMs } = catchUp; ; spanMs = halfOf(spanMs)) {
      place.catchUp = { ...catchUp, startMs, spanMs };
      const end = await readMark(replica(), "timestamp_ms", Math.min(startMs + spanMs, newFromMs));
      // Checkpoints can be further apart than that, and ending where it failed would fail again.
      if (!end || spanMs === 1 || failedMs === null || startMs >= failedMs || end.ms < failedMs) return end && { end, startMs };
    }
  }

  /** The stretch of trades that is this turn's. */
  async function read(coinType: string, place: Place, source: TradeSource, used: () => void, signal: AbortSignal): Promise<Turn & Readonly<{ end: Mark | null }>> {
    const old = await oldTrades(coinType, place);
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
    const { oldestMs, catchUp } = place;
    const startMs = old?.startMs ?? (catchUp && catchUp.newFromMs < Infinity ? Math.max(oldestMs, catchUp.newFromMs) : oldestMs);
    const stretch = await readStretch({
      source, end: old?.end ?? null, backTo: startMs, limits: { first: old ? limits.page : limits.firstPage, max: limits.page }, more,
    }, market(), replica);
    return { end: old?.end ?? null, startMs, stretch };
  }

  /** Holds the coin's alerts against a stretch. Answers whether every check that was saved was taken. */
  async function judge(coinType: string, place: Place, { card, quote }: ListedCoinMarket, { end, stretch }: Turn & Readonly<{ end: Mark | null }>): Promise<boolean> {
    let taken = true;
    for (let count = 0; count < limits.alertPagesATurn; count += 1) {
      const alerts = await waitingAlerts(coinType, place.after, limits.alerts);
      const checks = judgeAlerts(alerts, stretch, { decimals: card.decimals, quoteDecimals: quote.decimals })
        // An alert that only went on by less than a minute can be read again. Not so where that is much to read.
        .filter(({ alert, checkedMs, reachedMs, tradesLost }) => end || reachedMs !== null || tradesLost || checkedMs - alert.checkedMs >= PRICE_ALERT_SAVE_MS);
      if (checks.length) {
        const { saved, reached } = await save(checks);
        taken &&= saved === checks.length;
        if (reached) recordMetric("social.price_alerts_reached", { reached });
        const lost = checks.filter(({ tradesLost }) => tradesLost).length;
        if (lost) observeMetric("social.price_alert_check", { outcome: "trades_lost", alerts: lost });
      }
      place.after = alerts.length < limits.alerts ? null : alerts.at(-1)!.alertId;
      if (place.after === null) break;
    }
    return taken;
  }

  /** One turn of a coin. Answers whether it has more to do than wait for new trades. */
  async function turnOf(coinType: string, place: Place, used: () => void, signal: AbortSignal): Promise<boolean> {
    const coin = await lookUp(coinType, place);
    const source = coin && tradeSourceOf(coin);
    if (!source) return false;
    signal.throwIfAborted();
    const turn = await read(coinType, place, source, used, signal);
    const taken = await judge(coinType, place, coin, turn);
    // Alerts that were not held against it yet need the same trades again.
    if (place.after !== null) return true;
    place.catchUp = turn.end ? afterOld(place.catchUp!, turn.end, turn, limits.page) : afterNew(place.catchUp, place.oldestMs, turn.stretch);
    if (turn.stretch.error !== undefined) throw turn.stretch.error;
    if (!turn.end && taken) place.readTo = turn.stretch.through;
    return !taken || place.catchUp !== null;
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
      if (!place) places.set(coinType, { oldestMs, due: ticks, served: 0, readTo: null, coin: null, lookUp: 0, catchUp: null, after: null });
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
      pagesLeft = limits.pagesATick - running.size * limits.pagesATurn;
      while (workers.size < limits.coinsAtOnce && workers.size < running.size + line.length) {
        const worker: Promise<void> = work(signal).finally(() => workers.delete(worker));
        workers.add(worker);
      }
      return { coins: places.size, due, checking: running.size };
    },
    /** Once the turns that are going have ended. */
    settled: async () => { await Promise.all(workers); },
  };
}
