import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";
import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";

/**
 * Home creators' X follower counts, refreshed at most once a day per X
 * account, read with X's app-only token (the X ruling of 2026-09-25: app
 * token plus the member's verified X id, no member tokens).
 *
 * X's docs (docs.x.com, read 2026-12-08): `GET /2/users?ids=` takes up to 100
 * ids, allows 300 requests per 15 minutes per app, and bills $0.010 per user
 * returned, a user being billed at most once per UTC day. A Home board names
 * at most 60 creators, so one request covers it and the day's cost is about a
 * cent per distinct creator.
 *
 * Ours: a reader never waits on X. It takes what the cache holds and queues
 * the ids it lacks or holds from more than a day ago; one request at a time
 * sends them. `homeXFollowerDailyLookups` caps the ids sent per process per
 * day (the spend ceiling: default 1,000 ids × $0.01 × 4 processes = $40 a day
 * at worst; X's once-per-UTC-day billing keeps the usual cost near a cent per
 * distinct creator). Each id counts against the day once, as X bills it once
 * a day: a retry of an id already counted is free. An id X does not return
 * waits a day too. A failed call keeps its ids queued and the next request
 * waits a minute; a call X refused (an error answer, nothing billed) gives its
 * ids' count back, while one that broke after it may have reached X keeps it.
 */
export const X_USERS_URL = "https://api.x.com/2/users";
export const X_USERS_PER_REQUEST = 100;
export const X_FOLLOWERS_FRESH_MS = 24 * 60 * 60 * 1000;
export const X_FOLLOWERS_RETRY_MS = 60_000;
const X_ID = /^[1-9][0-9]{0,19}$/;

/** `followers` is null for an id X answered without (suspended, deleted, protected): it waits a day like any other. */
type Entry = Readonly<{ followers: number | null; readMs: number }>;
type Fetcher = (input: string, init: RequestInit) => Promise<Response>;

export type XFollowerCache = Readonly<{
  /** The cached counts for `ids`; queues a refresh of the missing and stale ones. */
  read(ids: readonly string[]): ReadonlyMap<string, number>;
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
  /** The ids counted against today's cap; its size is the day's spend. */
  let charged = new Set<string>();

  /**
   * One request for `ids`: "ok"; "refused" when X answered with an error
   * (nothing billed); "unknown" when the call broke after it may have reached
   * X (a timeout, a broken body), which keeps its ids counted against the day.
   */
  async function send(ids: readonly string[]): Promise<"ok" | "refused" | "unknown"> {
    let refused = false;
    try {
      const url = `${X_USERS_URL}?ids=${ids.join(",")}&user.fields=public_metrics`;
      const response = await fetcher(url, { headers: { authorization: `Bearer ${options.token}` }, signal: AbortSignal.timeout(5_000) });
      refused = !response.ok;
      if (refused) throw new Error(`x_users_${response.status}`);
      const body = await response.json() as { data?: readonly { id?: unknown; public_metrics?: { followers_count?: unknown } }[] };
      const readMs = now();
      for (const id of ids) entries.set(id, { followers: null, readMs });
      for (const user of body.data ?? []) {
        const followers = user.public_metrics?.followers_count;
        if (typeof user.id === "string" && typeof followers === "number" && Number.isSafeInteger(followers) && followers >= 0) {
          entries.set(user.id, { followers, readMs });
        }
      }
      observeMetric("social.home.x_followers", { outcome: "ok", ids: ids.length });
      return "ok";
    } catch (error) {
      observeMetric("social.home.x_followers", { outcome: "unavailable", error: errorLabel(error) });
      return refused ? "refused" : "unknown";
    }
  }

  /** An id queued again while its request was in flight is fresh by now: drop it, so it is not sent twice. */
  function dropFresh(): void {
    for (const id of queued) {
      const entry = entries.get(id);
      if (entry && now() - entry.readMs < X_FOLLOWERS_FRESH_MS) queued.delete(id);
    }
  }

  /** Queue a failed batch again behind the pause. X bills nothing for a call it refused, so its newly counted ids are given back. */
  function failed(ids: readonly string[], counted: readonly string[], outcome: "refused" | "unknown"): void {
    if (outcome === "refused") for (const id of counted) charged.delete(id);
    for (const id of ids) queued.add(id);
    retryAfterMs = now() + X_FOLLOWERS_RETRY_MS;
  }

  /** Up to a request's worth of queued ids within the day's cap; an id already counted today is free. */
  function nextBatch(): { ids: string[]; counted: string[] } {
    const ids: string[] = [];
    const counted: string[] = [];
    for (const id of queued) {
      if (ids.length === X_USERS_PER_REQUEST) break;
      if (!charged.has(id)) {
        if (charged.size >= options.dailyLookups) continue;
        charged.add(id);
        counted.push(id);
      }
      ids.push(id);
      queued.delete(id);
    }
    return { ids, counted };
  }

  async function refresh(): Promise<void> {
    while (queued.size > 0 && now() >= retryAfterMs) {
      const today = new Date(now()).toISOString().slice(0, 10);
      if (today !== day) { day = today; charged = new Set(); }
      dropFresh();
      const { ids, counted } = nextBatch();
      if (ids.length === 0) return;
      const outcome = await send(ids);
      if (outcome !== "ok") return failed(ids, counted, outcome);
    }
  }

  return {
    read(ids) {
      const found = new Map<string, number>();
      if (!options.token || options.dailyLookups <= 0) return found;
      for (const id of new Set(ids)) {
        if (!X_ID.test(id)) continue;
        const entry = entries.get(id);
        if (entry && entry.followers !== null) found.set(id, entry.followers);
        if (!entry || now() - entry.readMs >= X_FOLLOWERS_FRESH_MS) queued.add(id);
      }
      if (queued.size > 0 && !busy) {
        busy = true;
        running = refresh().finally(() => { busy = false; });
      }
      return found;
    },
    settled: () => running,
  };
}

/** The process's cache, from the runtime config. */
export function xFollowersOf(ids: readonly string[]): ReadonlyMap<string, number> {
  const xIds = ids.filter((id) => X_ID.test(id));
  if (xIds.length === 0) return new Map();
  return processSingleton("social.home.x-followers", () => {
    const { xApiBearerToken, homeXFollowerDailyLookups } = runtimeConfig();
    return createXFollowerCache({ token: xApiBearerToken, dailyLookups: homeXFollowerDailyLookups });
  }).read(xIds);
}
