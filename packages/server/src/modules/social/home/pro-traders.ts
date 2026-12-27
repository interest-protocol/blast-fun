import { z } from "zod";

import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";
import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { configuredRedis } from "@blast/core/lib/redis.ts";
import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { namedWalletsSql } from "@blast/core/modules/social/read-model/naming.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";

/**
 * Pro traders: the public traders leaderboard's (`traders.ts`) accounts in
 * profit, best first, at most `PRO_TRADERS`, as a set kept for a day.
 *
 * - The set is taken from the leaderboard's own ranked answer when that is
 *   served, so its PnL work (the costliest read we run) is never repeated
 *   for Home. An answer with nobody in profit is not kept.
 * - One set for the fleet: it lives in the cache Redis under one key, so
 *   every process (and so every shared Home answer) counts against the same
 *   set. Without Redis (local runs, tests) each process keeps its own.
 * - It is replaced when a leaderboard serve finds it a day old, and a reader
 *   stops using it two days after it was taken.
 *
 * The leaderboard ranks profit since launch: it has no 30-day profit, and
 * computing one would run that PnL work again.
 */
export const PRO_TRADERS = 1_000;
export const PRO_SET_FRESH_MS = 24 * 60 * 60 * 1000;
export const PRO_SET_MAX_AGE_MS = 2 * PRO_SET_FRESH_MS;
/** How long a process reuses the set it last read from Redis before reading it again (ours). */
export const PRO_SET_RECHECK_MS = 60_000;

export type ProSet = Readonly<{ takenMs: number; accountIds: readonly string[] }>;
const proSetSchema = z.object({
  takenMs: z.number().int().nonnegative(),
  accountIds: z.array(z.guid()).min(1).max(PRO_TRADERS),
});

/** Where the set is shared; `null` keeps it in this process only. */
export type ProSetStore = Readonly<{
  get(): Promise<ProSet | null>;
  /** With `onlyIfAbsent`, the write is dropped when another process has stored a set since. */
  put(set: ProSet, onlyIfAbsent?: boolean): Promise<void>;
}> | null;

/** A wallet's account, and the time from which the naming rule names it. */
export type ProWallets = ReadonlyMap<string, Readonly<{ accountId: string; fromMs: number }>>;

type ProState = {
  store: ProSetStore;
  /** The last set read or written, and when this process last asked the store. */
  held: ProSet | null;
  /** False while the held set was taken here and its write to the store has not landed. */
  published: boolean;
  checkedMs: number;
  /** The held set's public wallets, read again at most every `PRO_SET_RECHECK_MS`. */
  wallets?: Readonly<{ takenMs: number; readMs: number; value: Promise<ProWallets> }>;
};

function redisStore(): ProSetStore {
  const redis = configuredRedis("cache");
  const namespace = runtimeConfig().publicReadNamespaces?.social;
  if (!redis || !namespace) return null;
  const key = `${namespace}:home:pro-traders:v2`;
  return {
    async get() {
      const raw = await redis.execute(["GET", key]);
      if (typeof raw !== "string") return null;
      const parsed = proSetSchema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : null;
    },
    async put(set, onlyIfAbsent = false) {
      await redis.execute(["SET", key, JSON.stringify(set), "PX", String(PRO_SET_MAX_AGE_MS), ...(onlyIfAbsent ? ["NX"] : [])]);
    },
  };
}

const state = () => processSingleton<ProState>("social.home.pro-traders", () => {
  let store: ProSetStore = null;
  try { store = redisStore(); } catch { store = null; }
  return { store, held: null, published: true, checkedMs: 0 };
});

/** For tests: start over with `store` (null: this process only). */
export function resetProTraders(store: ProSetStore = null): void {
  const held = state();
  held.store = store;
  held.held = null;
  held.published = true;
  held.checkedMs = 0;
  held.wallets = undefined;
}

/**
 * The set as this process knows it, read from the store at most every
 * `PRO_SET_RECHECK_MS` (or now, with `fresh`). The shared set always wins,
 * so processes that raced to write converge on whichever write landed last.
 */
async function currentSet(nowMs: number, fresh = false): Promise<ProSet | null> {
  const held = state();
  if (held.store && (fresh || nowMs - held.checkedMs >= PRO_SET_RECHECK_MS)) {
    held.checkedMs = nowMs;
    // A store outage keeps this process on its own set rather than losing it.
    const shared = await held.store.get().catch((error: unknown) => {
      observeMetric("social.home.pro_traders", { outcome: "store_unavailable", error: errorLabel(error) });
      return undefined;
    });
    if (shared) { held.held = shared; held.published = true; }
    // The store answered with no set (its key was lost): the held set goes back out on the next serve.
    else if (shared === null && held.held) held.published = false;
  }
  return held.held && nowMs - held.held.takenMs < PRO_SET_MAX_AGE_MS ? held.held : null;
}

/**
 * The leaderboard's accounts in profit, best first, offered by its default
 * view (24h window, first page, no search): the stored all-time ranking's
 * (`readProfitableTraders`, read only when called), or the live read's
 * candidates until that ranking is ready. Kept when the held set is missing
 * or a day old. Never throws and never holds the leaderboard's answer.
 */
export async function noteLeaderboard(profitable: readonly string[] | (() => Promise<readonly string[]>), nowMs: number): Promise<void> {
  try {
    // Read the store first, so a fresh process never overwrites a fresh shared set.
    const current = await currentSet(nowMs, true);
    const held = state();
    if (current && nowMs - current.takenMs < PRO_SET_FRESH_MS) {
      // The store had no set (it was down when this one was taken): publish it now.
      // Only into an empty key, so a set another process stored meanwhile is never overwritten.
      if (!held.published && held.store) { await held.store.put(current, true); held.published = true; }
      return;
    }
    // A reader is called only when the set is due, so the stored ranking is read about once a day.
    const accountIds = (typeof profitable === "function" ? await profitable() : profitable).slice(0, PRO_TRADERS);
    if (accountIds.length === 0) return;
    const set: ProSet = { takenMs: nowMs, accountIds };
    held.held = set;
    held.published = false;
    await held.store?.put(set);
    held.published = true;
    observeMetric("social.home.pro_traders", { outcome: "taken", accounts: accountIds.length });
  } catch (error) {
    observeMetric("social.home.pro_traders", { outcome: "unavailable", error: errorLabel(error) });
  }
}

/**
 * The set's wallets whose owner is public, sharing and has a public
 * portfolio now (the leaderboard's own opt-in), so an account that hides its
 * profile or portfolio stops counting within a minute.
 */
const PRO_WALLETS_SQL = namedWalletsSql("named_owner.account_id = ANY($1::uuid[]) AND named_account.portfolio_public");
const PRO_HOLDINGS_SQL = `SELECT cb.coin_type, cb.owner FROM chain_read_v1.coin_balances cb
  WHERE cb.coin_type = ANY($1::text[]) AND cb.owner = ANY($2::text[]) AND cb.balance > 0`;
assertChainReadThroughViews(PRO_HOLDINGS_SQL);

/** The pro traders' public wallets now. Null while no set is held. */
export async function readProWallets(db: ReadableDatabase, nowMs = Date.now()): Promise<ProWallets | null> {
  const set = await currentSet(nowMs);
  if (!set) return null;
  const held = state();
  if (held.wallets?.takenMs !== set.takenMs || nowMs - held.wallets.readMs >= PRO_SET_RECHECK_MS) {
    const value = db.read<{ account_id: string; address: string; named_from_ms: string }>(PRO_WALLETS_SQL, [set.accountIds])
      .then(({ rows }) => new Map(rows.map((row) => [row.address, { accountId: String(row.account_id), fromMs: Math.ceil(Number(row.named_from_ms)) }])));
    held.wallets = { takenMs: set.takenMs, readMs: nowMs, value };
    // A failed wallet read is not kept: the next page tries again.
    value.catch(() => { if (held.wallets?.value === value) held.wallets = undefined; });
  }
  return held.wallets.value;
}

/**
 * How many pro traders (accounts, not wallets) hold each coin: one round for
 * the page, keyed on `(coin_type, owner)`. Null while no set is held, so rows
 * then carry no count. A coin no pro holds is absent (the caller sends 0).
 */
export async function readProTraders(db: ReadableDatabase, coinTypes: readonly string[], nowMs = Date.now()): Promise<ReadonlyMap<string, number> | null> {
  if (coinTypes.length === 0) return (await currentSet(nowMs)) && new Map();
  const wallets = await readProWallets(db, nowMs);
  if (wallets === null) return null;
  if (wallets.size === 0) return new Map();
  const { rows } = await db.read<{ coin_type: string; owner: string }>(PRO_HOLDINGS_SQL, [[...new Set(coinTypes)], [...wallets.keys()]]);
  const holders = new Map<string, Set<string>>();
  for (const row of rows) {
    const account = wallets.get(row.owner)?.accountId;
    if (account === undefined) continue;
    const accounts = holders.get(row.coin_type) ?? new Set<string>();
    accounts.add(account);
    holders.set(row.coin_type, accounts);
  }
  return new Map([...holders].map(([coin, accounts]) => [coin, accounts.size]));
}
