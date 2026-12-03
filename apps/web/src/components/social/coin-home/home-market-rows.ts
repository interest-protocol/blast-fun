"use client";

import { useCallback, useSyncExternalStore } from "react";
import type { Query, QueryClient } from "@tanstack/react-query";

import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { HOME_ROLLING_CHANGE_PARAM, type HomeCoin } from "@blast/core/web/contracts/home.ts";
import type { HomeRankSnapshot } from "@blast/core/web/contracts/home-rank.ts";

import { homeCoinKey } from "./home-model";

type RankRow = HomeRankSnapshot["rows"][number];

/** A coin as Home's newest read shows it, that read's checkpoint, and its live rank row while the list ranks live. */
export type HomeMarketRow = Readonly<{ coin: HomeCoin; checkpoint: number; metrics?: RankRow }>;
export type HomeMarketRows = ReadonlyMap<string, HomeMarketRow>;

type MarketRead = Readonly<{ coins?: readonly HomeCoin[]; as_of?: Readonly<{ checkpoint: number; timestamp_ms: number }> | null }>;
type Stamp = Readonly<{ checkpoint: number; at: number }>;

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

const isNewer = (next: Stamp, held: Stamp | undefined) =>
  !held || next.checkpoint > held.checkpoint || (next.checkpoint === held.checkpoint && next.at > held.at);

/**
 * Each coin from the newest read that holds it: highest checkpoint, then latest read time; the first read wins a tie.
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
      if (isNewer(stamp, best.get(key))) best.set(key, { ...stamp, coin });
    }
  }
  const metrics = new Map(rank?.rows.map(row => [row.key, row]));
  return new Map([...best].map(([key, { coin, checkpoint }]) => {
    const row = metrics.get(key);
    return [key, row ? { coin, checkpoint, metrics: row } : { coin, checkpoint }];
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

/**
 * A 24h row drawn from the newest read of its coin when that read is at least as new as the row's own read.
 * The row keeps its own extra fields (its rank metrics) and takes the read's checkpoint.
 */
export function newestHomeCoin<T extends HomeCoin & Readonly<{ readCheckpoint?: number }>>(rows: HomeMarketRows, coin: T, checkpoint: number): T {
  if (coin.activity.window !== "24h") return coin;
  const newest = rows.get(homeCoinKey(coin));
  if (!newest || newest.coin === coin || newest.checkpoint < checkpoint) return coin;
  // A held-back market value belongs to the row's own read; the newest read says for itself whether it holds one.
  const row: Record<string, unknown> = { ...coin, ...newest.coin, readCheckpoint: newest.checkpoint };
  if (!("retainedMarketAsOf" in newest.coin)) delete row.retainedMarketAsOf;
  return row as T;
}
