"use client";

import { useCallback, useSyncExternalStore } from "react";
import type { Query, QueryClient } from "@tanstack/react-query";

import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { HOME_ROLLING_CHANGE_PARAM, type HomeCoin } from "@blast/core/web/contracts/home.ts";
import type { HomeRankSnapshot } from "@blast/core/web/contracts/home-rank.ts";

import { homeCoinKey } from "./home-model";
import type { HomeListCoin } from "./use-home-rank";
import type { RankedCoin } from "./use-live-coins";

type RankRow = HomeRankSnapshot["rows"][number];

/** A coin as Home's newest read shows it, that read's checkpoint, and its live rank row while the list ranks live. */
export type HomeMarketRow = Readonly<{ coin: HomeCoin; checkpoint: number; at: number; metrics?: RankRow }>;
export type HomeMarketRows = ReadonlyMap<string, HomeMarketRow>;

type MarketRead = Readonly<{ coins?: readonly HomeCoin[]; as_of?: Readonly<{ checkpoint: number; timestamp_ms: number }> | null }>;
/** `heldAt` is set when the value was held over from an earlier read: the time of that read, or null when unknown. */
type Stamp = Readonly<{ checkpoint: number; at: number; heldAt?: number | null }>;

const EMPTY: HomeMarketRows = new Map();

/**
 * The public 24h reads that carry the live market fields: Discover's pages and the by-id reads (featured, watchlist),
 * each asked with the rolling market details. Both build the coin with the same server flags.
 */
function isMarketRead(query: Query): boolean {
  const key = query.queryKey;
  if (key[3] === "discover") return typeof key[4] === "string" && key[4].includes(`${HOME_ROLLING_CHANGE_PARAM}=1`);
  return key[3] === "coins" && key[4] === "24h" && key.at(-1) === "rolling_market_details";
}

function heldAt(coin: object): number | null | undefined {
  return "retainedMarketAsOf" in coin ? (coin.retainedMarketAsOf as number | null | undefined) ?? null : undefined;
}

/**
 * A read's own market value beats a value held over from an earlier read (`retainMarketValues`, `keepHeldCoin`) when
 * that read is at least as new as the held value; otherwise the highest checkpoint, then the latest read time.
 */
function isNewer(next: Stamp, than: Stamp | undefined): boolean {
  if (!than) return true;
  if ((next.heldAt === undefined) !== (than.heldAt === undefined)) {
    const [held, own] = next.heldAt === undefined ? [than, next] : [next, than];
    if (own.at >= (held.heldAt ?? -Infinity)) return own === next;
  }
  return next.checkpoint > than.checkpoint || (next.checkpoint === than.checkpoint && next.at > than.at);
}

/**
 * Each coin from the newest read that holds it: a read's own value over a held one, then the highest checkpoint, then
 * the latest read time; the first read wins a tie.
 * The featured cards and the list rows both take a coin from here, so they reprice one snapshot with one price stream
 * and show the same 24h move, volume and Buy, whichever read is fresher and whether or not the list holds the coin.
 */
export function newestHomeRows(reads: readonly unknown[], rank: HomeRankSnapshot | undefined): HomeMarketRows {
  const best = new Map<string, Stamp & { coin: HomeCoin }>();
  for (const data of reads as readonly (MarketRead | undefined)[]) {
    if (!data?.coins) continue;
    const stamp = { checkpoint: data.as_of?.checkpoint ?? 0, at: data.as_of?.timestamp_ms ?? 0 };
    for (const coin of data.coins) {
      if (coin.activity.window !== "24h") continue;
      const key = homeCoinKey(coin);
      const candidate = { ...stamp, heldAt: heldAt(coin) };
      if (isNewer(candidate, best.get(key))) best.set(key, { ...candidate, coin });
    }
  }
  const metrics = new Map(rank?.rows.map(row => [row.key, row]));
  return new Map([...best].map(([key, { coin, checkpoint, at }]) => {
    const row = metrics.get(key);
    return [key, row ? { coin, checkpoint, at, metrics: row } : { coin, checkpoint, at }];
  }));
}

const memo = new WeakMap<QueryClient, Readonly<{ inputs: readonly unknown[]; rows: HomeMarketRows }>>();

/** `newestHomeRows` over the query cache; the same Map until one of its reads changes, as an external store needs. */
export function readHomeMarketRows(client: QueryClient): HomeMarketRows {
  const reads = client.getQueryCache().findAll({ queryKey: queryKeys.home.all, predicate: isMarketRead }).map(query => query.state.data);
  const inputs = [client.getQueryData(queryKeys.home.rank), ...reads];
  const held = memo.get(client);
  if (held?.inputs.length === inputs.length && held.inputs.every((input, index) => input === inputs[index])) return held.rows;
  const rows = reads.length === 0 ? EMPTY : newestHomeRows(reads, inputs[0] as HomeRankSnapshot | undefined);
  memo.set(client, { inputs, rows });
  return rows;
}

/** Home's newest read of each coin. It adds no reader: it only looks at the reads the cards and the list keep. */
export function useHomeMarketRows(): HomeMarketRows {
  const client = useAppQueryClient();
  const subscribe = useCallback((listener: () => void) => client.getQueryCache().subscribe(listener), [client]);
  const read = useCallback(() => readHomeMarketRows(client), [client]);
  return useSyncExternalStore(subscribe, read, () => EMPTY);
}

type ListRow = RankedCoin<HomeListCoin>;

/**
 * A Discover row drawn from the newest read of its coin when that read is strictly newer than the row's own, so the row
 * and a featured card show the same coin. A ranked row the list's page lacks takes the full coin from that read too.
 * The row keeps only its rank metrics, and only while they still name the same coin, lifecycle and venue (as
 * `projectHomeRank` requires). Personal lists keep their own reads: their activity is scoped to the viewer and their
 * sale rows carry live overlays.
 */
export function newestHomeCoin(rows: HomeMarketRows, coin: ListRow): ListRow {
  const compact = "rankOnly" in coin;
  if (!compact && coin.activity.window !== "24h") return coin;
  const newest = rows.get(homeCoinKey(coin));
  // A rank-only row takes no read older than the page it was ranked against.
  if (!newest || (compact && newest.at < (coin.readAsOf ?? 0))) return coin;
  const own = compact ? undefined : { checkpoint: coin.readCheckpoint ?? 0, at: coin.readAsOf ?? 0, heldAt: heldAt(coin) };
  if (!isNewer({ ...newest, heldAt: heldAt(newest.coin) }, own)) return coin;
  const { metrics } = coin;
  if (metrics && (metrics.coin_type !== newest.coin.coin_type || metrics.lifecycle !== newest.coin.lifecycle || metrics.venue !== newest.coin.venue)) return coin;
  // The same object while neither read changes, so a row does not reprice on unrelated cache events.
  const held = drawn.get(coin)?.get(newest.coin);
  if (held) return held;
  const row: ListRow = { ...newest.coin, ...(metrics && { metrics }), readCheckpoint: newest.checkpoint, readAsOf: newest.at };
  drawn.set(coin, (drawn.get(coin) ?? new WeakMap<HomeCoin, ListRow>()).set(newest.coin, row));
  return row;
}

const drawn = new WeakMap<ListRow, WeakMap<HomeCoin, ListRow>>();
