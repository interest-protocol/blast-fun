"use client";

/*
 * Trending's Following filter on both boards: the coins the traders you follow bought in the
 * timeframe, read page by page (up to the cap) with the viewer's credentials, newest buys first.
 */
import { useInfiniteQuery, useIsFetching, useQueries } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_COINS_MAX_IDS, type HomeCoin } from "@blast/core/modules/social/contracts/home.ts";
import { publicErrorMessage } from "#web/lib/errors.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { withoutTestCoins } from "#web/lib/test-launches.ts";

import { followedFiguresQuery, followingCoinPagesQuery } from "../coin-home/home-client";
import { homeCoinKey } from "../coin-home/home-model";
import { useSocialViewer } from "../SignInGate";
import { useSocialAccount } from "../use-social-account";
import { boughtByFollows, followingHasMore, followingNeedsMore, followingRows, followingSettled, followingState, withMarketFigures } from "./app-home-following";
import type { TrendingWindow } from "./app-home-model";

/** The Following read's page size. */
const FOLLOWING_READ_LIMIT = 50;
/** The failed list's title, which its code line sits under. */
export const FOLLOWING_FAILED = "Following did not load";
const NO_ROWS: readonly AppHomeCoin[] = [];

/** Whether the viewer is signed out for good (not while a session restores): the chip then signs in. */
export function useSignedOut(): boolean {
  const viewer = useSocialViewer();
  return !viewer.signedIn && !viewer.sessionPending;
}

/** The viewer's Following pages over `window`, read on to the cap as each one lands. */
function useFollowingPages(window: TrendingWindow) {
  const viewer = useSocialViewer();
  const client = useAppQueryClient();
  const token = viewer.getAccessToken;
  const enabled = viewer.signedIn && token !== undefined && viewer.callsign !== null;
  const read = useInfiniteQuery({
    ...followingCoinPagesQuery(token ?? (async () => null), viewer.callsign ?? "", window, FOLLOWING_READ_LIMIT),
    enabled,
    // Back on the tab, a stale list reads again (as Launches does), so a buy made meanwhile shows up.
    refetchOnWindowFocus: true,
  }, client);
  const data = read.isPlaceholderData ? undefined : read.data;
  const fetchMore = data !== undefined && followingNeedsMore(data.pages, enabled && !read.isFetching && !read.isError);
  const { fetchNextPage } = read;
  useEffect(() => { if (fetchMore) void fetchNextPage(); }, [fetchMore, fetchNextPage]);
  return { viewer, enabled, read, data };
}

/** Every chunk's coins that have landed (a stable function, so TanStack keeps the combined list between renders). */
function marketCoins(reads: readonly Readonly<{ data?: Readonly<{ coins: readonly HomeCoin[] }> }>[]): readonly HomeCoin[] {
  return reads.flatMap((read) => read.data?.coins ?? []);
}

/**
 * The market's figures for the followed coins, read by id in chunks of `HOME_COINS_MAX_IDS`: the same
 * public read for every viewer who follows the same coins, so a row matches the coin's Trending row.
 */
function useMarketFigures(rows: readonly AppHomeCoin[], window: TrendingWindow): readonly HomeCoin[] {
  const client = useAppQueryClient();
  const ids = rows.map(homeCoinKey);
  const chunks = Array.from({ length: Math.ceil(ids.length / HOME_COINS_MAX_IDS) }, (_, index) => ids.slice(index * HOME_COINS_MAX_IDS, (index + 1) * HOME_COINS_MAX_IDS));
  return useQueries({
    queries: chunks.map((chunk) => followedFiguresQuery(chunk, window)),
    combine: marketCoins,
  }, client);
}

/**
 * Whether a list (one viewer, one timeframe) has finished its first read of every page. Its rows wait
 * for that, so none moves under the pointer as pages land; later refetches and retries keep them up.
 */
function useSwept(list: string, done: boolean): boolean {
  const [swept, setSwept] = useState<string | null>(null);
  if (done && swept !== list) setSwept(list);
  return done || swept === list;
}

/**
 * Signed in, but the account read failed: there is no callsign to read for, so the list says so with
 * the account's code, and its Retry reads the account again (it would otherwise wait for good).
 */
function useAccountRetry(signedIn: boolean, pending: boolean, enabled: boolean) {
  const account = useSocialAccount();
  const reading = useIsFetching({ queryKey: queryKeys.me.account() }, useAppQueryClient()) > 0;
  return { missing: signedIn && !pending && !enabled, reading, message: account.message, retry: async () => account.refresh() };
}

/**
 * The coins the traders you follow bought over `window`, every page up to the cap: the list ranks them
 * in the browser, so it shows them once the whole set is in.
 */
export function useFollowingRows(window: TrendingWindow) {
  const { viewer, enabled, read, data } = useFollowingPages(window);
  const account = useAccountRetry(viewer.signedIn, viewer.sessionPending ?? false, enabled);
  const swept = useSwept(`${viewer.callsign}:${window}`, followingSettled(data?.pages, read.isError));
  // A followed account that only sold a coin is no reason to show it under "bought".
  const bought = useMemo(() => followingRows(data ? data.pages.flatMap((one) => withoutTestCoins(one).coins) : []).filter(boughtByFollows), [data]);
  const market = useMarketFigures(swept ? bought : NO_ROWS, window);
  const all = useMemo(() => (swept ? withMarketFigures(bought, market) : NO_ROWS), [swept, bought, market]);
  const readFailed = enabled && read.isError;
  const failed = account.missing || readFailed;
  return {
    all,
    state: followingState({ rows: all.length, failed, swept, unread: followingHasMore(data?.pages ?? []) || read.isFetchingNextPage, follows: data?.pages[0]?.following ?? null }),
    /** The failure's sentence and code, shown under `FOLLOWING_FAILED`. */
    error: readFailed ? publicErrorMessage(read.error, `${FOLLOWING_FAILED}. Try again.`, "following_unavailable") : account.message ?? null,
    /** The viewer whose list this is: a new account starts its retry fresh. */
    callsign: viewer.callsign,
    /** The source has pages not read yet. */
    unread: followingHasMore(data?.pages ?? []),
    pending: read.isFetchingNextPage,
    // With no row in yet, a failed page is the list's failure: its Retry answers, not a second one at the end.
    retryMore: read.isFetchNextPageError && all.length > 0 ? () => read.fetchNextPage() : undefined,
    fetching: account.missing ? account.reading : read.fetchStatus !== "idle",
    refetch: account.missing ? account.retry : () => read.refetch(),
  };
}
