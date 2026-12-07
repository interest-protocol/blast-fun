import type { QueryClient, QueryObserverResult } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useMemo } from "react";

import { HOME_PAGE_DEFAULT, HOME_PAGE_MAX, type HomeCoinsPage } from "@blast/core/modules/social/contracts/home.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { discoverQuery } from "../coin-home/home-client.ts";
import { homeCoinKey } from "../coin-home/home-model.ts";
import { useHomeLive } from "../coin-home/use-home-live.ts";
import { useHomeRank, type CompactCoin } from "../coin-home/use-home-rank.ts";
import { discoverRows } from "./app-home-following.ts";
import type { TrendingWindow } from "./app-home-model.ts";
import { trendingReadOptions } from "./home-seeds.ts";
import { trendingQuery } from "./phone-home-model.ts";
import { useTrendingRead } from "./use-trending-read.ts";

export function trendingPageOptions(window: TrendingWindow, sort: string, limit: number, visible = true) {
  // Unlike Discover, Trending must not show rows from the other order or timeframe.
  return { ...trendingReadOptions(trendingQuery(window, sort, limit), visible), placeholderData: undefined };
}

type TrendingRetry = Pick<ReturnType<typeof useTrendingRead>, "failed" | "waiting" | "recovering" | "retry">;

export type RankedTrendingCoin = CompactCoin & Readonly<{ window: TrendingWindow }>;
export type TrendingCoin = ReturnType<typeof discoverRows>[number] | RankedTrendingCoin;

export function shownTrendingPage(
  client: QueryClient, window: TrendingWindow, sort: string, limit: number,
  read: QueryObserverResult<HomeCoinsPage>, policy: TrendingRetry,
) {
  // The larger read has a new query key. Keep the largest shorter read for this same
  // order, even after the longer read errors (TanStack drops placeholder data then).
  let data = read.data;
  for (let shorter = limit - 1; data === undefined && shorter >= HOME_PAGE_DEFAULT; shorter--) {
    data = client.getQueryData(discoverQuery(trendingQuery(window, sort, shorter), true).queryKey);
  }
  const pending = read.fetchStatus !== "idle";
  const retrying = pending && read.errorUpdatedAt > 0 && read.errorUpdatedAt >= read.dataUpdatedAt;
  const { waiting } = policy;
  const needsRetry = read.isError || retrying || waiting || policy.failed || policy.recovering;
  return {
    data,
    loading: data === undefined && !needsRetry,
    failed: data === undefined && needsRetry,
    more: data !== undefined && limit < HOME_PAGE_MAX && data.total > limit,
    pending,
    waiting,
    retry: needsRetry ? policy.retry : undefined,
  };
}

export function rowsInRankOrder<T extends Parameters<typeof homeCoinKey>[0]>(rows: readonly T[], keys: readonly string[], total: number, limit = rows.length): readonly T[] {
  const rank = new Map(keys.map((key, index) => [key, index]));
  const candidates = total === keys.length ? rows.filter((row) => rank.has(homeCoinKey(row))) : rows;
  return candidates.toSorted((a, b) => (rank.get(homeCoinKey(a)) ?? keys.length) - (rank.get(homeCoinKey(b)) ?? keys.length))
    .slice(0, Math.min(total, limit));
}

export function useTrendingPage(window: TrendingWindow, sort: string, limit: number, live: boolean, trading: boolean) {
  const client = useAppQueryClient();
  const policy = useTrendingRead(trendingPageOptions(window, sort, limit, live));
  const { read } = policy;
  const query = useMemo(() => trendingQuery(window, sort, limit), [window, sort, limit]);
  useHomeLive(query, live && read.data !== undefined);
  const page = shownTrendingPage(client, window, sort, limit, read, policy);
  const { data } = page;
  // The socket ranks ten coins. Desktop starts at twelve and the HTTP read can grow beneath those ten.
  const rankQuery = useMemo(() => trendingQuery(window, sort, HOME_PAGE_DEFAULT), [window, sort]);
  const { projection, motionVersion } = useHomeRank(rankQuery, live && trading, data);
  const ranked = useMemo(() => projection?.coins.map(homeCoinKey) ?? [], [projection]);
  const rankMetrics = useMemo(() => {
    if (!projection) return new Map();
    const { coins, clockMs, dexClockMs, marketCheckpoint } = projection;
    return new Map(coins.flatMap((coin) => coin.metrics
      ? [[homeCoinKey(coin), { window, clockMs, dexClockMs, marketCheckpoint, metrics: coin.metrics }] as const] : []));
  }, [projection, window]);
  // The socket knows rank and identity. The guarded HTTP read owns the extra data needed for a new row and its buy action.
  const missing = JSON.stringify(projection?.coins.flatMap((coin) => "rankOnly" in coin ? [homeCoinKey(coin)] : []).toSorted() ?? []);
  const refresh = useEffectEvent(policy.retry);
  useEffect(() => {
    if (missing === "[]") return;
    const timer = globalThis.window.setTimeout(() => { void refresh(); }, 1_000);
    return () => globalThis.window.clearTimeout(timer);
  }, [missing]);
  const rows = useMemo(() => {
    if (!data) return [];
    if (!projection) return discoverRows(data.coins);
    const pending = new Set(projection.coins.flatMap((coin) => "rankOnly" in coin ? [homeCoinKey(coin)] : []));
    return discoverRows(rowsInRankOrder(data.coins.filter((coin) => !pending.has(homeCoinKey(coin))), ranked, projection.total));
  }, [data, projection, ranked]);
  const liveRank = sort === "trending" ? projection : null;
  const compact = useMemo(() => liveRank?.coins.flatMap((coin): RankedTrendingCoin[] => {
      if ("activity" in coin) return [];
      return [{ ...coin, window }];
    }) ?? [], [liveRank, window]);
  // A recovering HTTP snapshot can still predate the rank. Keep its missing rows until their details arrive.
  const entries = useMemo(() => liveRank && compact.length > 0
    ? rowsInRankOrder<TrendingCoin>([...rows, ...compact], ranked, liveRank.total, limit) : rows,
  [compact, limit, liveRank, ranked, rows]);
  const more = projection && data ? limit < HOME_PAGE_MAX && projection.total > limit : page.more;
  return { ...page, loading: page.loading && liveRank === null, more: live && more,
    rows, entries, compact, liveRank, rankMetrics, motionVersion, refetch: policy.retry };
}
