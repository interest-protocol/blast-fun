"use client";

/*
 * Home's Following filter, on Trending and on Launches: the coins you follow, traded or not, and the coins
 * people you follow bought in the timeframe. That second half is read page by page (up to the cap) with
 * the viewer's credentials, newest buys first.
 */
import { useInfiniteQuery, useIsFetching, useQueries, type UseQueryResult } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_COINS_MAX_IDS, type HomeCoin, type HomeCoinsByIds, type HomeV1Window } from "@blast/core/modules/social/contracts/home.ts";
import { withoutSlurs } from "#web/lib/clean-coins.ts";
import { publicErrorMessage } from "#web/lib/errors.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { isTestQuoteType, withoutTestCoins } from "#web/lib/test-launches.ts";

import { marketPoll } from "../coin-home/market-batch.ts";
import { followedFiguresQuery, followingCoinPagesQuery } from "../coin-home/home-client";
import { homeCoinKey } from "../coin-home/home-model";
import { useWatchlistRetry, useWatchlistSnapshot } from "../watchlist/Watchlist";
import { useSocialViewer } from "../SignInGate";
import { useSocialAccount } from "../use-social-account";
import { boughtByFollows, FOLLOWING_PAGE_CAP, followingGap, followingHasMore, followingKeys, followingTruncated, followingNeedsMore, followingRows, followingSettled, followingState, inFollowing, joinFollowing, presaleIdsOf, withMarketFigures } from "./app-home-following";
import { savedCoinBatches, savedCoinRows } from "./my-coins";

/** The Following read's page size. */
const FOLLOWING_READ_LIMIT = 50;
/** The failed list's title, which its code line sits under. */
export const FOLLOWING_FAILED = "Following couldn’t load";
const NO_ROWS: readonly AppHomeCoin[] = [];

/** Whether the viewer is signed out for good (not while a session restores): the chip then signs in. */
export function useSignedOut(): boolean {
  const viewer = useSocialViewer();
  return !viewer.signedIn && !viewer.sessionPending;
}

/** The viewer's Following pages over `window`, read on to the cap as each one lands. */
function useFollowingPages(window: HomeV1Window, active = true) {
  const viewer = useSocialViewer();
  const client = useAppQueryClient();
  const token = viewer.getAccessToken;
  const enabled = active && viewer.signedIn && token !== undefined && viewer.callsign !== null;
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

/** The coins of these pages that a public list shows. What the viewer saved or holds is read by id and stays. */
function publicCoins(pages: readonly Readonly<{ coins: readonly HomeCoin[] }>[]): readonly HomeCoin[] {
  return withoutSlurs(pages.flatMap((page) => withoutTestCoins(page).coins));
}

/**
 * The keys Launches filters by, or none with the reason. An empty answer waits for a retry under way, and is a
 * failure when a half failed. Coins already up stay up through both, under the line that names the `gap`.
 */
function launchKeys(members: ReadonlySet<string>, { settled, answered, gap }: Readonly<{ settled: boolean; answered: boolean; gap: string | null }>) {
  const empty = members.size === 0;
  if (!settled || (empty && !answered)) return { keys: null, gap: null, failed: false };
  if (empty && gap) return { keys: null, gap: null, failed: true };
  return { keys: members, gap, failed: false };
}

/**
 * Launches needs membership only: it has its own market facts and ordering, and reads the coins no lane carries by
 * these keys. They wait for both halves, so no row moves when the second lands.
 */
export function useLaunchFollows(active: boolean) {
  const { viewer, enabled, read, data } = useFollowingPages("24h", active);
  const own = useWatchlistSnapshot(enabled);
  const retryOwn = useWatchlistRetry();
  const coinsFailed = own.status === "error";
  const answered = (read.isError || followingSettled(data?.pages, false)) && (own.status === "ready" || coinsFailed);
  // Off, the next opening waits for both again.
  const settled = useSwept(active ? `${viewer.callsign}` : "off", answered || !active);
  const [members, presaleIds] = useMemo(() => {
    const coins = data ? publicCoins(data.pages) : [];
    return [followingKeys(coins, own.ids), presaleIdsOf(coins)];
  }, [data, own.ids]);
  const shown = launchKeys(members, { settled: enabled && settled, answered, gap: followingGap(read.isError, coinsFailed) });
  const account = useAccountRetry(viewer.signedIn, viewer.sessionPending ?? false, enabled || !active);
  return {
    ...shown, presaleIds, failed: account.missing || shown.failed,
    limit: shown.keys && followingTruncated(data?.pages ?? []) ? FOLLOWING_PAGE_CAP * FOLLOWING_READ_LIMIT : null,
    following: data?.pages[0]?.following, viewer: viewer.callsign,
    ...retryFirst(account, {
      fetching: read.fetchStatus !== "idle" || own.status === "loading",
      refetch: () => Promise.all([read.isError && read.refetch(), coinsFailed && retryOwn()]),
    }),
  };
}

type MarketRead = Readonly<{ data?: Readonly<{ coins: readonly HomeCoin[] }>; isError: boolean }>;

/**
 * Every chunk's coins, and whether each chunk has answered once (a failed one too, so its coins keep
 * their Following rows). A stable function, so TanStack keeps the combined answer between renders.
 */
function marketCoins(reads: readonly MarketRead[]): Readonly<{ coins: readonly HomeCoin[]; settled: boolean }> {
  return { coins: reads.flatMap((read) => read.data?.coins ?? []), settled: reads.every((read) => read.data !== undefined || read.isError) };
}

/**
 * The market's figures for the followed coins, read by id in chunks of `HOME_COINS_MAX_IDS`: the same
 * public read for every viewer who follows the same coins, so a row matches the coin's Trending row.
 */
function useMarketFigures(rows: readonly AppHomeCoin[], window: HomeV1Window) {
  const client = useAppQueryClient();
  // Sorted, so viewers who follow the same coins send the same URL and share its cache entry.
  const ids = rows.map(homeCoinKey).toSorted();
  const chunks = Array.from({ length: Math.ceil(ids.length / HOME_COINS_MAX_IDS) }, (_, index) => ids.slice(index * HOME_COINS_MAX_IDS, (index + 1) * HOME_COINS_MAX_IDS));
  return useQueries({
    queries: chunks.map((chunk) => followedFiguresQuery(chunk, window)),
    combine: marketCoins,
  }, client);
}

/**
 * The followed rows with their market figures, once the Following sweep and the market read have both
 * answered: the rows wait for both, so none swaps its numbers or moves when the figures land.
 */
function useMarketRows(bought: readonly AppHomeCoin[], swept: boolean, window: HomeV1Window) {
  const market = useMarketFigures(swept ? bought : NO_ROWS, window);
  const ready = swept && market.settled;
  const all = useMemo(() => (ready ? withMarketFigures(bought, market.coins) : NO_ROWS), [ready, bought, market.coins]);
  return { all, ready };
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
 * A list's last whole answer. It stays up while the next one loads, so a coin that joins or leaves never
 * empties the list; another list starts from nothing.
 */
export function useKept<T>(list: string, answer: T, whole: boolean): T | null {
  const [kept, setKept] = useState<Readonly<{ list: string; answer: T }> | null>(null);
  if (whole && (kept?.list !== list || kept.answer !== answer)) setKept({ list, answer });
  if (whole) return answer;
  return kept?.list === list ? kept.answer : null;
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

type Retry = Readonly<{ fetching: boolean; refetch: () => Promise<unknown> }>;

/** With no account there is nothing to read the list for, so Retry reads the account. */
function retryFirst(account: ReturnType<typeof useAccountRetry>, list: Retry): Retry {
  return account.missing ? { fetching: account.reading, refetch: account.retry } : list;
}

/** Trending's two personal lists: My coins, and Following, which holds those coins too. Both hooks stay mounted. */
export function useFollowingRows(window: HomeV1Window, myCoins = false) {
  const pages = useFollowingPages(window, !myCoins);
  const { viewer, enabled } = pages;
  const account = useAccountRetry(viewer.signedIn, viewer.sessionPending ?? false, myCoins ? viewer.callsign !== null : enabled);
  const saved = useSavedRows(window, viewer.signedIn && !viewer.sessionPending && !viewer.signingOut && !!viewer.callsign);
  const joined = useJoinedRows(pages, saved, account.missing, window, !myCoins);
  if (!myCoins) return followingList(pages, saved, account, joined);
  return {
    ...saved, callsign: viewer.callsign, unread: false, pending: false, retryMore: undefined, error: null,
    gap: saved.failed && saved.all.length > 0 ? "Some of your coins couldn’t refresh." : null,
    ...(account.missing && { state: "failed" as const, failed: true, fetching: account.reading, refetch: account.retry }),
  };
}

/** Following's rows once both halves have answered or failed, and which half has nothing to show. */
function useJoinedRows(
  { viewer, enabled, read, data }: ReturnType<typeof useFollowingPages>,
  saved: ReturnType<typeof useSavedRows>,
  accountMissing: boolean,
  window: HomeV1Window,
  active: boolean,
) {
  const list = `${viewer.callsign}:${window}`;
  const swept = useSwept(list, followingSettled(data?.pages, read.isError));
  // A followed account that only sold a coin is no reason to show it under "bought".
  const bought = useMemo(() => followingRows(data ? publicCoins(data.pages) : []).filter(boughtByFollows), [data]);
  const market = useMarketRows(bought, swept && active, window);
  const peopleFailed = accountMissing || (enabled && read.isError && (!data || (market.ready && market.all.length === 0)));
  const settled = (market.ready || peopleFailed) && !saved.loading;
  const joined = useMemo(() => joinFollowing(market.all, saved.all), [market.all, saved.all]);
  const kept = useKept(list, joined, settled && active);
  // An unfollowed coin leaves at once, before the next read lands.
  const all = useMemo(() => {
    const keys = followingKeys(bought, saved.ids);
    return (kept ?? NO_ROWS).filter((row) => inFollowing(keys, row));
  }, [bought, kept, saved.ids]);
  return { all, settled, peopleFailed, peopleShown: market.all.length > 0 };
}

/** Both halves of Following as one list. A half that failed leaves the other's rows up, and Retry reads only what is missing. */
function followingList(
  { viewer, enabled, read, data }: ReturnType<typeof useFollowingPages>,
  saved: ReturnType<typeof useSavedRows>,
  account: ReturnType<typeof useAccountRetry>,
  { all, settled, peopleFailed, peopleShown }: ReturnType<typeof useJoinedRows>,
) {
  const failed = account.missing || (settled && (peopleFailed || saved.failed));
  const people = data?.pages[0]?.following ?? null;
  return {
    all, missing: saved.missing, failed,
    gap: failed && all.length > 0 ? followingGap(peopleFailed, saved.failed) : null,
    state: followingState({
      rows: all.length, failed, swept: settled, unread: followingHasMore(data?.pages ?? []) || read.isFetchingNextPage,
      follows: people === null ? null : people + saved.ids.size,
    }),
    /** The failure's sentence and code, shown under `FOLLOWING_FAILED`. */
    error: enabled && read.isError ? publicErrorMessage(read.error, `${FOLLOWING_FAILED}. Try again.`, "following_unavailable") : account.message ?? null,
    /** The viewer whose list this is: a new account starts its retry fresh. */
    callsign: viewer.callsign,
    /** The source has pages not read yet. */
    unread: followingHasMore(data?.pages ?? []),
    pending: read.isFetchingNextPage,
    // With none of their rows in yet, a failed page is that half's failure: its Retry answers, not a second one at the end.
    retryMore: read.isFetchNextPageError && peopleShown ? () => read.fetchNextPage() : undefined,
    ...retryFirst(account, {
      fetching: read.fetchStatus !== "idle" || saved.fetching,
      refetch: () => Promise.all([peopleFailed && read.refetch(), saved.failed && saved.refetch()]),
    }),
  };
}

type SavedRead = Pick<UseQueryResult<HomeCoinsByIds>, "data" | "isError" | "isFetching" | "refetch">;

function savedMarkets(reads: readonly SavedRead[]) {
  return {
    coins: reads.flatMap(read => read.data ? withoutTestCoins(read.data).coins : []),
    missing: reads.flatMap(({ data }) => data ? [
      ...(data.missing ?? []),
      ...data.coins.filter(coin => isTestQuoteType(coin.quote.type)).map(homeCoinKey),
    ] : []),
    loading: reads.some(read => !read.data && !read.isError),
    fetching: reads.some(read => read.isFetching),
    retries: reads.filter(read => read.isError).map(read => read.refetch),
  };
}

/** These coins as the market reads them, by id in batches: one batch that fails leaves the others. Never another query's placeholder. */
export function useCoinReads(ids: ReadonlySet<string>, window: HomeV1Window, active: boolean) {
  const batches = useMemo(() => active ? savedCoinBatches(ids) : [], [active, ids]);
  return useQueries({
    combine: savedMarkets,
    queries: batches.map(batch => ({
      ...followedFiguresQuery(batch, window),
      placeholderData: undefined,
      refetchInterval: marketPoll,
    })),
  }, useAppQueryClient());
}

/** These coins' market rows, at the watchlist's refresh cadence. */
export function useCoinRows(ids: ReadonlySet<string>, window: HomeV1Window, active: boolean) {
  const market = useCoinReads(ids, window, active);
  const all = useMemo(() => savedCoinRows(ids, market.coins), [ids, market.coins]);
  return {
    all, missing: market.missing, loading: market.loading, failed: market.retries.length > 0, fetching: market.fetching,
    refetch: () => Promise.all(market.retries.map(refetch => refetch())),
  };
}

/** The viewer's explicit follows need no buy or recent trade. Only the open list reads them. */
function useSavedRows(window: HomeV1Window, active: boolean) {
  const snapshot = useWatchlistSnapshot(active);
  const retry = useWatchlistRetry();
  const market = useCoinRows(snapshot.ids, window, active);
  const unknown = snapshot.status === "error";
  const failed = unknown || market.failed;
  const loading = !unknown && (snapshot.status !== "ready" || market.loading);
  const { all } = market;
  const missing = market.missing.filter(id => snapshot.ids.has(id));
  const state = followingState({ rows: all.length, failed, swept: !loading, unread: false, follows: 0 });
  return {
    all, ids: snapshot.ids, missing, state, failed, loading, fetching: snapshot.status === "loading" || market.fetching,
    refetch: async () => {
      if (unknown) await retry();
      await market.refetch();
    },
  };
}
