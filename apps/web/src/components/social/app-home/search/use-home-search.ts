"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

import { HOME_PAGE_DEFAULT } from "@blast/core/modules/social/contracts/home.ts";
import { peopleForViewer, type SocialSearchResponse } from "@blast/core/web/contracts/search.ts";
import type { SocialTradeCoin } from "@blast/core/web/contracts/trades.ts";

import type { HotCoinCard, SearchPanelGroup, SearchPanelProps, SearchPanelRow, SearchTopic } from "#web/components/blast-ui/blocks/home/search/index.ts";
import { PublicError } from "#web/lib/errors.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { scheduleDelay } from "#web/lib/schedule-delay.ts";
import { useReadWhileOpen } from "#web/lib/use-read-while-open.ts";
import { HOME_FEED_ENDPOINT } from "../../feed-client.ts";
import { feedItems, feedQuery } from "../../feed-query.ts";
import { postView, type PostView } from "../../post/post-model.ts";
import { useListedMarkets } from "../../search/use-listed-markets.ts";
import { createSearchClient } from "../../search/search-client.ts";
import { listedCoins, SEARCH_COINS_ASKED } from "../../search/search-model.ts";
import { useSocialViewer } from "../../SignInGate.tsx";
import { discoverRows, followingColumn } from "../app-home-following.ts";
import { liveFigures } from "../app-home-model.ts";
import { homeCoinView } from "../home-coin-view.ts";
import { trendingPageOptions } from "../use-trending-page.ts";
import { useTrendingRead } from "../use-trending-read.ts";
import { shownHotCoins } from "#web/components/blast-ui/blocks/home/search/shown-hot-coins.ts";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { coinMatches, coinRowLimit, coinSearchQuery, homeCoinRow, hotCoinCards, listedCoinRow, livePicks, panelGroups, personRow, pickedListing, postMatches, postRow, recentRows, sameCoins, searchHomeCoin, searchTerm, showsHot, standingCoins, type CoinMatch, type SearchHomeCoin } from "./search-panel-model.ts";

const HOT_WINDOW = "24h";
/** What the strip watches until Search first opens. An entry without data on the real key would keep the Top 10's streamed seed out (`fillSeeds`). */
const NO_HOT_KEY = queryKeys.home.discover("search-closed");

/** Typing settles this long before a read, as the app's search sheet (the CDN answers repeated terms). */
const DEBOUNCE_MS = 90;

type Read = Readonly<{ key: string; error: unknown; coinsFailed: boolean; answer: SocialSearchResponse | null; coins: readonly SocialTradeCoin[] }>;
const NO_COINS: readonly SearchHomeCoin[] = [];
const EMPTY_READ: Read = { key: "", error: null, coinsFailed: false, answer: null, coins: [] };

export type HomeSearchInput = Readonly<{
  raw: string;
  open: boolean;
  topic: SearchTopic;
  /** Reads Home's coins with their live figures: the first matches for a typed term. */
  coins: () => readonly SearchHomeCoin[];
  picks: readonly SearchPanelRow[];
  nowMs: number;
}>;

/**
 * The panel's groups for the typed text. Reuses the app's search reads (`search-client.ts`: the
 * shared query cache, ten seconds of memory, the fetch aborted when the last reader leaves) and
 * its debounce. Only what the topic shows is read: People and All read `/api/social/search`,
 * Coins and All with a term read `/api/social/trades/coins`; Posts reads nothing new (the Home
 * feed already in the cache). Only the current query's remote results can become options.
 */
/** What each topic reads: People and All ask the search route, Coins and All ask the coins route with a term. */
function searchWants(term: string, topic: SearchTopic) {
  return {
    people: topic === "all" || topic === "people",
    coins: term !== "" && (topic === "all" || topic === "coins"),
    posts: topic === "all" || topic === "posts",
  } as const;
}

/** Local matches can appear immediately while the remote query is debounced. */
function useSearchReads(raw: string, open: boolean, topic: SearchTopic) {
  const queries = useAppQueryClient();
  const client = useMemo(() => createSearchClient(undefined, undefined, queries), [queries]);
  const term = searchTerm(raw);
  const coinQuery = coinSearchQuery(raw);
  const wants = searchWants(term, topic);
  const wantPeople = wants.people;
  const wantCoins = wants.coins;
  const [attempt, setAttempt] = useState(0);
  const key = `${attempt}|${term}|${coinQuery}|${wantPeople}|${wantCoins}`;
  const [read, setRead] = useState<Read>(EMPTY_READ);

  useEffect(() => {
    if (!open || (!wantPeople && !wantCoins)) return;
    const controller = new AbortController();
    const run = async () => {
      const [answer, found] = await Promise.all([
        wantPeople ? client.search(term, controller.signal) : null,
        wantCoins ? client.coins(coinQuery, controller.signal) : [],
      ]);
      if (controller.signal.aborted) return;
      const coinsError = wantCoins ? client.failure(coinQuery, "coins") : null;
      const error = (wantPeople ? client.failure(term, "people") : null) ?? coinsError;
      setRead({ key, answer, coins: found, error, coinsFailed: Boolean(coinsError) });
    };
    const remembered = (!wantPeople || client.remembered(term) !== null) && (!wantCoins || client.rememberedCoins(coinQuery) !== null);
    const cancel = remembered ? null : scheduleDelay(() => void run(), DEBOUNCE_MS);
    if (remembered) void run();
    return () => {
      controller.abort();
      cancel?.();
    };
  }, [client, key, term, coinQuery, open, wantPeople, wantCoins]);

  const settled = (!wantPeople && !wantCoins) || read.key === key;
  const failed = settled && (wantPeople || wantCoins) && Boolean(read.error);
  return { term, coinQuery, wants, read: read.key === key ? read : EMPTY_READ, settled, failed, retry: () => setAttempt(n => n + 1) } as const;
}

/** The coins on screen for a topic's `term`, kept where they stand until something else is asked (`standingCoins`). */
function useStandingCoins(topic: SearchTopic, term: string, ranked: readonly CoinMatch[]): readonly CoinMatch[] {
  const asked = `${topic}|${term}`;
  const [last, setLast] = useState<Readonly<{ asked: string; coins: readonly CoinMatch[] }>>({ asked, coins: [] });
  const coins = useMemo(() => standingCoins(last.asked === asked ? last.coins : [], ranked, coinRowLimit(topic), term.toLowerCase()), [last, asked, ranked, topic, term]);
  if (last.asked !== asked || !sameCoins(last.coins, coins)) setLast({ asked, coins });
  return coins;
}

/**
 * The coin rows: ranked first, then cut to what the topic shows, so figures are read only for rows on screen. A
 * coin on Home has live ones and needs no request. A pasted coin type matches in its canonical form (zero-padded,
 * `0x2` → `0x…02`), as Home's addresses are.
 */
function useCoinResults(coins: readonly SearchHomeCoin[], { coinQuery, wants, read, settled }: ReturnType<typeof useSearchReads>, topic: SearchTopic, open: boolean) {
  const answered = settled && !read.coinsFailed;
  const ranked = useMemo(
    () => wants.coins ? coinMatches(coins, listedCoins(coinQuery, read.coins, SEARCH_COINS_ASKED, answered), coinQuery, answered) : [],
    [coins, wants.coins, coinQuery, read.coins, answered],
  );
  const shown = useStandingCoins(topic, coinQuery, ranked);
  const listed = useMemo(() => shown.flatMap((match) => ("found" in match ? [match.found] : [])), [shown]);
  const { marketFor } = useListedMarkets(listed, open && settled);
  return shown.map((match) => ("home" in match ? homeCoinRow(match.home) : listedCoinRow(match.found, match.href, marketFor(match.found))));
}

/** The picked rows on screen. A coin on Home brings its live figures, and the others share the coin rows' market read. */
function useRecentRows(picks: readonly SearchPanelRow[], coins: readonly SearchHomeCoin[], topic: SearchTopic, shown: boolean): SearchPanelRow[] {
  const homeRows = useMemo(() => coins.map(homeCoinRow), [coins]);
  const asked = useMemo(() => {
    const onHome = new Set(homeRows.map((row) => row.key));
    return recentRows(picks, topic).flatMap((pick) => (onHome.has(pick.key) ? [] : pickedListing(pick) ?? []));
  }, [picks, homeRows, topic]);
  const { marketFor } = useListedMarkets(asked, shown);
  return livePicks(picks, homeRows, marketFor);
}

/**
 * The Hot strip: the day's Trending order on every screen, from the read the Top 10 already holds. A coin the
 * screen itself lists brings its live figures.
 */
function useHotCoins(coins: readonly SearchHomeCoin[], open: boolean, shown: boolean, nowMs: number) {
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  const options = trendingPageOptions(HOT_WINDOW, "trending", HOME_PAGE_DEFAULT, open && shown);
  const { read, failed, waiting, retry } = useTrendingRead(opened ? options : { ...options, queryKey: NO_HOT_KEY as typeof options.queryKey });
  // Closed, the strip keeps its cards: the panel is still on screen while it leaves.
  const page = shown ? read.data : undefined;
  const hot = useMemo(() => {
    const listed = new Map(coins.map((coin) => [coin.address, coin]));
    return hotCoinCards(discoverRows(page?.coins ?? []).map((row) => listed.get(row.coin_type)
      ?? searchHomeCoin(homeCoinView(row, liveFigures(row, { window: HOT_WINDOW, nowMs }), { column: followingColumn(row), hot: true, nowMs }), row, nowMs)));
  }, [coins, page, nowMs]);
  return { hot, hotPending: shown && page === undefined && !failed, hotRetry: shown && failed ? { waiting, run: () => void retry() } : undefined };
}

function usePostResults(open: boolean, wantPosts: boolean, term: string, nowMs: number) {
  const queries = useAppQueryClient();
  const viewer = useSocialViewer();
  // Posts: the Home feed the Posts tab reads (cached for the visit), filtered here.
  const feed = useInfiniteQuery({ ...feedQuery(HOME_FEED_ENDPOINT, null), select: feedItems, enabled: open && wantPosts }, queries);
  const posts = useMemo(
    () => (feed.data ?? []).map((item) => postView(item, viewer.callsign)).filter((post): post is PostView => post !== null),
    [feed.data, viewer.callsign],
  );

  return {
    rows: wantPosts ? postMatches(posts, term).map((post) => postRow(post, nowMs)) : [],
    waiting: wantPosts && feed.isPending && feed.fetchStatus !== "idle",
    failed: wantPosts && feed.isError,
    error: feed.error,
    refetch: feed.refetch,
  };
}

/** Reuse Home's figures and batch market reads for matches outside Home. */
export function useHomeSearch({ raw, open, topic, coins: readCoins, picks, nowMs }: HomeSearchInput): Readonly<{ groups: SearchPanelGroup[]; hot: readonly HotCoinCard[]; hotPending: boolean; hotRetry?: SearchPanelProps["hotRetry"]; loading: boolean; typed: boolean; settled: boolean; coinsFailed: boolean; error?: string; retry?: () => void }> {
  const viewer = useSocialViewer();
  const phone = usePhoneLayout();
  const search = useSearchReads(raw, open, topic);
  const { term, wants, read, settled, failed, retry } = search;
  const { people: wantPeople, posts: wantPosts } = wants;
  const coins = useReadWhileOpen(open, readCoins) ?? NO_COINS;

  const coinRows = useCoinResults(coins, search, topic, open);

  const posts = usePostResults(open, wantPosts, term, nowMs);
  const people = read.answer ? peopleForViewer(read.answer.people, viewer.callsign).map(personRow) : [];
  const { hot, hotPending, hotRetry } = useHotCoins(coins, open, showsHot(term, topic), nowMs);
  const recents = useRecentRows(picks, coins, topic, open && term === "");
  const groups = panelGroups({
    raw,
    topic,
    recents,
    coins: coinRows,
    people: wantPeople ? people : [],
    posts: posts.rows,
    answered: settled,
  });
  const waiting = !settled || posts.waiting;
  const retrySearch = searchRecovery(failed, retry, posts.failed, posts.refetch);
  const failure = failed ? read.error : posts.failed ? posts.error : null;
  const error = failure instanceof PublicError ? failure.message : undefined;
  return { groups, hot: shownHotCoins(hot, { phone, alone: !waiting && groups.length === 0 }), hotPending, hotRetry, error, retry: retrySearch, loading: waiting && groups.length === 0 && hot.length === 0, typed: term !== "", settled, coinsFailed: read.coinsFailed };
}

function searchRecovery(failed: boolean, retry: () => void, postsFailed: boolean, refetchPosts: () => Promise<unknown>) {
  if (!failed && !postsFailed) return undefined;
  return () => {
    if (postsFailed) void refetchPosts();
    if (failed) retry();
  };
}
