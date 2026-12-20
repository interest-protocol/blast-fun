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
import { isTrendingCoin } from "./ticker-coin.ts";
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

type PromotionRow = Parameters<typeof homeCoinKey>[0] & Readonly<{ promoted_until_ms?: number }>;

/** The source that chose the order owns its paid disclosures, too. Never carry
 * an old HTTP promotion over a rank snapshot that no longer includes it. */
export function promotionExpiries(sort: string, page: readonly PromotionRow[], rank: readonly Readonly<{
  metrics?: Readonly<{ key: string; promoted_until_ms?: number }>;
}>[] | undefined) {
  const until = new Map<string, number>();
  if (sort !== "trending") return until;
  // The first seat is organic, even on a malformed or mixed-version response.
  if (rank) {
    for (const { metrics } of rank.slice(1)) {
      if (metrics?.promoted_until_ms) until.set(metrics.key, metrics.promoted_until_ms);
    }
  } else {
    for (const coin of page.slice(1)) {
      if (coin.promoted_until_ms) until.set(homeCoinKey(coin), coin.promoted_until_ms);
    }
  }
  return until;
}

// Removing the server's organic leader must never turn a paid seat into #1.
function organicFirst<T extends Parameters<typeof homeCoinKey>[0]>(rows: readonly T[], promoted: ReadonlyMap<string, number>, nowMs: number): readonly T[] {
  if (!promoted.size) return rows;
  const first = rows.findIndex(row => (promoted.get(homeCoinKey(row)) ?? 0) <= nowMs);
  if (first < 0) return [];
  if (first === 0) return rows;
  return [rows[first]!, ...rows.slice(0, first), ...rows.slice(first + 1)];
}

function newerTrendingRank(sort: string, data: HomeCoinsPage | undefined, retainedProjection: ReturnType<typeof useHomeRank>["retainedProjection"]) {
  return sort === "trending" && retainedProjection
    && (data === undefined || data.clock_ms < retainedProjection.clockMs) ? retainedProjection : null;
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
  const { projection, retainedProjection, motionVersion } = useHomeRank(rankQuery, live && trading, data);
  const retainedRank = newerTrendingRank(sort, data, retainedProjection);
  const rank = projection ?? retainedRank;
  const ranked = useMemo(() => rank?.coins.map(homeCoinKey) ?? [], [rank]);
  const rankMetrics = useMemo(() => {
    if (!rank) return new Map();
    const { coins, clockMs, dexClockMs, marketCheckpoint } = rank;
    return new Map(coins.flatMap((coin) => coin.metrics
      ? [[homeCoinKey(coin), { window, clockMs, dexClockMs, marketCheckpoint, metrics: coin.metrics }] as const] : []));
  }, [rank, window]);
  // The socket knows rank and identity. The guarded HTTP read owns the extra data needed for a new row and its buy action.
  const missing = JSON.stringify(projection?.coins.flatMap((coin) => "rankOnly" in coin && isTrendingCoin(coin) ? [homeCoinKey(coin)] : []).toSorted() ?? []);
  const refresh = useEffectEvent(policy.retry);
  useEffect(() => {
    if (missing === "[]") return;
    const timer = globalThis.window.setTimeout(() => { void refresh(); }, 1_000);
    return () => globalThis.window.clearTimeout(timer);
  }, [missing]);
  const fullRows = useMemo(() => {
    if (!data) return [];
    const coins = data.coins.filter(isTrendingCoin);
    if (!rank) return discoverRows(coins);
    const pending = new Set(rank.coins.flatMap((coin) => "rankOnly" in coin ? [homeCoinKey(coin)] : []));
    return discoverRows(rowsInRankOrder(coins.filter((coin) => !pending.has(homeCoinKey(coin))), ranked, rank.total));
  }, [data, rank, ranked]);
  const shownRank = sort === "trending" ? rank : null;
  // Only the opted-in HTTP page can attest to paid seats in its filtered order.
  const paidRank = query.hideZeroTrades ? undefined : shownRank?.coins;
  const promoted = useMemo(() => promotionExpiries(sort, data?.coins ?? [], paidRank), [data, paidRank, sort]);
  const promotionClock = Math.max(shownRank?.clockMs ?? 0, data?.clock_ms ?? 0);
  const compact = useMemo(() => shownRank?.coins.flatMap((coin): RankedTrendingCoin[] => {
      if ("activity" in coin || !isTrendingCoin(coin)) return [];
      return [{ ...coin, window }];
    }) ?? [], [shownRank, window]);
  const rows = useMemo(() => compact.length ? fullRows : organicFirst(fullRows, promoted, promotionClock),
    [compact, fullRows, promoted, promotionClock]);
  // A recovering HTTP snapshot can still predate the rank. Keep its missing rows until their details arrive.
  const entries = useMemo(() => shownRank && compact.length > 0
    ? organicFirst(rowsInRankOrder<TrendingCoin>([...rows, ...compact], ranked, shownRank.total, limit), promoted, promotionClock) : rows,
  [compact, limit, shownRank, ranked, rows, promoted, promotionClock]);
  // Filtering and interaction holds only change where we draw an entry.
  // Its rank and disclosure must still refer to the same unfiltered order.
  const sourceRanks = useMemo(() => sort === "trending"
    ? new Map(entries.map((coin, i) => [homeCoinKey(coin), i + 1] as const)) : undefined, [entries, sort]);
  // Pagination advances through the server's unfiltered list, even on a short visible page.
  const more = rank && data ? limit < HOME_PAGE_MAX && rank.total > limit : page.more;
  return { ...page, loading: page.loading && shownRank === null, more: live && more,
    rows, entries, compact, shownRank, promoted, sourceRanks, promotionClock, rankStale: retainedRank !== null, rankMetrics, motionVersion, refetch: policy.retry };
}
