import { z } from "zod";

import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";
import { configuredRedis } from "@blast/core/lib/redis.ts";
import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";
import { socialDataClient, type SocialDataClient, type SocialDataUser } from "@blast/server/modules/social/social-data/client.ts";

/**
 * Home creators' X follower counts and handles, read through SocialData by the
 * member's verified X id. For display only: a fee assignment reads the handle
 * again from SocialData (`launch/creator-x.ts`) and never sees this cache.
 *
 * A reader never waits. It takes what this process holds and queues the ids it
 * lacks or holds from too long ago. The refresh then looks in the profiles the
 * backend processes share, and asks SocialData only for what none of them has:
 * one process at a time, up to 100 ids a request, so an id is read once for
 * the fleet. `homeXFollowerDailyLookups` caps the profiles the fleet asks for
 * per UTC day; each process also counts its own, in case Redis drops the
 * shared count.
 *
 * A count is kept six hours and shown while it is replaced. An id SocialData
 * answered without (suspended, deleted, protected) is asked for again after an
 * hour. A failed call says nothing about its ids: they stay queued behind the
 * breaker's wait (`social-data/client.ts`).
 *
 * `warm` runs on a clock (`outside-data/`), for accounts that nobody may have looked at yet. It takes what the
 * fleet has, which is free, and may ask SocialData only within its own small part of the same day's count.
 */
export const X_USERS_PER_REQUEST = 100;
export const X_FOLLOWERS_FRESH_MS = 6 * 60 * 60 * 1000;
export const X_FOLLOWERS_MISSING_MS = 60 * 60 * 1000;
/** Ours: how long the fleet keeps a count, so an outage shows old counts rather than none. */
const X_FOLLOWERS_KEPT_MS = 7 * 24 * 60 * 60 * 1000;
/** Ours: a process whose refresh could not run looks again this often, and only when Home is read. */
export const X_FOLLOWERS_RECHECK_MS = 10_000;
/** Longer than a balance read and a batch may take together. */
const REFRESH_LEASE_MS = 15_000;
/** Ours: at most this many ids wait for a lookup; more are dropped until there is room (a later Home read asks again). */
export const X_FOLLOWERS_MAX_QUEUED = 1_000;
/** Ours: at most this many counts are kept in this process; the oldest read goes first. */
export const X_FOLLOWERS_MAX_ENTRIES = 10_000;
/** Ours: the cache's hits, misses and held-back requests are logged together, at most this often. */
export const X_FOLLOWERS_REPORT_MS = 5 * 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const X_ID = /^[1-9][0-9]{0,19}$/;
export const X_HANDLE = /^[A-Za-z0-9_]{1,15}$/;

/** `followers` and `handle` are null when SocialData did not say; `missing` when it returned no profile at all. `freshMs` is how long after `readMs` it is asked for again. */
const entrySchema = z.object({
  followers: z.number().int().nonnegative().nullable(),
  handle: z.string().regex(X_HANDLE).nullable(),
  missing: z.boolean(),
  readMs: z.number().int().nonnegative(),
  freshMs: z.number().int().positive(),
});
type Entry = Readonly<z.infer<typeof entrySchema>>;

/** What this process knows of one X account. `failed`: the last time it asked SocialData brought no answer, so `unread` with it is a failure, and a known count is an old one. */
export type XFact = Readonly<{ state: "known" | "none" | "unread"; failed: boolean; followers: number | null; handle: string | null; readAtMs: number | null }>;

export type XFollowerCache = Readonly<{
  /** The cached counts for `ids`; queues a refresh of the missing and stale ones. */
  read(ids: readonly string[]): ReadonlyMap<string, number>;
  /** The cached handles for `ids`, queued like `read`. */
  handles(ids: readonly string[]): ReadonlyMap<string, string>;
  /** What is known of each of `ids` now. It counts nothing and starts nothing. */
  facts(ids: readonly string[]): ReadonlyMap<string, XFact>;
  /** Takes the fleet's profiles for `ids`, and asks for at most one batch of the rest within `warmLookups`: the ones nobody read, in their order, then the oldest. */
  warm(ids: readonly string[], signal?: AbortSignal): Promise<Readonly<{ unread: number; stale: number }>>;
  /** Resolves when the queued refresh (if any) settles; for tests. */
  settled(): Promise<void>;
}>;

const profileKey = (id: string) => `profile:${id}`;

function parseEntry(raw: string | null): Entry | null {
  if (raw === null) return null;
  try {
    return entrySchema.safeParse(JSON.parse(raw)).data ?? null;
  } catch {
    return null;
  }
}

export function createXFollowerCache(options: Readonly<{
  client: SocialDataClient | null;
  dailyLookups: number;
  /** `warm` asks for nothing once the fleet has asked for this many today, whoever wanted them. 0, the default: never. */
  warmLookups?: number;
  now?: () => number;
}>): XFollowerCache {
  const now = options.now ?? Date.now;
  const entries = new Map<string, Entry>();
  const queued = new Set<string>();
  const failed = new Set<string>();
  let running: Promise<void> = Promise.resolve();
  let busy = false;
  let recheckAtMs = 0;
  /** Once the day's cap is spent, only the shared profiles are read until the next day. */
  let askAtMs = 0;
  const noCounts = { fresh: 0, stale: 0, missing: 0, shared: 0, blocked: 0, blockedBy: undefined as string | undefined };
  let counts = { ...noCounts };
  let reportAtMs = now() + X_FOLLOWERS_REPORT_MS;

  /** This process's part of the day's count. */
  let own = { key: "", spent: 0 };

  const isFresh = (entry: Entry | undefined) => entry !== undefined && now() - entry.readMs < entry.freshMs;

  /** The entry, with what its profile left out as this process knows it. */
  function filled(id: string, entry: Entry): Entry {
    const known = entries.get(id);
    return entry.missing ? entry : { ...entry, followers: entry.followers ?? known?.followers ?? null, handle: entry.handle ?? known?.handle ?? null };
  }

  /** Store an entry as the newest, dropping the oldest past `X_FOLLOWERS_MAX_ENTRIES`. */
  function keep(id: string, entry: Entry): void {
    failed.delete(id);
    entries.delete(id);
    entries.set(id, entry);
    if (entries.size > X_FOLLOWERS_MAX_ENTRIES) entries.delete(entries.keys().next().value!);
  }

  /** Takes the fleet's profiles for `ids`. What is fresh there leaves the queue, and `waiting`. */
  async function readShared(client: SocialDataClient, ids: readonly string[], waiting: Set<string>): Promise<void> {
    const stored = await client.store.get(ids.map(profileKey));
    ids.forEach((id, index) => {
      const entry = parseEntry(stored[index] ?? null);
      if (entry && entry.readMs > (entries.get(id)?.readMs ?? -1)) {
        keep(id, filled(id, entry));
        counts.shared += 1;
      }
      if (isFresh(entries.get(id))) answered(id, waiting);
    });
  }

  function answered(id: string, waiting: Set<string>): void {
    waiting.delete(id);
    queued.delete(id);
  }

  /** The part of `ids` the fleet may still ask for while it has asked for no more than `most` today. */
  async function withinCap(client: SocialDataClient, ids: readonly string[], most: number): Promise<Readonly<{ ids: readonly string[]; resetsAtMs: number; giveBack: () => Promise<void> }>> {
    const day = Math.floor(now() / DAY_MS);
    const key = `lookups:${new Date(day * DAY_MS).toISOString().slice(0, 10)}`;
    if (own.key !== key) own = { key, spent: 0 };
    const add = async (amount: number) => {
      own.spent += amount;
      return Math.max(own.spent, await client.store.add(key, amount, 2 * DAY_MS));
    };
    // Nobody else counts while this process holds the lease, so what is over is not even counted. An add that says otherwise is taken back.
    const room = Math.max(0, most - Math.max(own.spent, Number((await client.store.get([key]))[0] ?? 0)));
    const wanted = ids.slice(0, room);
    const over = wanted.length === 0 ? 0 : Math.min(wanted.length, Math.max(0, await add(wanted.length) - most));
    if (over > 0) await add(-over);
    const allowed = wanted.slice(0, wanted.length - over);
    return { ids: allowed, resetsAtMs: (day + 1) * DAY_MS, giveBack: async () => { await add(-allowed.length); } };
  }

  /** Each asked id with its answer; an id SocialData left out gets an empty one. */
  function answersFor(ids: readonly string[], users: readonly SocialDataUser[]): ReadonlyMap<string, Entry> {
    const readMs = now();
    const answers = new Map<string, Entry>(ids.map((id) => [id, { followers: null, handle: null, missing: true, readMs, freshMs: X_FOLLOWERS_MISSING_MS }]));
    for (const { id_str: id, followers_count: followers, screen_name: handle } of users) {
      const told = {
        followers: typeof followers === "number" && Number.isSafeInteger(followers) && followers >= 0 ? followers : null,
        handle: typeof handle === "string" && X_HANDLE.test(handle) ? handle : null,
      };
      // An incomplete profile is asked for again as soon as a missing one is.
      const freshMs = told.followers !== null && told.handle !== null ? X_FOLLOWERS_FRESH_MS : X_FOLLOWERS_MISSING_MS;
      answers.set(id, { ...told, missing: false, readMs, freshMs });
    }
    return answers;
  }

  /** How many ids the fleet asks for at once: fewer after a 404 for several, more again with each answer. */
  async function batchSize(client: SocialDataClient): Promise<number> {
    const [size] = await client.store.get(["batch"]);
    return Number(size ?? X_USERS_PER_REQUEST);
  }

  /** The part of `wanted` that may be asked for now, already counted. Null, and nothing counted, when that is none of it. */
  async function takeBatch(client: SocialDataClient, wanted: readonly string[], isWarming: boolean, most: number, signal?: AbortSignal) {
    const batch = await withinCap(client, wanted, most);
    if (batch.ids.length === 0) {
      // `warm` has spent its part: readers still have theirs.
      if (isWarming) return null;
      askAtMs = batch.resetsAtMs;
      counts.blocked += 1;
      counts.blockedBy = "daily_cap";
      return null;
    }
    // Nothing was asked for yet, so a check that fails costs nothing of the day either.
    const block = await client.displayBlock(batch.ids.length).catch(async (error: unknown) => {
      await batch.giveBack();
      throw error;
    });
    if (block) {
      counts.blocked += 1;
      counts.blockedBy = block.reason;
    }
    if (!block && !signal?.aborted) return batch;
    await batch.giveBack();
    return null;
  }

  function noteFailure(ids: readonly string[]): void {
    if (failed.size > X_FOLLOWERS_MAX_ENTRIES) failed.clear();
    for (const id of ids) failed.add(id);
  }

  /** One request to SocialData for the first of `waiting`, while this process holds the fleet's lease. False ends this refresh. */
  async function ask(client: SocialDataClient, waiting: Set<string>, most: number, signal?: AbortSignal): Promise<boolean> {
    // Another process may have read them while this one waited for the lease.
    const size = await batchSize(client);
    const next = [...waiting].slice(0, size);
    await readShared(client, next, waiting);
    const wanted = next.filter((id) => waiting.has(id));
    if (wanted.length === 0) return waiting.size > 0;
    const batch = await takeBatch(client, wanted, waiting !== queued, most, signal);
    if (!batch) return false;
    const answer = await client.usersByIds(batch.ids);
    if (answer.kind === "refused" || answer.kind === "unknown") {
      noteFailure(batch.ids);
      if (answer.kind === "refused") await batch.giveBack();
      return false;
    }
    // SocialData's docs show a 404 "User not found" without saying when a batch gets it. It may be about one id of
    // several, so nothing is concluded: half as many are asked for after the wait, down to the one that is missing.
    if (answer.kind === "not_found" && batch.ids.length > 1) {
      noteFailure(batch.ids);
      await client.store.set([["batch", String(Math.ceil(batch.ids.length / 2))]], DAY_MS);
      return false;
    }
    if (size < X_USERS_PER_REQUEST) await client.store.set([["batch", String(Math.min(X_USERS_PER_REQUEST, size * 2))]], DAY_MS);
    const answers = answersFor(batch.ids, answer.kind === "ok" ? answer.users : []);
    for (const [id, entry] of answers) {
      keep(id, filled(id, entry));
      answered(id, waiting);
    }
    // As SocialData answered: what only this process knew stays here, so an old handle is not passed on as new.
    await client.store.set([...answers].map(([id, entry]) => [profileKey(id), JSON.stringify(entry)] as const), X_FOLLOWERS_KEPT_MS);
    return waiting.size > 0;
  }

  async function refresh(client: SocialDataClient): Promise<void> {
    recheckAtMs = now() + X_FOLLOWERS_RECHECK_MS;
    try {
      await readShared(client, [...queued], queued);
      let more = queued.size > 0;
      while (more && now() >= askAtMs) {
        const release = await client.store.lease("refresh", REFRESH_LEASE_MS);
        if (!release) return;
        try {
          more = await ask(client, queued, options.dailyLookups);
        } finally {
          await release();
        }
      }
      // Everything queued was answered, so the next new id need not wait.
      if (queued.size === 0) recheckAtMs = 0;
    } catch (error) {
      // Without the shared store nobody could tell whether another process already asked, so no one asks.
      observeMetric("social.home.x_followers", { outcome: "store_unavailable", error: errorLabel(error) });
    }
  }

  const readAtOf = (id: string) => entries.get(id)?.readMs ?? 0;
  async function warm(ids: readonly string[], signal?: AbortSignal): Promise<Readonly<{ unread: number; stale: number }>> {
    const { client, dailyLookups } = options;
    const most = Math.min(dailyLookups, options.warmLookups ?? 0);
    if (!client || dailyLookups <= 0) return { unread: 0, stale: 0 };
    // Not the readers' queue: that one may spend the whole day's count.
    const waiting = new Set(ids.filter((id) => X_ID.test(id) && !isFresh(entries.get(id))));
    await readShared(client, [...waiting], waiting);
    if (waiting.size > 0 && most > 0 && !signal?.aborted) {
      const release = await client.store.lease("refresh", REFRESH_LEASE_MS);
      try {
        if (release) await ask(client, new Set([...waiting].sort((a, b) => readAtOf(a) - readAtOf(b))), most, signal);
      } finally {
        await release?.();
      }
    }
    const left = [...waiting].filter((id) => !isFresh(entries.get(id)));
    const unread = left.filter((id) => !entries.has(id)).length;
    return { unread, stale: left.length - unread };
  }

  function report(): void {
    if (now() < reportAtMs) return;
    observeMetric("social.home.x_followers", { outcome: "cache", ...counts, queued: queued.size, entries: entries.size });
    counts = { ...noCounts };
    reportAtMs = now() + X_FOLLOWERS_REPORT_MS;
  }

  function start(client: SocialDataClient): void {
    if (queued.size === 0 || busy || now() < recheckAtMs) return;
    busy = true;
    running = refresh(client).finally(() => { busy = false; });
  }

  /** The cached `field` for `ids`; queues a refresh of the missing and stale ones. */
  function lookup<Field extends "followers" | "handle">(ids: readonly string[], field: Field): Map<string, NonNullable<Entry[Field]>> {
    const found = new Map<string, NonNullable<Entry[Field]>>();
    const { client } = options;
    if (!client || options.dailyLookups <= 0) return found;
    for (const id of new Set(ids)) {
      if (!X_ID.test(id)) continue;
      const entry = entries.get(id);
      const value = entry?.[field];
      if (value !== undefined && value !== null) found.set(id, value);
      const fresh = isFresh(entry);
      counts[fresh ? "fresh" : entry ? "stale" : "missing"] += 1;
      if (!fresh && queued.size < X_FOLLOWERS_MAX_QUEUED) queued.add(id);
    }
    report();
    start(client);
    return found;
  }

  return {
    read: (ids) => lookup(ids, "followers"),
    handles: (ids) => lookup(ids, "handle"),
    facts: (ids) => new Map(ids.map((id) => {
      const entry = entries.get(id);
      return [id, {
        state: entry ? (entry.missing ? "none" : "known") : "unread", failed: failed.has(id),
        followers: entry?.followers ?? null, handle: entry?.handle ?? null, readAtMs: entry?.readMs ?? null,
      }] as const;
    })),
    warm,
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
  const { homeXFollowerDailyLookups: dailyLookups, homeXWarmDailyLookups } = runtimeConfig();
  // Without the shared count every process would spend that part for itself.
  const warmLookups = configuredRedis("cache") ? homeXWarmDailyLookups : 0;
  return createXFollowerCache({ client: socialDataClient(), dailyLookups, warmLookups });
});

/** The process's cache, for the clock that keeps it warm (`outside-data/`). */
export const homeXFollowers = (): Pick<XFollowerCache, "facts" | "warm"> => processCache();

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
