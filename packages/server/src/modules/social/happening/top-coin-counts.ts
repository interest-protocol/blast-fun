import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";
import { databaseErrorCause } from "@blast/core/modules/database/retry.ts";
import { optionalWithinBudget } from "../optional-source.ts";
import { createReadCache } from "../read-cache.ts";

/** A coin's two counts, always from one read. */
export type TopCoinCount = Readonly<{ buyers_24h: number; holders: number }>;
/** One read's counts, keyed by coin type. */
export type TopCoinCounts = ReadonlyMap<string, TopCoinCount>;

/** Ours: how long one read's counts are reused. They move with a day of trades, far slower than a price. */
export const TOP_COIN_COUNTS_TTL_MS = 60_000;
/** Ours: how long the last counts stand in while a newer read is late or failing. */
export const TOP_COIN_COUNTS_MAX_AGE_MS = 600_000;
/** Ours: after a failed read, how long until the next one. */
export const TOP_COIN_COUNTS_RETRY_MS = 60_000;
/** Ours: how long a read may hold a response, as Home's holder health does (`HOLDER_HEALTH_BUDGET_MS`). */
export const TOP_COIN_COUNTS_BUDGET_MS = 400;
/** Ours: when a read that never settled counts as failed. Well past the database's statement timeout, which ends a live one. */
export const TOP_COIN_COUNTS_STUCK_MS = 30_000;
/** Ours: a read this long is recorded as slow: half the database's 8 s statement timeout, so there is time to act before reads fail. */
export const TOP_COIN_COUNTS_SLOW_MS = 4_000;
/** Ours: how often one process records that its responses have no counts. */
export const TOP_COIN_COUNTS_MISSING_LOG_MS = 60_000;

export type TopCoinCountsHold = Readonly<{
  /**
   * The counts under `TOP_COIN_COUNTS_TTL_MS` old, or one shared new read's once it lands within its budget, which
   * runs from the read's start. A read past it keeps running and is kept when it lands. Without a new answer: the
   * last counts under `TOP_COIN_COUNTS_MAX_AGE_MS` old, else null.
   */
  read(load: () => Promise<TopCoinCounts>): Promise<TopCoinCounts | null>;
}>;

export type TopCoinCountsOptions = Readonly<{ budgetMs?: number; stuckMs?: number; now?: () => number }>;

/**
 * One process's Top coins counts: one read at a time, and none within `TOP_COIN_COUNTS_RETRY_MS` of a failure.
 *
 * Every read is recorded once, when it ends (`social.top_coin_counts`): a response stops waiting at the budget, so
 * its own `social.source` line says `late` whether the read then lands or fails. Responses left without counts are
 * recorded at most once per `TOP_COIN_COUNTS_MISSING_LOG_MS` (`social.top_coin_counts.missing`).
 */
export function createTopCoinCounts({ budgetMs = TOP_COIN_COUNTS_BUDGET_MS, stuckMs = TOP_COIN_COUNTS_STUCK_MS, now = Date.now }: TopCoinCountsOptions = {}): TopCoinCountsHold {
  const cache = createReadCache<TopCoinCounts>(TOP_COIN_COUNTS_TTL_MS, 1, now);
  let held: Readonly<{ counts: TopCoinCounts; readAtMs: number }> | undefined;
  let runningMs: number | undefined;
  let failedMs = -Infinity;
  let missingLoggedMs = -Infinity;
  const last = () => {
    if (held && now() - held.readAtMs < TOP_COIN_COUNTS_MAX_AGE_MS) return held.counts;
    if (now() - missingLoggedMs >= TOP_COIN_COUNTS_MISSING_LOG_MS) {
      missingLoggedMs = now();
      observeMetric("social.top_coin_counts.missing", { reason: held ? "too_old" : "none_yet" });
    }
    return null;
  };
  const took = (durationMs: number) => ({ durationMs, slow: durationMs >= TOP_COIN_COUNTS_SLOW_MS });
  const run = async (load: () => Promise<TopCoinCounts>): Promise<TopCoinCounts> => {
    const readAtMs = now();
    runningMs = readAtMs;
    try {
      const counts = await settledWithin(stuckMs, load);
      held = { counts, readAtMs };
      observeMetric("social.top_coin_counts", { outcome: "ok", ...took(now() - readAtMs), coins: counts.size });
      return counts;
    } catch (error) {
      failedMs = now();
      observeMetric("social.top_coin_counts", { outcome: "failed", error: errorLabel(databaseErrorCause(error)), ...took(failedMs - readAtMs) });
      throw error;
    } finally {
      runningMs = undefined;
    }
  };
  return {
    async read(load) {
      if (now() - failedMs < TOP_COIN_COUNTS_RETRY_MS) return last();
      const leftMs = runningMs === undefined ? budgetMs : runningMs + budgetMs - now();
      if (leftMs <= 0) return last();
      return await optionalWithinBudget("top_coin_counts", () => cache.read("counts", () => run(load)), leftMs, null) ?? last();
    },
  };
}

/** `load`'s answer, or a failure after `ms`, so a connection that hangs cannot end the counts for good. */
async function settledWithin<Value>(ms: number, load: () => Promise<Value>): Promise<Value> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stuck = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error("Top coins counts read never settled"), { code: "never_settled" })), ms);
    timer.unref();
  });
  try {
    return await Promise.race([load(), stuck]);
  } finally {
    clearTimeout(timer);
  }
}
