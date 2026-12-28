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
/** A node can know that the ticket is gone before it knows our transaction. */
const OUTCOME_WAIT_MS = 60_000;
/** A node can show the position as it was before our transaction for a moment. */
const POSITION_WAIT_MS = 2_000;
/** Aborts of the order book when nobody is there to trade with. */
const NO_OFFERS = new Set(["11", "46"]);

export const APP_STOP_METRICS = Object.freeze({
  pass: "app_stops.pass", run: "app_stops.run", ended: "app_stops.ended", error: "app_stops.error",
});

export type StopRunnerDependencies = Readonly<{
  executor: string;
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
  /** What the app shows now. */
  shown: Readonly<{ reached: StopSide | null; problem: StopProblem | null }>;
  transactionIds: string[]; goneAtMs: number | null;
};

export function createStopRunner(dependencies: StopRunnerDependencies) {
  const { executor, chain, store, alerts, log, atOnce, now = Date.now, sleep = delay } = dependencies;
  const watched = new Map<string, Watched>();
  const accounts = new Map<string, Account>();
  const running = new Set<Promise<void>>();
  let refreshedAtMs = -Infinity;
  let lookup: Promise<void> | null = null;
  const raised = new Set<string>(["stops_late", "stop_prices_stale"]);

  const failed = (what: string) => (error: unknown) => log(APP_STOP_METRICS.error, { what, error: errorLabel(error) });
  /** The database only tells the screen. A stop runs without it. */
  const tell = (what: string, write: Promise<void>) => write.catch(failed(what));

  async function alert(key: string, holds: boolean, details: Readonly<Record<string, string | number>> = {}, graceMs = 0) {
    if (holds) {
      raised.add(key);
      await alerts.raise(key, details, { graceMs });
    } else if (raised.delete(key)) await alerts.clear(key);
  }

  function take(rows: readonly WrittenStop[], all: boolean) {
    for (const written of rows) {
      const known = watched.get(written.hash);
      if (known) known.accountId ??= written.accountId;
      else watched.set(written.hash, {
        written, accountId: written.accountId, ticketId: written.ticketId, busy: false, tries: 0, notBeforeMs: 0, sinceMs: written.reachedAtMs,
        shown: { reached: written.reached, problem: written.problem }, transactionIds: [...written.transactionIds], goneAtMs: null,
      });
    }
    if (!all) return;
    const open = new Set(rows.map(({ hash }) => hash));
    for (const [hash, stop] of watched) if (!open.has(hash) && !stop.busy) watched.delete(hash);
  }

  const expired = ({ written }: Watched) => Number(written.stop.expiresAtMs) <= now();

  async function end(stop: Watched, how: "ran" | "gone") {
    watched.delete(stop.written.hash);
    const leftPart = how === "ran" && await isLeft(stop).catch((error: unknown) => {
      failed("left")(error);
      return false;
    });
    log(APP_STOP_METRICS.ended, { how, leftPart, ticketId: stop.ticketId, afterMs: stop.sinceMs === null ? null : now() - stop.sinceMs });
    await tell("ended", store.ended(stop.written.hash, how, leftPart));
    if (leftPart) await alerts.raise(`stop_left_open:${stop.ticketId}`, { market: stop.written.stop.market });
  }

  /** An order book that was nearly empty can leave a part of the position open, now without a stop. The app tells the person. */
  async function isLeft({ accountId, written: { stop } }: Watched): Promise<boolean> {
    const account = accountId ? accounts.get(accountId) : undefined;
    if (!account) return false;
    const holds = async () => {
      const base = (await chain.positions(account.number, [stop.market])).get(stop.market)?.base ?? 0n;
      return base !== 0n && base > 0n === (stop.direction === "long");
    };
    if (!(await holds())) return false;
    await sleep(POSITION_WAIT_MS);
    return holds();
  }

  /** The ticket no longer stands with these values: we ran it, or the person cancelled or changed it. */
  async function settleGone(stop: Watched) {
    stop.goneAtMs ??= now();
    const outcomes = await Promise.all(stop.transactionIds.map((id) => dependencies.outcomeOf(id)));
    if (outcomes.includes("executed")) await end(stop, "ran");
    else if (!outcomes.includes(null) || now() - stop.goneAtMs > OUTCOME_WAIT_MS) await end(stop, "gone");
  }

  async function checkStanding(stops: readonly Watched[]) {
    const placed = stops.flatMap((stop) => (stop.accountId && stop.ticketId ? [{ stop, accountId: stop.accountId, ticketId: stop.ticketId }] : []));
    if (placed.length === 0) return;
    const standing = await chain.standing(placed);
    for (const { stop, ticketId } of placed) if (standing.get(ticketId) !== stop.written.hash) await settleGone(stop);
  }

  async function findTickets(accountId: string, stops: readonly Watched[]) {
    const tickets = new Map((await chain.tickets(accountId)).filter(({ executors }) => executors.includes(executor)).map(({ hash, id }) => [hash, id]));
    for (const stop of stops) {
      const ticketId = tickets.get(stop.written.hash);
      if (!ticketId) continue;
      stop.ticketId = ticketId;
      await tell("seen", store.seen(stop.written.hash, ticketId));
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
    if (unread.size > 0) for (const [accountId, account] of await chain.accountRefs([...unread])) accounts.set(accountId, account);
    if (all) await checkStanding([...watched.values()].filter(({ busy }) => !busy));
  }

  /** Tells the app once, when something changed. */
  async function show(stop: Watched, reached: StopSide | null, problem: StopProblem | null) {
    if (stop.shown.reached === reached && stop.shown.problem === problem) return;
    stop.shown = { reached, problem };
    await tell("progress", store.progress(stop.written.hash, reached, reached === null ? null : stop.sinceMs ?? now(), problem));
  }

  async function notNow(stop: Watched) {
    stop.sinceMs = null;
    stop.tries = 0;
    await show(stop, null, null);
  }

  async function tryLater(stop: Watched, side: StopSide, problem: StopProblem) {
    stop.tries += 1;
    stop.notBeforeMs = now() + Math.min(MOST_WAIT_MS, 500 * 2 ** (stop.tries - 1));
    await show(stop, side, stop.tries >= TRIES_BEFORE_PROBLEM ? problem : null);
  }

  async function run(stop: Watched, market: MarketOnChain, side: StopSide, account: Account) {
    // An earlier transaction of ours may have landed after we stopped waiting for it.
    if (stop.transactionIds.length > 0) await checkStanding([stop]);
    if (!watched.has(stop.written.hash) || stop.goneAtMs !== null) return;
    const result = await dependencies.send({ market: market.refs, account: account.ref, ticketId: stop.ticketId!, stop: stop.written.stop }, async (id) => {
      stop.transactionIds.push(id);
      // The simulation passed, so the contract says too that the price is reached.
      await Promise.all([tell("signed", store.signed(stop.written.hash, id)), show(stop, side, stop.shown.problem)]);
    });
    const error = result.simulationError ?? result.executionError ?? null;
    const abort = error?.$kind === "MoveAbort" ? String(error.MoveAbort.abortCode) : null;
    log(APP_STOP_METRICS.run, { outcome: result.outcome, reason: result.reason ?? error?.$kind ?? null, abort, digest: result.digest, ticketId: stop.ticketId, side, tries: stop.tries, afterMs: now() - (stop.sinceMs ?? now()) });
    if (result.outcome === "executed") return end(stop, "ran");
    if (abort === STOP_ABORTS.priceNotReached) return notNow(stop);
    if (abort === STOP_ABORTS.noTicket) return checkStanding([stop]);
    if (abort === STOP_ABORTS.noSuchPosition) {
      stop.notBeforeMs = now() + NO_POSITION_WAIT_MS;
      return notNow(stop);
    }
    return tryLater(stop, side, abort === null ? "unknown" : NO_OFFERS.has(abort) ? "no_liquidity" : "refused");
  }

  function start(stop: Watched, market: MarketOnChain, side: StopSide, account: Account) {
    stop.busy = true;
    const job = run(stop, market, side, account)
      .catch(async (error: unknown) => {
        failed("run")(error);
        await tryLater(stop, side, "unknown");
      })
      .finally(() => { stop.busy = false; running.delete(job); });
    running.add(job);
  }

  async function decide(markets: ReadonlyMap<string, MarketOnChain>) {
    const due: { stop: Watched; go: () => void }[] = [];
    for (const stop of watched.values()) {
      const market = markets.get(stop.written.stop.market);
      const account = stop.accountId ? accounts.get(stop.accountId) : undefined;
      if (stop.busy || !stop.ticketId || !account || !market || stop.goneAtMs !== null || expired(stop) || !pricesFresh(market, now())) continue;
      const side = reachedAt(stop.written.stop, markPrice(market, now()));
      if (side === null) {
        if (stop.sinceMs !== null || stop.shown.reached !== null) await notNow(stop);
        continue;
      }
      stop.sinceMs ??= now();
      if (market.paused !== 0) await show(stop, side, "venue_paused");
      else if (now() >= stop.notBeforeMs) due.push({ stop, go: () => start(stop, market, side, account) });
    }
    // Whoever waits longest goes first. The rest is there again in a second.
    due.sort((a, b) => a.stop.sinceMs! - b.stop.sinceMs!).slice(0, Math.max(0, atOnce - running.size)).forEach(({ go }) => go());
  }

  return Object.freeze({
    async pass(): Promise<void> {
      const startedAtMs = now();
      const all = startedAtMs - refreshedAtMs >= REFRESH_MS;
      const [markets, rows, pays] = await Promise.allSettled([chain.markets(), store.open(all ? null : startedAtMs - NEW_MS), dependencies.canPay()]);
      if (rows.status === "fulfilled") {
        take(rows.value, all);
      } else failed("open")(rows.reason);
      // In the background: a slow answer about one account must not hold up the prices.
      if (!lookup) {
        lookup = look(all).catch(failed("look")).finally(() => { lookup = null; });
        if (all && rows.status === "fulfilled") refreshedAtMs = startedAtMs;
      }
      if (markets.status === "rejected") failed("markets")(markets.reason);
      else await decide(new Map(markets.value.map((market) => [market.marketId, market])));
      const watching = markets.status === "fulfilled" && markets.value.some((market) => pricesFresh(market, now()));
      const paying = pays.status === "fulfilled" && pays.value;
      if (watching && paying) await tell("watched", store.watched(now()));
      const late = [...watched.values()].filter(({ shown, sinceMs }) => shown.reached !== null && now() - (sinceMs ?? now()) > LATE_AFTER_MS).length;
      await alert("stop_prices_stale", !watching, {}, REFRESH_MS);
      await alert("stops_late", late > 0, { stops: late });
      log(APP_STOP_METRICS.pass, { watched: watched.size, running: running.size, late, watching, paying, durationMs: now() - startedAtMs });
    },
    /** Another process runs the stops now. */
    forget() {
      watched.clear();
      refreshedAtMs = -Infinity;
    },
    /** What was started is finished before the process ends. */
    async idle(): Promise<void> {
      await lookup;
      await Promise.all(running);
    },
  });
}
