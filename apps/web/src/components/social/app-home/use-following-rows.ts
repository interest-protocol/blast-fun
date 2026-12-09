"use client";

/*
 * Trending's Following filter on both boards: the coins the traders you follow bought in the
 * timeframe, read page by page (up to the cap) with the viewer's credentials, newest buys first.
 */
import { useInfiniteQuery } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";

import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { withoutTestCoins } from "#web/lib/test-launches.ts";

import { followingCoinPagesQuery } from "../coin-home/home-client";
import { useSocialViewer } from "../SignInGate";
import { useSocialAccount } from "../use-social-account";
import { followingHasMore, followingNeedsMore, followingRows } from "./app-home-following";
import type { TrendingWindow } from "./app-home-model";

/** The Following read's page size. */
const FOLLOWING_READ_LIMIT = 50;

/**
 * What the Following list shows: its rows, its loading rows, a failed read, or why it is empty
 * (`none`: you follow nobody; `quiet`: your traders bought nothing in the timeframe).
 */
export type FollowingState = "rows" | "loading" | "failed" | "none" | "quiet";

/** Whether the viewer is signed out for good (not while a session restores): the chip then signs in. */
export function useSignedOut(): boolean {
  const viewer = useSocialViewer();
  return !viewer.signedIn && !viewer.sessionPending;
}

function followingState(read: Readonly<{ rows: number; failed: boolean; reading: boolean; follows: number | null }>): FollowingState {
  if (read.rows > 0) return "rows";
  if (read.failed) return "failed";
  if (read.reading) return "loading";
  return read.follows === 0 ? "none" : "quiet";
}

/**
 * The Following rows over `window`, every page up to the cap: the list ranks them in the browser, so it
 * reads the whole set first, and a row in view is not pushed down by a page that lands later.
 */
export function useFollowingRows(window: TrendingWindow) {
  const viewer = useSocialViewer();
  const account = useSocialAccount();
  const client = useAppQueryClient();
  const token = viewer.getAccessToken;
  const enabled = viewer.signedIn && token !== undefined && viewer.callsign !== null;
  // Signed in, but the account read failed: no callsign to read for, so the list says so and its
  // Retry reads the account again (it would otherwise wait for good).
  const noAccount = viewer.signedIn && !viewer.sessionPending && !enabled;
  const read = useInfiniteQuery({
    ...followingCoinPagesQuery(token ?? (async () => null), viewer.callsign ?? "", window, FOLLOWING_READ_LIMIT),
    enabled,
  }, client);
  const data = read.isPlaceholderData ? undefined : read.data;
  const all = useMemo(() => followingRows(data ? data.pages.flatMap((one) => withoutTestCoins(one).coins) : []), [data]);
  const idle = enabled && !read.isFetching && !read.isError;
  const fetchMore = data !== undefined && followingNeedsMore(data.pages, idle);
  const { fetchNextPage } = read;
  useEffect(() => { if (fetchMore) void fetchNextPage(); }, [fetchMore, fetchNextPage]);
  return {
    all,
    state: followingState({ rows: all.length, failed: noAccount || (enabled && read.isError), reading: data === undefined || fetchMore || read.isFetchingNextPage, follows: data?.pages[0]?.following ?? null }),
    /** The viewer whose list this is: a new account starts its retry fresh. */
    callsign: viewer.callsign,
    /** The source has pages not read yet. */
    unread: followingHasMore(data?.pages ?? []),
    pending: read.isFetchingNextPage,
    // With no row in yet, a failed page is the list's failure: its Retry answers, not a second one at the end.
    retryMore: read.isFetchNextPageError && all.length > 0 ? () => fetchNextPage() : undefined,
    fetching: read.fetchStatus !== "idle",
    refetch: noAccount ? async () => account.refresh() : () => read.refetch(),
  };
}
