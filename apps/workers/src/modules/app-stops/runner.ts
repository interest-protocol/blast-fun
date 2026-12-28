// Runs the app's stops. Once a second it reads the markets' prices, and sends each stop whose price is reached. The
// contract checks the price, the values and the position again, and a ticket runs once: sending one twice, or from two
// processes, closes nothing twice. So whenever something is unclear, this tries again rather than waits.

import { setTimeout as delay } from "node:timers/promises";

import { errorLabel } from "@blast/core/lib/metrics.ts";
import type { AftermathChain, MarketOnChain } from "@blast/core/modules/perps/aftermath/chain.ts";
import type { SharedRef } from "@blast/core/modules/perps/aftermath/contract.ts";
import { markPrice, pricesFresh } from "@blast/core/modules/perps/aftermath/numbers.ts";
import { STOP_ABORTS, type StopRun } from "@blast/core/modules/perps/aftermath/run-stop.ts";
import { reachedAt, type StopSide } from "@blast/core/modules/perps/aftermath/stops.ts";

import type { WorkerAlerts } from "../worker-runtime/alerts.ts";
import type { AttemptResult } from "../worker-runtime/attempt.ts";
import type { WorkerLog } from "../worker-runtime/log.ts";
import type { StopProblem, StopStore, WrittenStop } from "./store.ts";

/** Every stop is read again, and looked up on Sui, this often: the person may have cancelled or changed it. */
const REFRESH_MS = 30_000;
/** Between the values and the ticket on Sui lies the person's signature, which is good for 2.5 minutes. */
const SIGNING_MS = 3 * 60_000;
const NEW_MS = 10 * 60_000;
const LOOKUPS_AT_ONCE = 10;
const MOST_WAIT_MS = 15_000;
const NO_POSITION_WAIT_MS = 30_000;
/** One refusal can be a busy moment on Sui. Only then does the person hear that the stop did not run. */
const TRIES_BEFORE_PROBLEM = 3;
export const LATE_AFTER_MS = 10_000;
/** A node can be behind: it may not have a new ticket yet, or not our transaction. A ticket is gone after so long without it. */
const GONE_AFTER_MS = 60_000;
/** A node can show the position as it was before our transaction for a moment. */
const POSITION_WAIT_MS = 2_000;
/** What is left after a stop ran is read, and what became of it written, this many times with a longer wait each. */
const AFTER_TRIES = 6;
/** A run that passed the simulation and still failed on Sui cost its network fee. After a few of them in a row the next one waits a little longer. */
const PAID_FAILURES = 3;
const SIGNED_WAIT_MS = 500;
const MOST_PAID_WAIT_MS = 30_000;
/** Aborts of the order book when nobody is there to trade with. */
const NO_OFFERS = new Set(["11", "46"]);

/** An alert's name with the market that can't be read. The others go on. */
const UNREAD = "stop_market_unread:";

export const APP_STOP_METRICS = Object.freeze({
  pass: "app_stops.pass", run: "app_stops.run", ended: "app_stops.ended", error: "app_stops.error",
});

export type StopRunnerDependencies = Readonly<{
  executor: string;
  /** Each of its reads ends by itself: one that hangs would hold up every stop. */
  chain: Pick<AftermathChain, "markets" | "tickets" | "standing" | "accountRefs" | "positions">;
  store: StopStore;
  /** Simulates, signs and sends once. `signed` is called with the transaction's id before it leaves. */
  send(run: StopRun, signed: (transactionId: string) => Promise<void>): Promise<Pick<AttemptResult<null>, "outcome" | "reason" | "digest" | "simulationError" | "executionError">>;
  /** What Sui says about a transaction, or null while it doesn't know it. */
  outcomeOf(transactionId: string): Promise<"executed" | "failed" | null>;
  /** Whether the key holds enough SUI for a network fee. */
  canPay(): Promise<boolean>;
  alerts: Pick<WorkerAlerts, "raise" | "clear">;
  log: WorkerLog;
  /** Stops sent at the same time. */
  atOnce: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<unknown>;
}>;

type Account = Readonly<{ number: bigint; ref: SharedRef }>;
type Watched = {
  readonly written: WrittenStop; accountId: string | null; ticketId: string | null;
  busy: boolean; tries: number; notBeforeMs: number;
  /** Since when the price is reached without a break, as far as we can tell. */
  sinceMs: number | null;
  /** What the app should show, and what the database has. */
  shown: Shown; saved: Shown; saving: Promise<void> | null;
  transactionIds: string[];
  /** Since when no read has found the ticket. */
  goneAtMs: number | null;
  /** Runs in a row that were paid and closed nothing, though the price was reached. */
  paidFailures: number;
};
type Shown = Readonly<{ reached: StopSide | null; reachedAtMs: number | null; problem: StopProblem | null }>;
const same = (one: Shown, other: Shown) => one.reached === other.reached && one.problem === other.problem;

const shownBy = ({ reached, reachedAtMs, problem }: WrittenStop): Shown => ({ reached, reachedAtMs, problem });

export function createStopRunner(dependencies: StopRunnerDependencies) {
  const { executor, chain, store, alerts, log, atOnce, now = Date.now, sleep = delay } = dependencies;
  const watched = new Map<string, Watched>();
  const accounts = new Map<string, Account>();
  const running = new Set<Promise<void>>();
  /** What a pass starts and doesn't wait for: the prices and the stops never wait for the database, the key or an alert. */
  const background = new Set<Promise<void>>();
  /** Stops that ended here, until the database knows it. */
  const finished = new Set<string>();
  let refreshedAtMs = -Infinity;
  let lookup: Promise<void> | null = null;
  let report: Promise<void> | null = null;
  const raised = new Set<string>(["stops_late", "stop_prices_stale"]);

  const failed = (what: string) => (error: unknown) => log(APP_STOP_METRICS.error, { what, error: errorLabel(error) });
  function aside(what: string, work: Promise<void>): Promise<void> {
    const job = work.catch(failed(what)).finally(() => { background.delete(job); });
    background.add(job);
    return job;
  }
  /** Until it works, with a longer wait each time. Null when it never did. */
  async function insist<Answer>(what: string, work: () => Promise<Answer>): Promise<Answer | null> {
    for (let tries = 0; tries < AFTER_TRIES; tries += 1) {
      if (tries > 0) await sleep(1_000 * 2 ** (tries - 1));
      try {
        return await work();
      } catch (error) {
        failed(what)(error);
      }
    }
    return null;
  }

  async function alert(key: string, holds: boolean, details: Readonly<Record<string, string | number>> = {}, graceMs = 0) {
    if (holds) {
      raised.add(key);
      await alerts.raise(key, details, { graceMs });
    } else if (raised.delete(key)) await alerts.clear(key);
  }

  function take(rows: readonly WrittenStop[], all: boolean) {
    for (const written of rows) {
      if (finished.has(written.hash)) continue;
      const known = watched.get(written.hash);
      if (known) known.accountId ??= written.accountId;
      else watched.set(written.hash, {
        written, accountId: written.accountId, ticketId: written.ticketId, busy: false, tries: 0, notBeforeMs: 0, sinceMs: written.reachedAtMs,
        shown: shownBy(written), saved: shownBy(written), saving: null, transactionIds: [...written.transactionIds], goneAtMs: null, paidFailures: 0,
      });
    }
    if (!all) return;
    const open = new Set(rows.map(({ hash }) => hash));
    for (const [hash, stop] of watched) if (!open.has(hash) && !stop.busy) watched.delete(hash);
  }

  const expired = ({ written }: Watched) => Number(written.stop.expiresAtMs) <= now();

  function end(stop: Watched, how: "ran" | "gone") {
    const { hash } = stop.written;
    watched.delete(hash);
    finished.add(hash);
    log(APP_STOP_METRICS.ended, { how, ticketId: stop.ticketId, afterMs: stop.sinceMs === null ? null : now() - stop.sinceMs });
    void aside("after", after(stop, how).finally(() => finished.delete(hash)));
  }

  async function after(stop: Watched, how: "ran" | "gone") {
    const { hash, stop: { market } } = stop.written;
    // The history shows when it was reached, so that is written before its end.
    await insist("progress", async () => {
      await save(stop);
      if (!same(stop.shown, stop.saved)) throw new Error("The app doesn't know yet that the price was reached.");
    });
    await insist("ended", () => store.ended(hash, how));
    if (how === "gone") return;
    const leftPart = await insist("left", () => isLeft(stop));
    if (leftPart !== null) await insist("left_part", () => store.left(hash, leftPart));
    // Somebody has to look when nobody could read it.
    if (leftPart !== false) await alerts.raise(`stop_left_open:${stop.ticketId}`, { market, read: String(leftPart !== null) });
  }

  /** An order book that was nearly empty can leave a part of the position open, now without a stop. The app tells the person. */
  async function isLeft({ accountId, written: { stop } }: Watched): Promise<boolean> {
    const number = accounts.get(accountId!)?.number ?? (await chain.accountRefs([accountId!])).get(accountId!)!.number;
    const holds = async () => {
      const base = (await chain.positions(number, [stop.market])).get(stop.market)?.base ?? 0n;
      return base !== 0n && base > 0n === (stop.direction === "long");
    };
    if (!(await holds())) return false;
    await sleep(POSITION_WAIT_MS);
    return holds();
  }

  /** This read didn't find the ticket with these values: we ran it, the person cancelled or changed it, or the node is behind. */
  async function settleGone(stop: Watched) {
    stop.goneAtMs ??= now();
    const outcomes = await Promise.all(stop.transactionIds.map((id) => dependencies.outcomeOf(id)));
    if (outcomes.includes("executed")) end(stop, "ran");
    else if (now() - stop.goneAtMs >= GONE_AFTER_MS) end(stop, "gone");
  }

  async function checkStanding(stops: readonly Watched[]) {
    const placed = stops.flatMap((stop) => (stop.accountId && stop.ticketId ? [{ stop, accountId: stop.accountId, ticketId: stop.ticketId }] : []));
    if (placed.length === 0) return;
    const standing = await chain.standing(placed);
    for (const { stop, ticketId } of placed) {
      if (standing.get(ticketId) === stop.written.hash) stop.goneAtMs = null;
      else await settleGone(stop).catch(failed("gone"));
    }
  }

  async function findTickets(accountId: string, stops: readonly Watched[]) {
    const tickets = new Map((await chain.tickets(accountId)).filter(({ executors }) => executors.includes(executor)).map(({ hash, id }) => [hash, id]));
    for (const stop of stops) {
      const ticketId = tickets.get(stop.written.hash);
      if (!ticketId) continue;
      stop.ticketId = ticketId;
      await store.seen(stop.written.hash, ticketId).catch(failed("seen"));
    }
  }

  /** New tickets by their hash, the accounts of all, and on a refresh whether the known ones still stand. */
  async function look(all: boolean) {
    const missing = Map.groupBy(
      [...watched.values()].filter((stop) => stop.accountId && !stop.ticketId && (all || now() - stop.written.createdAtMs < SIGNING_MS)), ({ accountId }) => accountId!);
    // The newest first: their person is looking at the screen.
    const byAccount = [...missing].sort(([, [a]], [, [b]]) => b!.written.createdAtMs - a!.written.createdAtMs);
    for (let part = 0; part < byAccount.length; part += LOOKUPS_AT_ONCE) {
      await Promise.all(byAccount.slice(part, part + LOOKUPS_AT_ONCE).map(([accountId, stops]) => findTickets(accountId, stops).catch(failed("tickets"))));
    }
    const unread = new Set([...watched.values()].flatMap(({ accountId, ticketId }) => (accountId && ticketId && !accounts.has(accountId) ? [accountId] : [])));
    if (unread.size > 0) {
      const read = await chain.accountRefs([...unread], undefined, (accountId, error) => failed(`account ${accountId}`)(error));
      for (const [accountId, account] of read) accounts.set(accountId, account);
    }
    // One that a read didn't find is looked for again at once: it doesn't run until it is found.
    await checkStanding([...watched.values()].filter(({ busy, goneAtMs }) => !busy && (all || goneAtMs !== null)));
  }

  /** Writes what the app should show. The database only tells the screen, so a stop never waits for it; what failed is written later. */
  function save(stop: Watched): Promise<void> {
    if (stop.saving) return stop.saving;
    if (same(stop.shown, stop.saved)) return Promise.resolve();
    stop.saving = aside("progress", (async () => {
      while (!same(stop.shown, stop.saved)) {
        const { shown } = stop;
        await store.progress(stop.written.hash, shown.reached, shown.reachedAtMs, shown.problem);
        stop.saved = shown;
      }
    })()).finally(() => { stop.saving = null; });
    return stop.saving;
  }

  function show(stop: Watched, reached: StopSide | null, problem: StopProblem | null) {
    stop.shown = { reached, reachedAtMs: reached === null ? null : stop.sinceMs ?? now(), problem };
    void save(stop);
  }

  function notNow(stop: Watched) {
    Object.assign(stop, { sinceMs: null, tries: 0, notBeforeMs: 0, paidFailures: 0 });
    show(stop, null, null);
  }

  function tryLater(stop: Watched, side: StopSide, problem: StopProblem) {
    stop.tries += 1;
    stop.notBeforeMs = now() + Math.min(MOST_WAIT_MS, 500 * 2 ** (stop.tries - 1));
    show(stop, side, stop.tries >= TRIES_BEFORE_PROBLEM ? problem : null);
  }

  /** The simulation passed and the transaction failed. Each time costs a network fee, so somebody hears of it and it slows down. */
  function paidForNothing(stop: Watched) {
    stop.paidFailures += 1;
    if (stop.paidFailures < PAID_FAILURES) return;
    stop.notBeforeMs = Math.max(stop.notBeforeMs, now() + Math.min(MOST_PAID_WAIT_MS, MOST_WAIT_MS * 2 ** (stop.paidFailures - PAID_FAILURES)));
    void aside("alert", alerts.raise(`stop_fails_on_sui:${stop.ticketId}`, { market: stop.written.stop.market, failures: stop.paidFailures }).then(() => undefined));
  }

  async function run(stop: Watched, market: MarketOnChain, side: StopSide, account: Account) {
    // An earlier transaction of ours may have landed after we stopped waiting for it.
    if (stop.transactionIds.length > 0) await checkStanding([stop]);
    if (!watched.has(stop.written.hash) || stop.goneAtMs !== null) return;
    const result = await dependencies.send({ market: market.refs, account: account.ref, ticketId: stop.ticketId!, stop: stop.written.stop }, async (id) => {
      stop.transactionIds.push(id);
      // The simulation passed, so the contract says too that the price is reached.
      show(stop, side, stop.shown.problem);
      // Written before it leaves, so that another process can ask what became of it. A database that hangs doesn't hold it up.
      await Promise.race([aside("signed", insist("signed", () => store.signed(stop.written.hash, id)).then(() => undefined)), sleep(SIGNED_WAIT_MS)]);
    });
    const error = result.simulationError ?? result.executionError ?? null;
    const abort = error?.$kind === "MoveAbort" ? String(error.MoveAbort.abortCode) : null;
    log(APP_STOP_METRICS.run, { outcome: result.outcome, reason: result.reason ?? error?.$kind ?? null, abort, digest: result.digest, ticketId: stop.ticketId, side, tries: stop.tries, afterMs: now() - (stop.sinceMs ?? now()) });
    if (result.outcome === "executed") return end(stop, "ran");
    await refused(stop, side, abort);
    // A price that turned on the way is no failure: the next one that is reached must run at once.
    if (result.executionError && abort !== STOP_ABORTS.priceNotReached) paidForNothing(stop);
  }

  async function refused(stop: Watched, side: StopSide, abort: string | null) {
    if (abort === STOP_ABORTS.priceNotReached) return notNow(stop);
    if (abort === STOP_ABORTS.noTicket) return checkStanding([stop]);
    if (abort === STOP_ABORTS.noSuchPosition) {
      notNow(stop);
      stop.notBeforeMs = now() + NO_POSITION_WAIT_MS;
      return;
    }
    tryLater(stop, side, abort === null ? "unknown" : NO_OFFERS.has(abort) ? "no_liquidity" : "refused");
  }

  function start(stop: Watched, market: MarketOnChain, side: StopSide, account: Account) {
    stop.busy = true;
    const job = run(stop, market, side, account)
      .catch((error: unknown) => {
        failed("run")(error);
        tryLater(stop, side, "unknown");
      })
      .finally(() => { stop.busy = false; running.delete(job); });
    running.add(job);
  }

  /** Starts a reached stop. Null when it can't run now, and then the app says why. */
  function starting(stop: Watched, side: StopSide, market: MarketOnChain): (() => void) | null {
    const account = stop.accountId ? accounts.get(stop.accountId) : undefined;
    if (market.paused !== 0) show(stop, side, "venue_paused");
    else if (!account) show(stop, side, "unknown");
    else if (now() >= stop.notBeforeMs) return () => start(stop, market, side, account);
    return null;
  }

  function decide(markets: ReadonlyMap<string, MarketOnChain>) {
    const due: { stop: Watched; side: StopSide; go: () => void }[] = [];
    for (const stop of watched.values()) {
      const market = markets.get(stop.written.stop.market);
      if (stop.busy || !stop.ticketId || !market || stop.goneAtMs !== null || expired(stop) || !pricesFresh(market, now())) continue;
      const side = reachedAt(stop.written.stop, markPrice(market, now()));
      if (side === null) {
        if (stop.sinceMs !== null || stop.shown.reached !== null) notNow(stop);
        continue;
      }
      stop.sinceMs ??= now();
      const go = starting(stop, side, market);
      if (go) due.push({ stop, side, go });
    }
    // Whoever waits longest goes first. The rest is there again in a second, and the app says that its price is reached.
    due.sort((a, b) => a.stop.sinceMs! - b.stop.sinceMs!);
    const free = Math.max(0, atOnce - running.size);
    for (const { go } of due.slice(0, free)) go();
    for (const { stop, side } of due.slice(free)) show(stop, side, stop.shown.problem);
  }

  /** The stops that the database has, then what Sui says about them. Without an answer of the database, the known ones go on. */
  async function refresh(all: boolean) {
    const startedAtMs = now();
    try {
      take(await store.open(all ? null : startedAtMs - NEW_MS), all);
      if (all) refreshedAtMs = startedAtMs;
    } catch (error) {
      failed("open")(error);
    }
    await look(all).catch(failed("look"));
    for (const stop of watched.values()) void save(stop);
  }

  /** Says that the stops are watched, only while there are prices and the key can pay, and raises what somebody must look at. */
  async function tellHow(watching: boolean, late: number, unread: ReadonlySet<string>) {
    await alert("stop_prices_stale", !watching, {}, REFRESH_MS);
    await alert("stops_late", late > 0, { stops: late });
    const unreadable = [...watched.values()].filter(({ accountId, ticketId }) => accountId && ticketId && !accounts.has(accountId)).length;
    await alert("stop_account_unread", unreadable > 0, { stops: unreadable }, REFRESH_MS);
    for (const key of raised) if (key.startsWith(UNREAD) && !unread.has(key.slice(UNREAD.length))) await alert(key, false);
    for (const symbol of unread) await alert(`${UNREAD}${symbol}`, true, {}, REFRESH_MS);
    if (watching && await dependencies.canPay()) await store.watched(now());
  }

  return Object.freeze({
    async pass(): Promise<void> {
      const startedAtMs = now();
      lookup ??= refresh(startedAtMs - refreshedAtMs >= REFRESH_MS).finally(() => { lookup = null; });
      const unread = new Set<string>();
      const markets = await chain.markets(undefined, (symbol, error) => {
        unread.add(symbol);
        failed(`market ${symbol}`)(error);
      }).catch((error: unknown) => {
        failed("markets")(error);
        return [];
      });
      decide(new Map(markets.map((market) => [market.marketId, market])));
      const watching = markets.some((market) => pricesFresh(market, now()));
      const late = [...watched.values()].filter(({ sinceMs }) => sinceMs !== null && now() - sinceMs > LATE_AFTER_MS).length;
      report ??= tellHow(watching, late, unread).catch(failed("report")).finally(() => { report = null; });
      log(APP_STOP_METRICS.pass, { watched: watched.size, running: running.size, late, watching, unread: unread.size, durationMs: now() - startedAtMs });
    },
    /** Another process runs the stops now. */
    forget() {
      watched.clear();
      refreshedAtMs = -Infinity;
    },
    /** What was started is finished before the process ends. */
    async idle(): Promise<void> {
      await Promise.all([lookup, report]);
      await Promise.all(running);
      while (background.size > 0) await Promise.all(background);
    },
  });
}
