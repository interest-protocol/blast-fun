"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

import { peopleForViewer, type SocialSearchResponse } from "@blast/core/web/contracts/search.ts";
import type { SocialTradeCoin } from "@blast/core/web/contracts/trades.ts";

import type { HotCoinCard, SearchPanelGroup, SearchPanelRow, SearchTopic } from "#web/components/blast-ui/blocks/home/search/index.ts";
import { PublicError } from "#web/lib/errors.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { scheduleDelay } from "#web/lib/schedule-delay.ts";
import { HOME_FEED_ENDPOINT } from "../../feed-client.ts";
import { feedItems, feedQuery } from "../../feed-query.ts";
import { postView, type PostView } from "../../post/post-model.ts";
import { useListedMarkets } from "../../search/use-listed-markets.ts";
import { createSearchClient } from "../../search/search-client.ts";
import { knownCoinsFirst, listedCoins, pricedCoins, searchGroups } from "../../search/search-model.ts";
import { useSocialViewer } from "../../SignInGate.tsx";
import type { HomeCoinView } from "../home-coin-view.ts";
import { coinSearchQuery, homeCoinMatches, homeCoinRow, hotCards, listedCoinRow, livePicks, panelGroups, personRow, postMatches, postRow, searchTerm } from "./search-panel-model.ts";

/** Typing settles this long before a read, as the app's search sheet (the CDN answers repeated terms). */
const DEBOUNCE_MS = 90;

type Read = Readonly<{ key: string; error: unknown; coinsFailed: boolean; answer: SocialSearchResponse | null; coins: readonly SocialTradeCoin[] }>;
const EMPTY_READ: Read = { key: "", error: null, coinsFailed: false, answer: null, coins: [] };

export type HomeSearchInput = Readonly<{
  raw: string;
  open: boolean;
  topic: SearchTopic;
  /** Home's coins with their live figures: Trending with nothing typed, the first matches with a term. */
  coins: readonly HomeCoinView[];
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

function useCoinResults(coins: readonly HomeCoinView[], coinQuery: string, found: readonly SocialTradeCoin[], wantCoins: boolean, enabled: boolean) {
  // Coins: Home's own (live market cap, no request), then what the coins route found that Home does not show.
  // A pasted coin type matches in its canonical form (zero-padded, `0x2` → `0x…02`), as Home's addresses are.
  const homeRows = useMemo(() => homeCoinMatches(coins, coinQuery.toLowerCase()).map(homeCoinRow), [coins, coinQuery]);
  const onHome = useMemo(() => new Set(coins.map((coin) => coin.address)), [coins]);
  const listed = useMemo(
    () => (wantCoins ? listedCoins(coinQuery, found).filter((coin) => !onHome.has(coin.coinType)) : []),
    [wantCoins, coinQuery, found, onHome],
  );
  const { marketFor } = useListedMarkets(listed, enabled);
  const foundRows = searchGroups("x", null, [], null, pricedCoins(listed, [])).flatMap((group) => group.rows)
    .flatMap(row => row.kind === "coin" && row.href
      ? [listedCoinRow(row.coin, row.href, marketFor(row.coin))] : []);
  // A coin row's key is `c:` and its type.
  return knownCoinsFirst([...homeRows, ...foundRows], coinQuery.toLowerCase(), (row) => ({ symbol: row.sub, coinType: row.key.slice(2) }));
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
export function useHomeSearch({ raw, open, topic, coins, picks, nowMs }: HomeSearchInput): Readonly<{ groups: SearchPanelGroup[]; hot: readonly HotCoinCard[]; loading: boolean; typed: boolean; settled: boolean; coinsFailed: boolean; error?: string; retry?: () => void }> {
  const viewer = useSocialViewer();
  const { term, coinQuery, wants, read, settled, failed, retry } = useSearchReads(raw, open, topic);
  const { people: wantPeople, coins: wantCoins, posts: wantPosts } = wants;

  const coinRows = useCoinResults(coins, coinQuery, read.coins, wantCoins, open && settled);

  const posts = usePostResults(open, wantPosts, term, nowMs);
  const people = read.answer ? peopleForViewer(read.answer.people, viewer.callsign).map(personRow) : [];
  // With nothing typed the strip carries Home's coins; the Trending rows stand down so they are not drawn twice.
  const hot = useMemo(() => hotCards(term, topic, coins), [term, topic, coins]);
  const groups = panelGroups({
    raw,
    topic,
    recents: livePicks(picks, coins.map(homeCoinRow)),
    coins: coinRows,
    people: wantPeople ? people : [],
    posts: posts.rows,
    hot,
  });
  const waiting = !settled || posts.waiting;
  const retrySearch = searchRecovery(failed, retry, posts.failed, posts.refetch);
  const failure = failed ? read.error : posts.failed ? posts.error : null;
  const error = failure instanceof PublicError ? failure.message : undefined;
  return { groups, hot, error, retry: retrySearch, loading: waiting && groups.length === 0 && hot.length === 0, typed: term !== "", settled, coinsFailed: read.coinsFailed };
}

function searchRecovery(failed: boolean, retry: () => void, postsFailed: boolean, refetchPosts: () => Promise<unknown>) {
  if (!failed && !postsFailed) return undefined;
  return () => {
    if (postsFailed) void refetchPosts();
    if (failed) retry();
  };
}
