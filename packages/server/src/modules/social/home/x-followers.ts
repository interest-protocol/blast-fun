import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";
import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";

/**
 * Home creators' X follower counts, read through SocialData (the X data
 * provider the backend already uses for launch handle lookups, key
 * `SOCIAL_DATA_API_KEY`) by the member's verified X id.
 *
 * SocialData's docs (docs.socialdata.tools, read 2026-12-08):
 * `POST /twitter/users-by-ids` takes up to 100 ids and returns
 * `users[].{id_str, screen_name, followers_count}`; it bills $0.0002 per profile returned,
 * never a failed request (402 when the balance is empty); 120 requests a
 * minute per account, shared with every endpoint.
 *
 * Ours: a reader never waits on SocialData. It takes what the cache holds and
 * queues the ids it lacks or holds from more than an hour ago; one request at a
 * time sends them. `homeXFollowerDailyLookups` caps the profiles asked for per
 * process per UTC day (the spend ceiling: default 5,000 × $0.0002 × 4
 * processes = $4 a day at worst; a board of 60 creators refreshed hourly costs
 * about $0.30 a day per process). An id SocialData does not return waits an
 * hour too. A failed call keeps its ids queued and the next request waits a
 * minute; a call SocialData refused (an error answer, nothing billed) gives
 * its count back, while one that broke after it may have reached SocialData
 * (a timeout) keeps it. The same answer gives each id's current handle, for a
 * coin launched for an X account that no member has linked.
 */
export const X_USERS_URL = "https://api.socialdata.tools/twitter/users-by-ids";
export const X_USERS_PER_REQUEST = 100;
export const X_FOLLOWERS_FRESH_MS = 60 * 60 * 1000;
export const X_FOLLOWERS_RETRY_MS = 60_000;
/** Ours: at most this many ids wait for a lookup; more are dropped until there is room (a later Home read asks again). */
export const X_FOLLOWERS_MAX_QUEUED = 1_000;
/** Ours: at most this many counts are kept; the oldest read goes first. */
export const X_FOLLOWERS_MAX_ENTRIES = 10_000;
const X_ID = /^[1-9][0-9]{0,19}$/;
export const X_HANDLE = /^[A-Za-z0-9_]{1,15}$/;

/** `followers` and `handle` are null for an id SocialData answered without (suspended, deleted, protected): it waits like any other. */
type Entry = Readonly<{ followers: number | null; handle: string | null; readMs: number }>;
type Fetcher = (input: string, init: RequestInit) => Promise<Response>;

export type XFollowerCache = Readonly<{
  /** The cached counts for `ids`; queues a refresh of the missing and stale ones. */
  read(ids: readonly string[]): ReadonlyMap<string, number>;
  /** The cached handles for `ids`, queued like `read`. */
  handles(ids: readonly string[]): ReadonlyMap<string, string>;
  /** Resolves when the queued refresh (if any) settles; for tests. */
  settled(): Promise<void>;
}>;

export function createXFollowerCache(options: Readonly<{
  token: string | null;
  dailyLookups: number;
  fetch?: Fetcher;
  now?: () => number;
}>): XFollowerCache {
  const now = options.now ?? Date.now;
  const fetcher = options.fetch ?? fetch;
  const entries = new Map<string, Entry>();
  const queued = new Set<string>();
  let running: Promise<void> = Promise.resolve();
  let busy = false;
  let retryAfterMs = 0;
  let day = "";
  /** Profiles asked for today, against the day's cap. */
  let spent = 0;

  /**
   * One request for `ids`: "ok"; "refused" when SocialData answered with an
   * error (nothing billed); "unknown" when the call broke after it may have
   * reached SocialData (a timeout, a broken body), which keeps its count.
   */
  async function send(ids: readonly string[]): Promise<"ok" | "refused" | "unknown"> {
    let refused = false;
    let status: number | undefined;
    try {
      const response = await fetcher(X_USERS_URL, {
        method: "POST",
        headers: { Authorization: `Bearer ${options.token}`, Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ ids }),
        redirect: "error",
        signal: AbortSignal.timeout(5_000),
      });
      status = response.status;
      // Ours: SocialData's docs show a 404 "User not found" without saying when a batch gets it; read it as no users, so those ids wait an hour instead of retrying every minute.
      refused = !response.ok && response.status !== 404;
      if (refused) throw new Error(`socialdata_users_${response.status}`);
      const body: { users?: readonly { id_str?: unknown; screen_name?: unknown; followers_count?: unknown }[] } = response.status === 404 ? {} : await response.json();
      const readMs = now();
      const answers = readUsers(body.users ?? [], readMs);
      for (const id of ids) keep(id, answers.get(id) ?? { followers: null, handle: null, readMs });
      observeMetric("social.home.x_followers", { outcome: "ok", ids: ids.length, status });
      return "ok";
    } catch (error) {
      observeMetric("social.home.x_followers", { outcome: "unavailable", error: errorLabel(error), status });
      return refused ? "refused" : "unknown";
    }
  }

  /** Each answered user by id, with a follower count and handle only when they are valid. */
  function readUsers(users: readonly { id_str?: unknown; screen_name?: unknown; followers_count?: unknown }[], readMs: number): Map<string, Entry> {
    const answers = new Map<string, Entry>();
    for (const user of users) {
      if (typeof user.id_str !== "string") continue;
      const followers = user.followers_count;
      const handle = user.screen_name;
      answers.set(user.id_str, {
        followers: typeof followers === "number" && Number.isSafeInteger(followers) && followers >= 0 ? followers : null,
        handle: typeof handle === "string" && X_HANDLE.test(handle) ? handle : null,
        readMs,
      });
    }
    return answers;
  }

  /** Store an entry as the newest, dropping the oldest past `X_FOLLOWERS_MAX_ENTRIES`. */
  function keep(id: string, entry: Entry): void {
    entries.delete(id);
    entries.set(id, entry);
    for (const oldest of entries.keys()) {
      if (entries.size <= X_FOLLOWERS_MAX_ENTRIES) break;
      entries.delete(oldest);
    }
  }

  /** An id queued again while its request was in flight is fresh by now: drop it, so it is not sent twice. */
  function dropFresh(): void {
    for (const id of queued) {
      const entry = entries.get(id);
      if (entry && now() - entry.readMs < X_FOLLOWERS_FRESH_MS) queued.delete(id);
    }
  }

  /** Queue a failed batch again behind the pause. SocialData bills nothing for a call it refused, so its count is given back. */
  function failed(ids: readonly string[], outcome: "refused" | "unknown"): void {
    if (outcome === "refused") spent -= ids.length;
    for (const id of ids) queued.add(id);
    retryAfterMs = now() + X_FOLLOWERS_RETRY_MS;
  }

  /** Up to a request's worth of queued ids within the day's cap, counted against it. */
  function nextBatch(): string[] {
    const ids = [...queued].slice(0, Math.max(0, Math.min(X_USERS_PER_REQUEST, options.dailyLookups - spent)));
    for (const id of ids) queued.delete(id);
    spent += ids.length;
    return ids;
  }

  async function refresh(): Promise<void> {
    while (queued.size > 0 && now() >= retryAfterMs) {
      const today = new Date(now()).toISOString().slice(0, 10);
      if (today !== day) { day = today; spent = 0; }
      dropFresh();
      const ids = nextBatch();
      if (ids.length === 0) return;
      const outcome = await send(ids);
      if (outcome !== "ok") return failed(ids, outcome);
    }
  }

  /** The cached `field` for `ids`; queues a refresh of the missing and stale ones. */
  function lookup<Field extends "followers" | "handle">(ids: readonly string[], field: Field): Map<string, NonNullable<Entry[Field]>> {
    const found = new Map<string, NonNullable<Entry[Field]>>();
    if (!options.token || options.dailyLookups <= 0) return found;
    for (const id of new Set(ids)) {
      if (!X_ID.test(id)) continue;
      const entry = entries.get(id);
      const value = entry?.[field];
      if (value !== undefined && value !== null) found.set(id, value);
      if ((!entry || now() - entry.readMs >= X_FOLLOWERS_FRESH_MS) && queued.size < X_FOLLOWERS_MAX_QUEUED) queued.add(id);
    }
    if (queued.size > 0 && !busy) {
      busy = true;
      running = refresh().finally(() => { busy = false; });
    }
    return found;
  }

  return {
    read: (ids) => lookup(ids, "followers"),
    handles: (ids) => lookup(ids, "handle"),
    settled: () => running,
  };
}

/** True when follower lookups are configured (a SocialData key and a daily allowance), so callers can skip the X-id read. */
export function xFollowersEnabled(): boolean {
  try {
    const { homeSocialDataKey, homeXFollowerDailyLookups } = runtimeConfig();
    return Boolean(homeSocialDataKey) && homeXFollowerDailyLookups > 0;
  } catch {
    // Startup already refuses a bad config; a caller without one (a test) has lookups off.
    return false;
  }
}

const processCache = () => processSingleton("social.home.x-followers", () => {
  const { homeSocialDataKey, homeXFollowerDailyLookups } = runtimeConfig();
  return createXFollowerCache({ token: homeSocialDataKey, dailyLookups: homeXFollowerDailyLookups });
});

/** The process's cached follower counts. */
export function xFollowersOf(ids: readonly string[]): ReadonlyMap<string, number> {
  const xIds = ids.filter((id) => X_ID.test(id));
  return xIds.length === 0 ? new Map() : processCache().read(xIds);
}

/** The process's cached handles, from the same lookups as the follower counts. */
export function xHandlesOf(ids: readonly string[]): ReadonlyMap<string, string> {
  const xIds = ids.filter((id) => X_ID.test(id));
  return xIds.length === 0 ? new Map() : processCache().handles(xIds);
}
