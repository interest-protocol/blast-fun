import { useQuery, type QueryClient, type QueryObserverResult } from "@tanstack/react-query";
import { useMemo } from "react";

import { HOME_PAGE_DEFAULT, HOME_PAGE_MAX, type HomeCoinsPage } from "@blast/core/modules/social/contracts/home.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { discoverQuery } from "../coin-home/home-client.ts";
import { useHomeLive } from "../coin-home/use-home-live.ts";
import { discoverRows } from "./app-home-following.ts";
import type { TrendingWindow } from "./app-home-model.ts";
import { trendingQuery } from "./phone-home-model.ts";

export function trendingPageOptions(window: TrendingWindow, sort: string, limit: number) {
  // Unlike Discover, Trending must not show rows from the other order or timeframe.
  return { ...discoverQuery(trendingQuery(window, sort, limit), true), placeholderData: undefined };
}

export function shownTrendingPage(
  client: QueryClient, window: TrendingWindow, sort: string, limit: number,
  read: QueryObserverResult<HomeCoinsPage>,
) {
  // The larger read has a new query key. Keep the largest shorter read for this same
  // order, even after the longer read errors (TanStack drops placeholder data then).
  let data = read.data;
  for (let shorter = limit - 1; data === undefined && shorter >= HOME_PAGE_DEFAULT; shorter--) {
    data = client.getQueryData(trendingPageOptions(window, sort, shorter).queryKey);
  }
  const retrying = read.isFetching && read.errorUpdatedAt > 0 && read.errorUpdatedAt >= read.dataUpdatedAt;
  const needsRetry = read.isError || retrying;
  return {
    data,
    loading: data === undefined && !needsRetry,
    failed: data === undefined && needsRetry,
    more: data !== undefined && limit < HOME_PAGE_MAX && data.total > limit,
    pending: read.isFetching,
    retry: needsRetry ? () => void read.refetch() : undefined,
  };
}

export function useTrendingPage(window: TrendingWindow, sort: string, limit: number) {
  const client = useAppQueryClient();
  const read = useQuery(trendingPageOptions(window, sort, limit), client);
  const query = useMemo(() => trendingQuery(window, sort, limit), [window, sort, limit]);
  useHomeLive(query, read.data !== undefined);
  const page = shownTrendingPage(client, window, sort, limit, read);
  const { data } = page;
  const rows = useMemo(() => data ? discoverRows(data.coins) : [], [data]);
  return { ...page, rows };
}
