import { setTimeout as pause } from "node:timers/promises";
import { z } from "zod";

import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";
import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";
import { configuredSocialDataStore, memorySocialDataStore, type SocialDataStore } from "./store.ts";

/**
 * Every call to SocialData, the X data provider, and the breaker all backend
 * processes share for its one account.
 *
 * SocialData's docs (docs.socialdata.tools, read 2026-12-27):
 * - $0.0002 per profile returned. An answer with no data is free three times
 *   an hour per account, then $0.0002 each.
 * - 402 when the balance is empty; 429 past 120 requests a minute per
 *   account. No `Retry-After` is documented, so it is honored when sent.
 * - `GET /user/balance` is free and answers at zero balance.
 *
 * Ours: a creator's fee assignment ("assign") comes before Home's follower
 * counts ("display").
 * - 429 stops every call until its wait ends.
 * - 402 stops display calls until a balance read shows money again. That read
 *   happens only when a display call is wanted, after a wait that grows from
 *   one to fifteen minutes. An assignment may still try once every five
 *   seconds across the fleet, and an answer to it closes the breaker.
 * - The last `RESERVE_LOOKUPS` of the balance, and most of the account's
 *   requests a minute, are kept for assignments.
 * Nothing here runs on a timer. The marks live in the cache Redis, which may
 * drop them: the next refusal sets them again.
 */
const ORIGIN = "https://api.socialdata.tools";
const LOOKUP_USD = 0.0002;
/** Kept for fee assignments: $0.10. */
export const RESERVE_LOOKUPS = 500;
/** Display batches a minute across the fleet, of the account's 120 requests. */
export const DISPLAY_PER_MINUTE = 30;
export const BALANCE_FRESH_MS = 10 * 60_000;
export const ASSIGN_TRIAL_MS = 5_000;
/** SocialData's limit counts a minute, so a 429 that names no wait gets one. */
export const RATE_WAIT_MS = 60_000;
const RATE_WAIT_MAX_MS = 24 * 60 * 60_000;
export const DISPLAY_WAIT_MS = 60_000;
export const DISPLAY_WAIT_MAX_MS = 15 * 60_000;
/** An open credits breaker is closed by a paid answer or a balance read, never by this expiry in practice. */
const CREDITS_TTL_MS = 30 * 24 * 60 * 60_000;
const SERVER_RETRY_MS = 250;

const RATE = "rate";
const CREDITS = "credits";
/** What the last balance read can still pay for, in lookups, less the display batches sent since. */
const BALANCE = "balance";
const DISPLAY = "display";
const TRIAL = "trial";

const waitSchema = z.object({ untilMs: z.number(), failures: z.number().int().positive() });
const balanceSchema = z.object({ balance_usd: z.number() });
const usersSchema = z.object({ users: z.array(z.object({ id_str: z.string(), screen_name: z.unknown(), followers_count: z.unknown() })) });

export type SocialDataEndpoint = "user_by_handle" | "users_by_ids" | "balance";
export type SocialDataBlock = Readonly<{ kind: "blocked"; reason: "rate_limited" | "no_credits" | "low_credits" | "waiting"; retryAfterMs: number }>;
export type SocialDataAnswer =
  | Readonly<{ kind: "ok"; body: unknown }>
  | Readonly<{ kind: "not_found" }>
  /** SocialData answered with an error, so nothing was billed. */
  | Readonly<{ kind: "refused"; status: number; retryAfterMs: number }>
  /** The call broke after it may have reached SocialData. */
  | Readonly<{ kind: "unknown" }>;
export type SocialDataUser = Readonly<{ id_str: string; screen_name?: unknown; followers_count?: unknown }>;
export type SocialDataFetch = (input: string, init: RequestInit) => Promise<Response>;

export type SocialDataClient = Readonly<{
  store: SocialDataStore;
  /** The current profile for a handle, always from SocialData. */
  userByHandle(handle: string): Promise<SocialDataAnswer | SocialDataBlock>;
  /** Null when a display batch of `lookups` may go out now, which it then counts. The caller holds the fleet's display lease. */
  displayBlock(lookups: number): Promise<SocialDataBlock | null>;
  /** The profiles SocialData returned for a display batch, or why there are none. A failure starts the shared display wait. */
  usersByIds(ids: readonly string[]): Promise<Readonly<{ kind: "ok"; users: readonly SocialDataUser[] }> | Exclude<SocialDataAnswer, { kind: "ok" }>>;
}>;

/** `returned` is null for a body that is not a documented answer. */
type Counts = Readonly<{ requested: number; returned: (body: unknown) => number | null }>;

/** `Retry-After` in seconds or as a date, bounded; null when absent or unreadable. */
export function retryAfterMs(value: string | null, nowMs: number): number | null {
  if (!value) return null;
  const wait = /^\d+$/.test(value.trim()) ? Number(value) * 1_000 : Date.parse(value) - nowMs;
  return Number.isFinite(wait) ? Math.min(RATE_WAIT_MAX_MS, Math.max(1_000, wait)) : null;
}

/** The returned profiles, or null when the body is not an answer about `ids`. */
function usersIn(body: unknown, ids: readonly string[]): readonly SocialDataUser[] | null {
  const users = usersSchema.safeParse(body).data?.users;
  return users?.every((user) => ids.includes(user.id_str)) ? users : null;
}

export function createSocialDataClient(options: Readonly<{
  token: string;
  store?: SocialDataStore | null;
  fetch?: SocialDataFetch;
  now?: () => number;
}>): SocialDataClient {
  const now = options.now ?? Date.now;
  const fetcher = options.fetch ?? fetch;
  const local = memorySocialDataStore(now);
  const store = options.store ?? local;

  /** Marks the shared store has not taken yet, because it was away. */
  const unshared = new Set<string>();

  const storeAway = (error: unknown) => observeMetric("social.social_data.breaker", { outcome: "store_unavailable", error: errorLabel(error) });

  /** Gives the shared store what this process learned while it was away. */
  async function catchUp(): Promise<void> {
    for (const key of unshared) {
      const [value] = await local.get([key]);
      if (value === null || value === undefined) await store.remove([key]);
      else if (key === RATE) await store.extend(key, Number(value), Math.max(1, Number(value) - now()));
      else await store.set([[key, value]], CREDITS_TTL_MS);
      unshared.delete(key);
    }
  }

  /** The breaker's marks, from this process's own copy while the shared store is away, so an assignment never waits on Redis. */
  async function marks(keys: readonly string[]): Promise<readonly (string | null)[]> {
    try {
      await catchUp();
      return await store.get(keys);
    } catch (error) {
      storeAway(error);
      return local.get(keys);
    }
  }

  async function onBoth(keys: readonly string[], change: (target: SocialDataStore) => Promise<void>): Promise<void> {
    await change(local);
    if (store === local) return;
    try {
      await change(store);
    } catch (error) {
      storeAway(error);
      for (const key of keys) unshared.add(key);
    }
  }

  const mark = (key: string, value: string, ttlMs: number) => onBoth([key], (target) => target.set([[key, value]], ttlMs));
  const clear = (keys: readonly string[]) => onBoth(keys, (target) => target.remove(keys));

  async function closeCredits(by: "balance" | "assignment"): Promise<void> {
    await clear([CREDITS, DISPLAY]);
    observeMetric("social.social_data.breaker", { outcome: "closed", by });
  }

  /** Remembers a 402 or 429 for the whole fleet. */
  async function noteRefusal(response: Response): Promise<number> {
    if (response.status === 402) {
      await mark(CREDITS, "empty", CREDITS_TTL_MS);
      await clear([BALANCE]);
      observeMetric("social.social_data.breaker", { outcome: "opened", reason: "no_credits" });
      return ASSIGN_TRIAL_MS;
    }
    if (response.status !== 429) return 0;
    const waitMs = retryAfterMs(response.headers.get("retry-after"), now()) ?? RATE_WAIT_MS;
    await onBoth([RATE], (target) => target.extend(RATE, now() + waitMs, waitMs));
    observeMetric("social.social_data.breaker", { outcome: "opened", reason: "rate_limited", waitMs });
    return waitMs;
  }

  /** One request. Its metric carries counts and the status only: never an id, a handle or a profile. */
  async function send(endpoint: SocialDataEndpoint, path: string, init: RequestInit, counts: Counts, signal: AbortSignal, retry = 0): Promise<SocialDataAnswer> {
    const startedMs = now();
    const report = (outcome: string, status: number | undefined, returned: number, error?: string) => observeMetric("social.social_data.call", {
      endpoint, outcome, status, requested: counts.requested, returned, missing: outcome === "ok" || outcome === "not_found" ? counts.requested - returned : 0,
      // The answers SocialData bills past three an hour. A balance read is free.
      noData: endpoint !== "balance" && (outcome === "ok" || outcome === "not_found") && returned === 0, retry, durationMs: now() - startedMs, error,
    });
    let status: number | undefined;
    try {
      const response = await fetcher(`${ORIGIN}${path}`, {
        ...init,
        headers: { ...init.headers, Authorization: `Bearer ${options.token}`, Accept: "application/json" },
        redirect: "error",
        signal,
      });
      status = response.status;
      if (response.ok) {
        const body: unknown = await response.json();
        const returned = counts.returned(body);
        if (returned === null) {
          report("unknown", status, 0, "malformed_body");
          return { kind: "unknown" };
        }
        report("ok", status, returned);
        return { kind: "ok", body };
      }
      await response.body?.cancel().catch(() => {});
      if (status === 404) {
        report("not_found", status, 0);
        return { kind: "not_found" };
      }
      report("refused", status, 0);
      return { kind: "refused", status, retryAfterMs: await noteRefusal(response) };
    } catch (error) {
      report("unknown", status, 0, errorLabel(error));
      return { kind: "unknown" };
    }
  }

  const blocked = (endpoint: SocialDataEndpoint, reason: SocialDataBlock["reason"], waitMs: number): SocialDataBlock => {
    observeMetric("social.social_data.blocked", { endpoint, reason });
    return { kind: "blocked", reason, retryAfterMs: Math.max(1_000, waitMs) };
  };

  /** Starts, or lengthens, the fleet's wait before the next display call. */
  async function waitDisplay(): Promise<number> {
    const [held] = await marks([DISPLAY]);
    const failures = (held ? waitSchema.safeParse(JSON.parse(held)).data?.failures ?? 0 : 0) + 1;
    const waitMs = Math.min(DISPLAY_WAIT_MAX_MS, DISPLAY_WAIT_MS * 2 ** Math.min(failures - 1, 10));
    // Outlives its own wait, so the next failure still knows how many came before it.
    await mark(DISPLAY, JSON.stringify({ untilMs: now() + waitMs, failures }), waitMs + DISPLAY_WAIT_MAX_MS);
    return waitMs;
  }

  /** How long a 429 still holds every call. */
  async function rateWait(): Promise<number> {
    const [untilMs] = await marks([RATE]);
    return Number(untilMs ?? 0) - now();
  }

  /** Reads the balance and returns why a display batch must still wait, or null. */
  async function checkBalance(lookups: number, creditsOpen: boolean): Promise<SocialDataBlock | null> {
    const answer = await send("balance", "/user/balance", {}, { requested: 0, returned: () => 0 }, AbortSignal.timeout(3_000));
    const balance = answer.kind === "ok" ? balanceSchema.safeParse(answer.body).data?.balance_usd : undefined;
    if (balance === undefined) return blocked("users_by_ids", "waiting", await waitDisplay());
    observeMetric("social.social_data.balance", { balanceUsd: balance });
    const affordable = Math.floor(balance / LOOKUP_USD);
    if (affordable - lookups < RESERVE_LOOKUPS) return blocked("users_by_ids", balance <= 0 ? "no_credits" : "low_credits", await waitDisplay());
    await mark(BALANCE, String(affordable), BALANCE_FRESH_MS);
    if (creditsOpen) await closeCredits("balance");
    return null;
  }

  return {
    store,

    async userByHandle(handle) {
      const [rate, credits] = await marks([RATE, CREDITS]);
      const rateMs = Number(rate ?? 0) - now();
      if (rateMs > 0) return blocked("user_by_handle", "rate_limited", rateMs);
      if (credits) {
        const trial = await store.lease(TRIAL, ASSIGN_TRIAL_MS).catch(() => local.lease(TRIAL, ASSIGN_TRIAL_MS));
        if (!trial) return blocked("user_by_handle", "no_credits", ASSIGN_TRIAL_MS);
      }
      const signal = AbortSignal.timeout(4_000);
      const ask = (retry: number) => send("user_by_handle", `/twitter/user/${encodeURIComponent(handle)}`, {}, { requested: 1, returned: () => 1 }, signal, retry);
      let answer = await ask(0);
      // SocialData's docs: a 500 is not billed and a retry typically succeeds.
      if (answer.kind === "refused" && answer.status >= 500) {
        await pause(SERVER_RETRY_MS);
        // Another process may have met the rate limit meanwhile.
        const waitMs = await rateWait();
        if (waitMs > 0) return blocked("user_by_handle", "rate_limited", waitMs);
        answer = await ask(1);
      }
      if (credits && (answer.kind === "ok" || answer.kind === "not_found")) await closeCredits("assignment");
      return answer;
    },

    async displayBlock(lookups) {
      const [rate, wait, credits, balance] = await marks([RATE, DISPLAY, CREDITS, BALANCE]);
      const rateMs = Number(rate ?? 0) - now();
      if (rateMs > 0) return blocked("users_by_ids", "rate_limited", rateMs);
      const waitMs = (wait ? waitSchema.safeParse(JSON.parse(wait)).data?.untilMs ?? 0 : 0) - now();
      if (waitMs > 0) return blocked("users_by_ids", credits ? "no_credits" : "waiting", waitMs);
      if (credits || Number(balance ?? 0) - lookups < RESERVE_LOOKUPS) {
        const block = await checkBalance(lookups, Boolean(credits));
        if (block) return block;
      }
      const minute = Math.floor(now() / 60_000);
      if (await store.add(`minute:${minute}`, 1, 120_000) > DISPLAY_PER_MINUTE) {
        return blocked("users_by_ids", "waiting", (minute + 1) * 60_000 - now());
      }
      // Counted before it is sent; the next balance read corrects it for profiles that did not come back.
      await store.add(BALANCE, -lookups, BALANCE_FRESH_MS);
      return null;
    },

    async usersByIds(ids) {
      const answer = await send("users_by_ids", "/twitter/users-by-ids", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids }),
      }, { requested: ids.length, returned: (body) => usersIn(body, ids)?.length ?? null }, AbortSignal.timeout(5_000));
      if (answer.kind === "refused" || answer.kind === "unknown") {
        await waitDisplay();
        return answer;
      }
      await clear([DISPLAY]);
      return answer.kind === "ok" ? { kind: "ok", users: usersIn(answer.body, ids) ?? [] } : answer;
    },
  };
}

/** This process's client over the fleet's store; null without a key. */
export function socialDataClient(): SocialDataClient | null {
  const token = runtimeConfig().homeSocialDataKey;
  if (!token) return null;
  return processSingleton("social.social-data", () => createSocialDataClient({ token, store: configuredSocialDataStore() }));
}
