import { errorLabel, observeMetric } from "@blast/core/lib/metrics.ts";
import type { AppPerpMarket, AppPerpVenue } from "@blast/core/modules/social/contracts/app-perps.ts";

import type { PerpsMarkets } from "../app-orders/perps/markets.ts";
import type { ListedRow } from "../app-trending/listed.ts";
import { LAST_ROWS_MS } from "../app-trending/lists.ts";
import type { XFact, XFollowerCache } from "../home/x-followers.ts";

/**
 * What Home and Trending show from elsewhere, read on a clock and not when somebody opens a page. Every process asks the
 * caches that the pages read, so an answer never gets older than without this, and a page finds it there. How often a
 * source is really asked is up to its own cache: it goes with the number of processes and not with the number of people.
 */
export const OUTSIDE_DATA_MS = 5_000;
export const OUTSIDE_X_MS = 5 * 60_000;
/** A list of perps serves a page this long (`markets.ts`). */
const PERPS_MOST_MS = 11_000;

type Read<Value> = Readonly<{ value: Value; readAtMs: number }>;
/** One answer that never changes, and its name. `readAtMs`: when its oldest part was read. `madeAtMs`: when it was put together, so also when a price in it was judged `stale` or not. */
export type OutsideCopy<Value> = Readonly<
  | { state: "ready"; id: string; readAtMs: number; madeAtMs: number; value: Value }
  /** `unread`: not asked yet. `failed`: the last answer is too old, and no newer one came. `off`: its switch is off. */
  | { state: "unread" | "failed" | "off"; id: null; readAtMs: null; madeAtMs: null; value: null }
>;
export type OutsidePerps = Readonly<{ markets: readonly AppPerpMarket[]; missing: readonly AppPerpVenue[] }>;
export type OutsideData = Readonly<{
  large: OutsideCopy<readonly ListedRow[]>;
  perps: OutsideCopy<OutsidePerps>;
  /** Of every X id that was asked for. */
  x: ReadonlyMap<string, XFact>;
}>;

export type OutsideDataDependencies = Readonly<{
  largeCoins: () => Promise<Read<readonly ListedRow[]>>;
  /** Null while perps are off. */
  perps: () => Pick<PerpsMarkets, "list" | "lines"> | null;
  xIds: () => Promise<readonly string[]>;
  followers: Pick<XFollowerCache, "takeShared" | "facts">;
  now?: () => number;
}>;

const none = (state: "unread" | "failed" | "off") => ({ state, id: null, readAtMs: null, madeAtMs: null, value: null }) as const;
const failure = (source: string, error: unknown) => observeMetric("social.outside_data", { source, outcome: "failed", cause: errorLabel(error) });

function source<Value>(name: string, mostMs: number, now: () => number) {
  let last: Extract<OutsideCopy<Value>, { state: "ready" }> | null = null;
  let hasFailed = false;
  let made = 0;
  return {
    async refresh(read: () => Promise<Read<Value>>): Promise<void> {
      try {
        const { value, readAtMs } = await read();
        made += 1;
        last = { state: "ready", id: `${name}:${readAtMs}:${made}`, readAtMs, madeAtMs: now(), value };
        hasFailed = false;
      } catch (error) {
        hasFailed = true;
        failure(name, error);
      }
    },
    copy(): OutsideCopy<Value> {
      if (last && now() - last.readAtMs <= mostMs) return last;
      return none(last || hasFailed ? "failed" : "unread");
    },
  };
}

export function createOutsideData({ largeCoins, perps, xIds, followers, now = Date.now }: OutsideDataDependencies) {
  const large = source<readonly ListedRow[]>("large_coins", LAST_ROWS_MS, now);
  const markets = source<OutsidePerps>("perps", PERPS_MOST_MS, now);

  async function readPerps(open: NonNullable<ReturnType<typeof perps>>): Promise<void> {
    await Promise.all([
      markets.refresh(async () => {
        const { readAtMs, ...value } = await open.list();
        if (readAtMs === null || value.markets.length === 0) throw new Error("No perps venue answered.");
        return { value, readAtMs };
      }),
      // The small lines of Trending's rows. Their own cache counts a failed read.
      open.lines().catch(() => undefined),
    ]);
  }

  return Object.freeze({
    /** Every `OUTSIDE_DATA_MS`. It never fails: a source that doesn't answer is counted, and the others go on. */
    async keepReady(): Promise<void> {
      const open = perps();
      await Promise.all([large.refresh(largeCoins), open && readPerps(open)]);
    },
    /** Every `OUTSIDE_X_MS`: what the fleet already has of these accounts. A new one is a paid lookup, so that waits until somebody looks. */
    async keepFollowersReady(): Promise<void> {
      try {
        const ids = await xIds();
        // `unread` and `stale` are what reading them all before anybody looks would cost.
        observeMetric("social.outside_data", { source: "x", outcome: "read", accounts: ids.length, ...await followers.takeShared(ids) });
      } catch (error) {
        failure("x", error);
      }
    },
    /**
     * What is here now, all at one moment, without starting a read. Two ways to build a page that are compared get the
     * same copy, so a refresh between them makes no difference.
     */
    copy: (ids: readonly string[]): OutsideData => Object.freeze({
      large: large.copy(), perps: perps() ? markets.copy() : none("off"), x: followers.facts(ids),
    }),
  });
}
