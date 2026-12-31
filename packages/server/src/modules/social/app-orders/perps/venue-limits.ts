import { setTimeout as delay } from "node:timers/promises";

import { observeMetric } from "@blast/core/lib/metrics.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";

import { peekSharedLoad, sharedLoad, type ReadLoad, type SharedPublicRead } from "../../read-cache.ts";
import type { Budget, TakeTogether } from "./shared-budget.ts";

/** What protects a venue and this process from too many reads. */

export class VenueBusyError extends Error {
  override readonly name = "VenueBusyError";
}
/** Nothing was asked, because the last read failed a moment ago. That one was counted. */
export class VenueRestingError extends VenueBusyError {}
export const isResting = (error: unknown): boolean => error instanceof VenueRestingError;

/**
 * Lets `most` requests go in any `windowMs`. The next one fails at once instead of reaching the venue. With `together`, the
 * count of all processes decides, and `most` only when that can't be asked. After it was away, `most` holds for one more
 * window: what the processes sent meanwhile is not in the count.
 */
export function withinBudget(transport: typeof fetch, { venue, most, windowMs }: Budget, now: () => number = Date.now, together?: TakeTogether): typeof fetch {
  const sent: number[] = [];
  let aloneUntilMs = Number.NEGATIVE_INFINITY;
  return (async (...ask: Parameters<typeof fetch>) => {
    const answer = together ? await together() : undefined;
    const nowMs = now();
    while (sent.length > 0 && sent[0]! <= nowMs - windowMs) sent.shift();
    if (answer === "away") aloneUntilMs = nowMs + windowMs;
    const alone = !together || nowMs < aloneUntilMs;
    if (answer === false || answer === "late" || (alone && sent.length >= most)) {
      observeMetric("app_perps.venue_budget", { venue, outcome: "spent" });
      throw new VenueBusyError(`Too many reads of ${venue} at once.`);
    }
    sent.push(nowMs);
    return transport(...ask);
  }) as typeof fetch;
}

/** Waits for a shared read, but not long: a venue that is slow must not hold everyone who asks. The read goes on, and its answer is there for the next one. */
export async function within<Value>(waitMs: number, read: Promise<Value>): Promise<Value> {
  const waited = new AbortController();
  const late = delay(waitMs, undefined, { signal: waited.signal, ref: false }).then(() => { throw new VenueBusyError("The venue is slow."); });
  try {
    return await Promise.race([read, late]);
  } finally {
    late.catch(() => undefined);
    waited.abort();
  }
}

/**
 * `within`, but the wait counts from when the read of `key` began, whoever began it. Those who ask while it is late already
 * leave at once, so one slow read holds people only in its first `waitMs`, however many they are. No more than `most` wait
 * at a time: the others get what is there already, or leave, so that a slow venue doesn't take the places of the other one.
 */
export function patience(waitMs: number, now: () => number = Date.now, most = Number.POSITIVE_INFINITY) {
  const begun = new Map<string, Readonly<{ ms: number }>>();
  let waiting = 0;
  return {
    /** Put it around the read itself. */
    timed: <Value, Ask extends readonly unknown[]>(key: string, load: (...ask: Ask) => Promise<Value>) => async (...ask: Ask): Promise<Value> => {
      const mine = { ms: now() };
      begun.set(key, mine);
      try {
        return await load(...ask);
      } finally {
        if (begun.get(key) === mine) begun.delete(key);
      }
    },
    async wait<Value>(key: string, read: Promise<Value>): Promise<Value> {
      if (waiting >= most) return within(0, read);
      waiting += 1;
      try {
        return await within(Math.max(0, (begun.get(key)?.ms ?? now()) + waitMs - now()), read);
      } finally {
        waiting -= 1;
      }
    },
  };
}

/**
 * Places for whole answers that have to wait for a venue: `most` together, `mostOfKind` of one kind. What this process
 * already holds is answered at once and needs none, however many wait. The rest of the places that `private-admission.ts`
 * gives this work stay free for it. Who finds no place gets `held`: the part that is here, or null when there is none.
 */
export function waitPlaces<Kind extends string>(most: number, mostOfKind: number, label: string) {
  const waiting = new Map<Kind, number>();
  let all = 0;
  return async <Value>(kind: Kind, work: () => Promise<Value>, held?: () => Promise<Value | null>): Promise<Value> => {
    const answer = work();
    const isHere = await Promise.race([answer.then(() => true, () => true), new Promise<false>((resolve) => { setImmediate(resolve, false); })]);
    if (isHere) return answer;
    const ofKind = waiting.get(kind) ?? 0;
    if (all >= most || ofKind >= mostOfKind) {
      observeMetric("social.wait_places", { label, kind, outcome: "full" }, { sampleRate: 0.1 });
      // What it began goes on, and its answer is there for the next one who asks.
      const part = await held?.();
      if (part) return part;
      throw new SocialRouteError("service_unavailable");
    }
    all += 1;
    waiting.set(kind, ofKind + 1);
    try {
      return await answer;
    } finally {
      all -= 1;
      waiting.set(kind, waiting.get(kind)! - 1);
    }
  };
}
/** Charts, lists and live prices of all markets, for each process. With those who wait for a book or one market they leave places free. */
export const createPerpsPlaces = () => waitPlaces<"history" | "list" | "live">(10, 7, "app_perps");
export type PerpsPlaces = ReturnType<typeof createPerpsPlaces>;

/** People who wait for the prices or the order books of one venue. */
export const VENUE_WAITERS = 3;

/** Lets `most` pieces of work run at a time. The next one fails at once instead of adding to what a slow venue holds. */
export function atMost(most: number, { venue, kind }: Readonly<{ venue: string; kind: string }>) {
  let running = 0;
  return async <Value>(work: () => Promise<Value>): Promise<Value> => {
    if (running >= most) {
      observeMetric("app_perps.venue_budget", { venue, kind, outcome: "full" }, { sampleRate: 0.1 });
      throw new VenueBusyError(`Too many reads of ${venue} are running.`);
    }
    running += 1;
    try {
      return await work();
    } finally {
      running -= 1;
    }
  };
}
export type VenueGate = ReturnType<typeof atMost>;
/** Histories are slow and many. They have their own places, so prices and order books keep theirs. */
export type VenueGates = Readonly<{ now: VenueGate; history: VenueGate }>;
export const OPEN_GATES: VenueGates = { now: (work) => work(), history: (work) => work() };

/** While a failed read rests, the shared tier is looked at this often: another server may have read it well. */
const LOOK_MS = 500;
type Rest = { untilMs: number; nextLookMs: number };

/**
 * After a read failed, nobody who asks for the same within `restMs` reaches the venue. Put it around the shared tier, so
 * that a venue that is away costs that nothing either. `look` may find what another server read meanwhile.
 */
export function restAfterFailure(restMs: number, now: () => number = Date.now) {
  const rests = new Map<string, Rest>();
  function remember(key: string): void {
    const nowMs = now();
    for (const [other, { untilMs }] of rests) if (untilMs <= nowMs) rests.delete(other);
    rests.set(key, { untilMs: nowMs + restMs, nextLookMs: nowMs + LOOK_MS });
  }
  async function resting<Value>(key: string, rest: Rest, look: (() => Promise<Value>) | undefined): Promise<Value> {
    if (!look || now() < rest.nextLookMs) throw new VenueRestingError("The last read of this failed a moment ago.");
    rest.nextLookMs = now() + LOOK_MS;
    const found = await look();
    if (rests.get(key) === rest) rests.delete(key);
    return found;
  }
  return <Value, Ask extends readonly unknown[]>(key: string, load: (...ask: Ask) => Promise<Value>, look?: (...ask: Ask) => Promise<Value>) => async (...ask: Ask): Promise<Value> => {
    const rest = rests.get(key);
    if (rest && now() < rest.untilMs) return resting(key, rest, look && (() => look(...ask)));
    try {
      return await load(...ask);
    } catch (error) {
      remember(key);
      throw error;
    }
  };
}

type SharedRead<Value> = Readonly<{ rest: ReturnType<typeof restAfterFailure>; shared: SharedPublicRead | undefined; key: string; ttlMs: number; now: () => number; load: ReadLoad<Value> }>;
/** One read of a venue for all servers. After a failed one this server only looks at what the others have. */
export function sharedVenueRead<Value>({ rest, shared, key, ttlMs, now, load }: SharedRead<Value>): ReadLoad<Value> {
  const { peek } = shared ?? {};
  const look = peek && (async (readAt: (ms: number) => void): Promise<Value> => {
    const found = await peekSharedLoad<Value>(peek, key);
    if (!found) throw new VenueRestingError("No other server has it.");
    readAt(found.readAtMs);
    return found.value;
  });
  return rest(key, sharedLoad(shared, key, load, now, ttlMs), look);
}

/** Every item through `work`, at most `atOnce` of them at a time, in the order they came. */
export async function inTurns<Item, Result>(items: readonly Item[], atOnce: number, work: (item: Item) => Promise<Result>): Promise<Result[]> {
  const results = new Array<Result>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, async () => {
    while (next < items.length) {
      const place = next;
      next += 1;
      results[place] = await work(items[place]!);
    }
  }));
  return results;
}
