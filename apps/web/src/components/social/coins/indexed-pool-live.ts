import type { QueryClient } from "@tanstack/react-query";
import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import { followLiveTrades, sameTrade, type VenuePoolKey } from "#web/components/launchpad/activity/activity-live.ts";
import type { MarketStreamHub, MarketStreamState } from "#web/components/launchpad/market-stream-hub.ts";

export const POOL_TRADES_LOOKBACK = 20;

// A live fill can precede the recovery read. If older siblings arrive later,
// the previous cut is unsafe even when its newest trade still overlaps.
export function poolWindowChange(known: readonly string[], recent: readonly string[]) {
  const prior = known[0];
  const newest = recent[0];
  if (!newest) return "keep";
  if (!prior) return "restart";
  if (compareEventCursors(newest, prior) < 0) return "keep";
  const overlap = recent.indexOf(prior);
  const seen = new Set(known);
  if (overlap < 0 || recent.slice(overlap + 1).some(cursor => !seen.has(cursor))) return "restart";
  return overlap ? "advance" : "keep";
}

/** One pool's newest swaps and the checkpoint the read answered at (null when it did not say). */
export type PoolTradesRead = Readonly<{ next?: string | null; stale: boolean; rows: readonly ActivityRow[]; checkpoint: number | null }>;

/** Alternates are filtered after the venue limit. An older row from a quieter
 * venue may have unseen swaps ahead of it in another pool. */
export function commonPoolCursor(reads: readonly (Pick<PoolTradesRead, "next"> | undefined)[]) {
  return reads.flatMap(read => read?.next ? [read.next] : []).sort((a, b) => compareEventCursors(b, a))[0];
}

export function throughPoolCursor<T extends { position: string }>(rows: readonly T[], cursor: string | undefined) {
  return cursor ? rows.filter(row => compareEventCursors(row.position, cursor) >= 0) : rows;
}

/** Each live pool covers trades from its own fence onward. While a read is
 * behind, use only the part of the list every pool has answered. */
export function confirmedPoolSample<T extends { checkpoint: number }>(rows: readonly T[], through: number, caughtUp: boolean) {
  return caughtUp ? rows : rows.filter(row => row.checkpoint <= through);
}

export const poolTradesKey = (poolKey: string) => ["indexed-pool-trades", poolKey] as const;

/** `read`, unless the pool already shows a newer one: a slow poll never replaces a read pinned to a later fence. */
export function newestRead(client: QueryClient, poolKey: string, read: PoolTradesRead): PoolTradesRead {
  const shown = client.getQueryData<PoolTradesRead>(poolTradesKey(poolKey));
  return shown && (shown.checkpoint ?? -1) > (read.checkpoint ?? -1) ? shown : read;
}

/** `rows` with `fresh` in place, newest first, once each, cut to the lookback. */
export function withLiveRows(rows: readonly ActivityRow[], fresh: readonly ActivityRow[]): ActivityRow[] {
  const known = new Set(rows.map((row) => row.position));
  return [...fresh.filter((row) => !known.has(row.position)), ...rows]
    .sort((a, b) => compareEventCursors(b.position, a.position))
    .slice(0, POOL_TRADES_LOOKBACK);
}

/** Keep a pool's fees and classifications when the coin-wide tape takes over the same physical swap. */
export function withConfirmedPoolFees(rows: readonly ActivityRow[], poolRows: readonly ActivityRow[]): readonly ActivityRow[] {
  const confirmed = new Map(poolRows.filter((row) => row.fees || row.labels?.length).map((row) => [row.position, row]));
  if (!confirmed.size) return rows;
  return rows.map((row) => {
    const match = confirmed.get(row.position);
    if (!match || !sameTrade(row, match)) return row;
    return {
      ...row,
      ...(!row.fees && match.fees ? { fees: match.fees } : {}),
      ...(match.labels?.length ? { labels: [...new Set([...(row.labels ?? []), ...match.labels])] } : {}),
    };
  });
}

export type PoolTradesFollow = Readonly<{
  hub: Pick<MarketStreamHub, "subscribe">;
  client: QueryClient;
  poolKeys: readonly VenuePoolKey[];
  /** One pool's read; `at`: the checkpoint it must reach (its fence). */
  read: (poolKey: VenuePoolKey, signal: AbortSignal, at: number | null) => Promise<PoolTradesRead>;
  /** A streamed trade's row. */
  onRow: (row: ActivityRow, poolKey: VenuePoolKey) => void;
  onState: (poolKey: VenuePoolKey, state: MarketStreamState) => void;
  onFence: (poolKey: VenuePoolKey, checkpoint: number) => void;
  schedule: (run: () => void, ms: number) => () => void;
  now: () => number;
  random: () => number;
}>;

/**
 * Each pool on its own stream subscription: a streamed trade is a row at once, and each fence asks
 * for a read of that pool pinned to its checkpoint (asked again while a cached answer is behind), stored
 * in the pool's query unless a newer read is already there. Returns the stop.
 */
export function followPoolTrades(options: PoolTradesFollow): () => void {
  const { client } = options;
  const reads = new AbortController();
  const stops = options.poolKeys.map((poolKey) => followLiveTrades({
    hub: options.hub,
    // Venue pools only: a venue swap's row needs no launch.
    launchId: "",
    pools: [poolKey],
    expected: null,
    feed: {
      addLive: (row) => {
        options.onRow(row, poolKey);
        return false;
      },
      readThrough: () => client.getQueryData<PoolTradesRead>(poolTradesKey(poolKey))?.checkpoint ?? null,
      refresh: async (_manual, at) => {
        try {
          const read = await options.read(poolKey, reads.signal, at ?? null);
          client.setQueryData(poolTradesKey(poolKey), newestRead(client, poolKey, read));
          return true;
        } catch {
          return false;
        }
      },
    },
    onState: (state) => options.onState(poolKey, state),
    onFence: (checkpoint) => options.onFence(poolKey, checkpoint),
    schedule: options.schedule,
    now: options.now,
    random: options.random,
  }));
  return () => {
    for (const stop of stops) stop();
    reads.abort();
  };
}

/** A live pool's query needs no timer; any other pool keeps its poll. */
export function poolRefetchInterval<Q extends { state: { status: string } }>(live: ReadonlySet<string>, poolKey: string, poll: (query: Q) => number | false) {
  return (query: Q) => live.has(poolKey) && query.state.status !== "error" ? false : poll(query);
}
