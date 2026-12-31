import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";
import { databaseErrorCause } from "@blast/core/modules/database/retry.ts";
import type { RefreshTurn, RefreshTurns } from "./refresh-turns.ts";

/**
 * A load. It may report when its data was read (`readAt`, epoch ms) if that
 * is earlier than the load's start, as an answer reused from another process
 * is; the entry then ages from that time. `background`: it runs in its turn, and nobody waited for it when it began.
 */
export type ReadLoad<T> = (readAt: (ms: number) => void, background?: boolean) => Promise<T>;

/** Bounded, process-local public read reuse. No Redis or authorization state. */
export type ReadCache<T> = Readonly<{
  /** `background`: nobody waits for this answer (a publisher's read), so its load takes a turn even with nothing cached. */
  read(key: string, load: ReadLoad<T>, age?: (ms: number, readAtMs: number) => void, options?: Readonly<{ background?: boolean }>): Promise<T>;
  clear(): void;
}>;

/** The fleet-wide public read tier (`publicReadCache`): one load of a key per `ttlMs` across every process. */
export type SharedPublicRead = (<T>(key: string, load: () => Promise<T>, ttlMs: number, valueReadAt?: (value: T) => number) => Promise<T>) & Readonly<{
  /** What is stored now, or null. It never loads and never holds up a load. */
  peek?: SharedPeek;
  /** Store an answer its caller read anyway (epoch ms `readAtMs`), for whoever asks next. It never fails its caller. */
  put?: <T>(key: string, value: T, ttlMs: number, readAtMs: number) => Promise<void>;
}>;
type SharedPeek = <T>(key: string) => Promise<T | null>;

/** How long one process's read is reused by the others: the CDN's `s-maxage=10`. */
export const SHARED_READ_TTL_MS = 10_000;

/**
 * `load` through the fleet-wide tier, so the API's processes share one read
 * of a public answer instead of each running it against the replica. The
 * answer carries the time its read began, and the local entry ages from that
 * time: a reused answer is never sent as fresher than it is. `ttlMs` is ten seconds at most.
 */
export function sharedLoad<T>(shared: SharedPublicRead | undefined, key: string, load: ReadLoad<T>, now = Date.now, ttlMs = SHARED_READ_TTL_MS): ReadLoad<T> {
  if (!shared) return load;
  return async (readAt, background) => {
    const stored = await shared(key, async () => {
      let readAtMs = now();
      const value = await load((ms) => { readAtMs = Math.min(readAtMs, ms); }, background);
      return { readAtMs, value };
    }, ttlMs, (value) => value.readAtMs);
    readAt(stored.readAtMs);
    return stored.value;
  };
}

/** What another process stored with `sharedLoad`. */
export const peekSharedLoad = <T>(peek: SharedPeek, key: string): Promise<Readonly<{ readAtMs: number; value: T }> | null> => peek(key);

type Entry<T> = { startedMs: number; pending: boolean; value: Promise<T>; next?: Entry<T>; turn?: RefreshTurn };

/**
 * One load per key at a time; concurrent reads of a key share it. With
 * `stale`, an answer past `ttlMs` is still served for up to `stale.ms` more
 * while one background load replaces it, so readers do not wait on a refresh
 * and a failed refresh keeps the last good answer (counted as
 * `read_cache.refresh` under `stale.label`). Past that bound, readers wait for
 * a fresh load again. A failed load is never kept. Ages count from the load's
 * start, or from the earlier read time it reports.
 *
 * With `stale.turns`, refreshes and `background` loads wait for their turn. A reader with no answer to be served
 * never does: its load starts at once, and one still in the line leaves it.
 */
export function createReadCache<T>(ttlMs: number, maxEntries: number, now = Date.now, stale?: Readonly<{ ms: number; label: string; turns?: RefreshTurns; /** A failed refresh that isn't worth counting. */ quiet?: (error: unknown) => boolean }>): ReadCache<T> {
  const staleMs = stale?.ms ?? 0;
  const label = stale?.label ?? "";
  const entries = new Map<string, Entry<T>>();
  const ageOf = (entry: Entry<T>) => Math.max(0, now() - entry.startedMs);
  const serve = (entry: Entry<T>, age?: (ms: number, readAtMs: number) => void) => entry.value.then((value) => { age?.(ageOf(entry), entry.startedMs); return value; });
  const keep = (key: string, entry: Entry<T>) => {
    entries.delete(key);
    entries.set(key, entry);
    while (entries.size > maxEntries) entries.delete(entries.keys().next().value!);
  };
  const start = (key: string, load: ReadLoad<T>, turn?: RefreshTurn): Entry<T> => {
    const run = (background: boolean) => load((ms) => { entry.startedMs = Math.min(entry.startedMs, ms); }, background);
    const runInTurn = async (granted: RefreshTurn["granted"]) => {
      const release = await granted;
      entry.startedMs = now();
      try {
        return await run(release !== null);
      } finally {
        release?.();
      }
    };
    const entry: Entry<T> = { startedMs: now(), pending: true, turn, value: Promise.resolve().then(() => (turn ? runInTurn(turn.granted) : run(false))) };
    entry.value = entry.value.then((value) => {
      entry.pending = false;
      return value;
    }, (error: unknown) => {
      // A read can still take over this refresh as it fails. It fails once; the read after it loads again.
      entry.pending = false;
      entry.startedMs = Number.NEGATIVE_INFINITY;
      if (entries.get(key) === entry) entries.delete(key);
      throw error;
    });
    return entry;
  };
  const refresh = (key: string, held: Entry<T>, load: ReadLoad<T>): Entry<T> => {
    const next = start(key, load, stale?.turns?.take());
    next.value.then(() => { if (entries.get(key) === held) keep(key, next); }, (error: unknown) => {
      if (held.next === next) held.next = undefined;
      if (!stale?.quiet?.(error)) observeMetric("read_cache.refresh", { cache: label, outcome: "failed", cause: errorLabel(databaseErrorCause(error)) });
    });
    return next;
  };
  return {
    read(key, load, age, { background = false } = {}) {
      const held = entries.get(key);
      if (held && (held.pending || ageOf(held) < ttlMs)) {
        if (!background) held.turn?.skip();
        return serve(held, age);
      }
      if (held && ageOf(held) < ttlMs + staleMs) {
        held.next ??= refresh(key, held, load);
        return serve(held, age);
      }
      const entry = held?.next ?? start(key, load, background ? stale?.turns?.take() : undefined);
      if (!background) entry.turn?.skip();
      keep(key, entry);
      return serve(entry, age);
    },
    clear: () => entries.clear(),
  };
}
