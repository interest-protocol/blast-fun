import type { QueryClient, QueryObserverResult } from "@tanstack/react-query";
import { useMemo } from "react";

import { HOME_PAGE_DEFAULT, HOME_PAGE_MAX, type HomeCoinsPage } from "@blast/core/modules/social/contracts/home.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { discoverQuery } from "../coin-home/home-client.ts";
import { useHomeLive } from "../coin-home/use-home-live.ts";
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

export function useTrendingPage(window: TrendingWindow, sort: string, limit: number, live: boolean) {
  const client = useAppQueryClient();
  const policy = useTrendingRead(trendingPageOptions(window, sort, limit, live));
  const { read } = policy;
  const query = useMemo(() => trendingQuery(window, sort, limit), [window, sort, limit]);
  useHomeLive(query, live && read.data !== undefined);
  const page = shownTrendingPage(client, window, sort, limit, read, policy);
  const { data } = page;
  const rows = useMemo(() => data ? discoverRows(data.coins) : [], [data]);
  return { ...page, more: live && page.more, rows, refetch: policy.retry };
}
