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
 * - 402, or a balance read of zero, stops display calls until a balance read shows money again. That read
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
/** Kept for fee assignments: $0.10, give or take the lookups that end while a balance is read. */
export const RESERVE_LOOKUPS = 500;
/** Requests a minute the fleet's display calls may use, balance reads included, of the account's 120. */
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
/** What the last balance read can still pay for, in lookups, less what was sent since. */
const BALANCE = "balance";
const DISPLAY = "display";
const TRIAL = "trial";

const waitSchema = z.object({ untilMs: z.number(), failures: z.number().int().positive(), reason: z.enum(["no_credits", "low_credits", "waiting"]) });
/** The documented 404 for an account that does not exist. */
const noUserSchema = z.object({ status: z.literal("error"), message: z.string().regex(/user not found/i) });
const balanceSchema = z.object({ balance_usd: z.number() });
const userSchema = z.object({ id_str: z.string().regex(/^[1-9][0-9]{0,19}$/), screen_name: z.string().regex(/^[A-Za-z0-9_]{1,15}$/) });
const usersSchema = z.object({ users: z.array(z.object({ id_str: z.string(), screen_name: z.unknown().optional(), followers_count: z.unknown().optional() })) });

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
  /** The stable id of the account that has `handle` now, always from SocialData. */
  userByHandle(handle: string): Promise<Readonly<{ kind: "ok"; id: string }> | Exclude<SocialDataAnswer, { kind: "ok" }> | SocialDataBlock>;
  /** Null when a display batch of `lookups` may go out now, which it then counts. The caller holds the fleet's display lease. */
  displayBlock(lookups: number): Promise<SocialDataBlock | null>;
  /** The profiles SocialData returned for a display batch, or why there are none. A failure, or a 404 for several ids, starts the shared display wait. */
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

/** The account behind `handle`, or null. The path takes a numeric id too, so the returned handle must match. */
function userIn(body: unknown, handle: string): string | null {
  const user = userSchema.safeParse(body).data;
  return user?.screen_name.toLowerCase() === handle.toLowerCase() ? user.id_str : null;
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

  /** Refusals the shared store has not taken yet, because it was away. */
  const unshared = new Set<typeof RATE | typeof CREDITS>();

  const storeAway = (error: unknown) => observeMetric("social.social_data.breaker", { outcome: "store_unavailable", error: errorLabel(error) });

  /** Gives the shared store the refusals this process met while it was away and that still hold. A mark that is out of date closes like any other. */
  async function catchUp(): Promise<void> {
    for (const key of unshared) {
      const value = (await local.get([key]))[0];
      if (value && key === RATE) await store.extend(key, Number(value), Math.max(1, Number(value) - now()));
      if (value && key === CREDITS) await store.set([[key, value]], CREDITS_TTL_MS);
      unshared.delete(key);
    }
  }

  /** The breaker's marks, from this process's own copy while the shared store is away, so an assignment never waits on Redis. */
  async function marks(keys: readonly string[]): Promise<readonly (string | null)[]> {
    try {
      await catchUp();
      const values = [...await store.get(keys)];
      // The longer of the two waits: Redis may have dropped one this process knows of, or go away right after.
      const at = keys.indexOf(RATE);
      if (at >= 0) {
        const shared = Number(values[at] ?? 0);
        if (shared > now()) await local.extend(RATE, shared, shared - now());
        values[at] = (await local.get([RATE]))[0] ?? null;
      }
      return values;
    } catch (error) {
      storeAway(error);
      return local.get(keys);
    }
  }

  async function onBoth(change: (target: SocialDataStore) => Promise<void>, refusal?: typeof RATE | typeof CREDITS): Promise<void> {
    await change(local);
    if (store === local) return;
    try {
      await change(store);
    } catch (error) {
      storeAway(error);
      if (refusal) unshared.add(refusal);
    }
  }

  const mark = (key: string, value: string, ttlMs: number) => onBoth((target) => target.set([[key, value]], ttlMs), key === CREDITS ? key : undefined);
  const clear = (keys: readonly string[]) => onBoth((target) => target.remove(keys));

  async function closeCredits(by: "balance" | "assignment"): Promise<void> {
    await clear([CREDITS, DISPLAY]);
    observeMetric("social.social_data.breaker", { outcome: "closed", by });
  }

  async function openCredits(): Promise<void> {
    await mark(CREDITS, "empty", CREDITS_TTL_MS);
    await clear([BALANCE]);
    observeMetric("social.social_data.breaker", { outcome: "opened", reason: "no_credits" });
  }

  /** Remembers a 402 or 429 for the whole fleet. */
  async function noteRefusal(response: Response): Promise<number> {
    if (response.status === 402) {
      await openCredits();
      return ASSIGN_TRIAL_MS;
    }
    if (response.status !== 429) return 0;
    const waitMs = retryAfterMs(response.headers.get("retry-after"), now()) ?? RATE_WAIT_MS;
    await onBoth((target) => target.extend(RATE, now() + waitMs, waitMs), RATE);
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
      if (status === 404) {
        // Another 404, such as a gateway's, says nothing about the account.
        const known = noUserSchema.safeParse(await response.json().catch(() => null)).success;
        report(known ? "not_found" : "unknown", status, 0, known ? undefined : "unexpected_404");
        return { kind: known ? "not_found" : "unknown" };
      }
      await response.body?.cancel().catch(() => {});
      report("refused", status, 0);
      return { kind: "refused", status, retryAfterMs: await noteRefusal(response) };
    } catch (error) {
      report("unknown", status, 0, errorLabel(error));
      return { kind: "unknown" };
    }
  }

  const blocked = (reason: SocialDataBlock["reason"], waitMs: number): SocialDataBlock => ({ kind: "blocked", reason, retryAfterMs: Math.max(1_000, waitMs) });

  /** Starts, or lengthens, the fleet's wait before the next display call. */
  async function waitDisplay(reason: z.infer<typeof waitSchema>["reason"]): Promise<SocialDataBlock> {
    const [held] = await marks([DISPLAY]);
    const failures = (held ? waitSchema.safeParse(JSON.parse(held)).data?.failures ?? 0 : 0) + 1;
    const waitMs = Math.min(DISPLAY_WAIT_MAX_MS, DISPLAY_WAIT_MS * 2 ** Math.min(failures - 1, 10));
    // Outlives its own wait, so the next failure still knows how many came before it.
    await mark(DISPLAY, JSON.stringify({ untilMs: now() + waitMs, failures, reason }), waitMs + DISPLAY_WAIT_MAX_MS);
    return blocked(reason, waitMs);
  }

  /** Counts one display request against the minute's share, or says how long to wait for the next. */
  async function takeRequest(): Promise<SocialDataBlock | null> {
    const minute = Math.floor(now() / 60_000);
    const used = await store.add(`minute:${minute}`, 1, 120_000);
    return used > DISPLAY_PER_MINUTE ? blocked("waiting", (minute + 1) * 60_000 - now()) : null;
  }

  /** Reads the balance and returns why display calls must still wait, or null. */
  async function checkBalance(lookups: number, creditsOpen: boolean): Promise<SocialDataBlock | null> {
    const busy = await takeRequest();
    if (busy) return busy;
    const answer = await send("balance", "/user/balance", {}, { requested: 0, returned: (body) => balanceSchema.safeParse(body).success ? 0 : null }, AbortSignal.timeout(3_000));
    const balance = answer.kind === "ok" ? balanceSchema.safeParse(answer.body).data?.balance_usd : undefined;
    if (balance === undefined) return waitDisplay("waiting");
    observeMetric("social.social_data.balance", { balanceUsd: balance });
    // Nothing left is what a 402 says, so the next assignment that is answered closes the breaker here too.
    if (balance <= 0 && !creditsOpen) await openCredits();
    const affordable = Math.floor(balance / LOOKUP_USD);
    if (affordable - lookups < RESERVE_LOOKUPS) return waitDisplay(balance <= 0 ? "no_credits" : "low_credits");
    await mark(BALANCE, String(affordable), BALANCE_FRESH_MS);
    if (creditsOpen) await closeCredits("balance");
    return null;
  }

  /** What holds display calls now, from the marks alone. */
  async function displayHold(): Promise<Readonly<{ block: SocialDataBlock | null; creditsOpen: boolean }>> {
    const [rate, wait, credits] = await marks([RATE, DISPLAY, CREDITS]);
    const creditsOpen = Boolean(credits);
    const rateMs = Number(rate ?? 0) - now();
    if (rateMs > 0) return { block: blocked("rate_limited", rateMs), creditsOpen };
    const held = wait ? waitSchema.safeParse(JSON.parse(wait)).data : undefined;
    const waitMs = (held?.untilMs ?? 0) - now();
    return { block: held && waitMs > 0 ? blocked(creditsOpen ? "no_credits" : held.reason, waitMs) : null, creditsOpen };
  }

  /** What holds an assignment now. Without credits one goes through as the fleet's trial; `trying` is that one's own retry. */
  async function assignHold(trying: boolean): Promise<Readonly<{ block: SocialDataBlock | null; creditsOpen: boolean }>> {
    const [rate, credits] = await marks([RATE, CREDITS]);
    const creditsOpen = Boolean(credits);
    const rateMs = Number(rate ?? 0) - now();
    if (rateMs > 0) return { block: blocked("rate_limited", rateMs), creditsOpen };
    if (!creditsOpen || trying) return { block: null, creditsOpen };
    const trial = await store.lease(TRIAL, ASSIGN_TRIAL_MS).catch(() => local.lease(TRIAL, ASSIGN_TRIAL_MS));
    return { block: trial ? null : blocked("no_credits", ASSIGN_TRIAL_MS), creditsOpen };
  }

  return {
    store,

    async userByHandle(handle) {
      const held = (block: SocialDataBlock) => {
        observeMetric("social.social_data.blocked", { endpoint: "user_by_handle", reason: block.reason });
        return block;
      };
      const first = await assignHold(false);
      if (first.block) return held(first.block);
      const signal = AbortSignal.timeout(4_000);
      const ask = (retry: number) => send("user_by_handle", `/twitter/user/${encodeURIComponent(handle)}`, {},
        { requested: 1, returned: (body) => userIn(body, handle) === null ? null : 1 }, signal, retry);
      let { creditsOpen } = first;
      let answer = await ask(0);
      // SocialData's docs: a 500 is not billed and a retry typically succeeds.
      if (answer.kind === "refused" && answer.status >= 500) {
        await pause(SERVER_RETRY_MS);
        // Another process may have been refused meanwhile.
        const again = await assignHold(first.creditsOpen);
        if (again.block) return held(again.block);
        creditsOpen ||= again.creditsOpen;
        answer = await ask(1);
      }
      if (answer.kind === "refused") return answer;
      // Billed, or it may be: display calls must not count on it any more. Without a balance held, the next one reads it.
      await store.add(BALANCE, -1, BALANCE_FRESH_MS).catch(storeAway);
      if (answer.kind === "unknown") return answer;
      if (creditsOpen) await closeCredits("assignment");
      const id = answer.kind === "ok" ? userIn(answer.body, handle) : null;
      return id === null ? { kind: "not_found" } : { kind: "ok", id };
    },

    async displayBlock(lookups) {
      const { block, creditsOpen } = await displayHold();
      if (block) return block;
      if (creditsOpen || !await store.spend(BALANCE, lookups, RESERVE_LOOKUPS)) {
        const low = await checkBalance(lookups, creditsOpen);
        if (low) return low;
        // The balance read took a while: another process may have been refused, or have spent it, meanwhile.
        const again = await displayHold();
        if (again.block) return again.block;
        if (again.creditsOpen || !await store.spend(BALANCE, lookups, RESERVE_LOOKUPS)) {
          return waitDisplay(again.creditsOpen ? "no_credits" : "low_credits");
        }
      }
      return takeRequest();
    },

    async usersByIds(ids) {
      const answer = await send("users_by_ids", "/twitter/users-by-ids", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids }),
      }, { requested: ids.length, returned: (body) => usersIn(body, ids)?.length ?? null }, AbortSignal.timeout(5_000));
      if (answer.kind === "refused" || answer.kind === "unknown") {
        await waitDisplay("waiting");
        return answer;
      }
      // Not documented for several ids: it may be about one of them.
      if (answer.kind === "not_found" && ids.length > 1) await waitDisplay("waiting");
      else await clear([DISPLAY]);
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
