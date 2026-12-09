"use client";

/*
 * The Posts tab's reads and presses. The posts are the For You feed's own query (`feedQuery`, the
 * cache `FeedList` reads); its next page loads as the list's end comes near. Live coin figures
 * and the one-tap buy come from Home's board read already in the cache (never read here) and
 * the live channels Home's lists share (`useRowFigures`). Rockets go through the viewer-state
 * store; the new-posts pill reads `/api/social/feed/new` on Home's freshness signal.
 */
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { SOCIAL_FEED_NEW_PATH, socialFeedNewResponseSchema, type SocialFeedNewResponse } from "@blast/core/web/contracts/feed.ts";
import type { AppHomeCoin, AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import type { FeedItemPresale } from "@blast/core/web/contracts/items.ts";
import { HOME_DEFAULT_WINDOW } from "@blast/core/modules/social/contracts/home.ts";
import { postPath } from "@blast/core/web/contracts/item-routes.ts";
import { quickBuyTip } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import { quickBuyLabel } from "#web/components/blast-ui/blocks/home/phone/coin.ts";
import type { PostHandlers } from "#web/components/blast-ui/blocks/home/posts/post.ts";
import { newPostsWords } from "#web/components/blast-ui/blocks/home/posts/post.ts";
import type { PostsSort } from "#web/components/blast-ui/blocks/home/posts/PostsPanel.tsx";
import { kitToast } from "#web/components/blast-ui/kit/kit-toast.tsx";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { homeCoinKey } from "../../coin-home/home-model";
import { HOME_FEED_ENDPOINT } from "../../feed-client";
import { feedItems, feedQuery, restartFeed } from "../../feed-query";
import { useFeedOverlays } from "../../feed-ui/shell-bridge";
import { liveFreshness } from "../../home/activity-hints";
import { browserGapTimers, hintedGap, NEW_POSTS_MIN_GAP_MS, NEW_POSTS_POLL_MS } from "../../home/feed-freshness";
import { ROCKET } from "../../post/RocketButton";
import { useSocialViewer } from "../../SignInGate";
import { reactionErrorMessage } from "../../viewer-state-client";
import { useViewerStateStore } from "../../ViewerState";
import { appHomeQuery } from "../app-home-client";
import { statKey } from "../app-home-live";
import { LAUNCHES_WINDOW, type QuickPay } from "../app-home-model";
import { homeCoinView, listStandouts } from "../home-coin-view";
import { rowBuy } from "../phone-home-model";
import { useEndReached } from "../use-end-reached";
import type { HomeController } from "../use-home-controller";
import type { HomeTradeHistory } from "../use-home-board";
import { useRowFigures } from "../use-home-rows";
import type { QuickBuyTap } from "../use-quick-buy";
import { homePost, newestAt, railCalls, railTalk, shownItems, sortPosts, type HomePost, type LiveCoin } from "./posts-model";

export type HomePostsInput = Readonly<{
  home: HomeController;
  /** The screen's clock (it ticks every 30 s). */
  nowMs: number;
  trading: boolean;
  balances: Readonly<Record<QuickPay, string>> | null;
  /** The screen's one-tap buy (`AppHomeScreen` owns `useQuickBuy` and renders its runner). */
  onBuy: QuickBuyTap;
  /** The screen's trade history, so a trade seen on Posts reaches the shared ticker. */
  tradeHistory?: HomeTradeHistory;
}>;

const SHARED_MS = 1_400;
const NO_ROWS: ReadonlyMap<string, BoardCoin> = new Map();
const subscribeNothing = () => () => undefined;

/** `/api/social/feed/new?since=`: how many For You items are newer (public, CDN-cached per `since`). */
async function fetchNewPosts(since: number, signal: AbortSignal): Promise<SocialFeedNewResponse | null> {
  const response = await fetch(`${SOCIAL_FEED_NEW_PATH}?since=${since}`, { credentials: "same-origin", headers: { accept: "application/json" }, signal });
  if (!response.ok) return null;
  const parsed = socialFeedNewResponseSchema.safeParse(await response.json().catch(() => null));
  return parsed.success ? parsed.data : null;
}

type BoardCoin = Readonly<{ row: AppHomeCoin; column: AppHomeColumn }>;

/**
 * A sale's coin on Home's board: by its sale, else by its coin type (a launch's coin has no sale).
 * Coin types meet in their normalized form, as the live stream's do: the feed and the board can
 * spell one address differently, and a miss leaves the post with no market cap.
 */
function boardCoinOf(coins: ReadonlyMap<string, BoardCoin>, sale: FeedItemPresale | null | undefined): BoardCoin | undefined {
  if (!sale) return undefined;
  return coins.get(sale.presale_id) ?? (sale.coin_type ? coins.get(statKey(sale.coin_type)) : undefined);
}

/**
 * Home's board coins by sale and by coin type. Posts reads the same public, CDN-cached board as
 * Launches (one shared cache entry, so no extra request when Launches already has it): opened
 * first, Posts had no board, and every post fell back to a bare price.
 */
function useBoardCoins(): ReadonlyMap<string, BoardCoin> {
  const client = useAppQueryClient();
  const board = useQuery(appHomeQuery(LAUNCHES_WINDOW), client).data;
  return useMemo(() => {
    if (!board) return NO_ROWS;
    const rows = new Map<string, BoardCoin>();
    for (const column of ["new", "graduating", "graduated"] as const) {
      for (const row of board.columns[column]) {
        rows.set(statKey(row.coin_type), { row, column });
        if (row.presale_id !== null) rows.set(row.presale_id, { row, column });
      }
    }
    return rows;
  }, [board]);
}

/** The "N new posts" pill: counts newer For You posts on Home's freshness signal, while the tab shows. */
function useNewPosts(since: number | null) {
  // Each answer names the `since` it counted from: a newer list (a new `since`) drops the old count.
  const [waiting, setWaiting] = useState<Readonly<{ since: number; count: number; more: boolean }> | null>(null);
  const sinceRef = useRef(since);
  useEffect(() => {
    sinceRef.current = since;
  }, [since]);
  useEffect(() => {
    const controller = new AbortController();
    let look: (() => void) | null = null;
    const gate = hintedGap(NEW_POSTS_MIN_GAP_MS, browserGapTimers(), () => look?.());
    look = () => {
      const from = sinceRef.current;
      if (from === null) return;
      void fetchNewPosts(from, controller.signal).then((answer) => {
        if (answer && sinceRef.current === from) setWaiting(answer.count > 0 ? { since: from, count: answer.count, more: answer.more } : null);
      }, () => undefined);
    };
    const off = liveFreshness("posts", NEW_POSTS_POLL_MS).subscribe((hint) => {
      if (gate.admit(hint)) look?.();
    });
    return () => {
      off();
      gate.cancel();
      controller.abort();
    };
  }, []);
  return waiting !== null && waiting.since === since ? waiting : null;
}

/** What the end of a feed reads from its query: whether there is a next page, and how to ask for it. */
type FeedPaging = Readonly<{
  hasNextPage: boolean;
  isFetchNextPageError: boolean;
  isFetching: boolean;
  fetchNextPage: (options?: Readonly<{ cancelRefetch?: boolean }>) => unknown;
}>;

/**
 * A feed's next page as its end comes near; one request at a time (an ask while one is out joins it).
 *
 * A feed is read a screenful at a time and scrolled fast, so its end is asked for much further out
 * than a list of coins, where a first page that ends just below the fold must not read twice.
 */
function useFeedEnd(feed: FeedPaging, shown: number, generation: number) {
  const more = feed.hasNextPage && !feed.isFetchNextPageError;
  const { fetchNextPage } = feed;
  const read = useCallback(() => void fetchNextPage({ cancelRefetch: false }), [fetchNextPage]);
  return { more, setMoreRow: useEndReached(more && !feed.isFetching ? read : null, `${generation}:${shown}`, 800) };
}

export function useHomePosts({ home, nowMs, trading, balances, onBuy, tradeHistory }: HomePostsInput) {
  const client = useAppQueryClient();
  const options = feedQuery(HOME_FEED_ENDPOINT, null);
  const feed = useInfiniteQuery({ ...options, select: feedItems }, client);
  const { refetch } = feed;
  const loaded = feed.data !== undefined;
  const items = useMemo(() => shownItems(feed.data ?? [], nowMs), [feed.data, nowMs]);
  const viewer = useSocialViewer();
  const overlays = useFeedOverlays();
  const store = useViewerStateStore();
  useSyncExternalStore(store?.subscribe ?? subscribeNothing, () => store?.version() ?? 0, () => 0);

  const [sort, setSort] = useState<PostsSort>("latest");
  const [open, setOpen] = useState<string | null>(null);
  const [shared, setShared] = useState<string | null>(null);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  const [generation, setGeneration] = useState(0);
  const refreshingTop = useRef(false);

  // The viewer's rockets on the posts shown: one batched read for all of them.
  const entryIds = useMemo(() => items.map((item) => item.entry_id), [items]);
  useEffect(() => {
    if (store && entryIds.length) store.want({ entryIds });
  }, [store, entryIds]);

  const coins = useBoardCoins();
  const onScreen = useMemo(() => {
    const rows = new Set<AppHomeCoin>();
    for (const item of items) {
      const coin = boardCoinOf(coins, item.presale);
      if (coin) rows.add(coin.row);
    }
    return [...rows];
  }, [items, coins]);
  const { figuresOf } = useRowFigures(onScreen, { window: HOME_DEFAULT_WINDOW, nowMs, tradeHistory });
  // Pink marks the coins that stand out among the ones the posts on screen are about.
  const standouts = listStandouts(onScreen, figuresOf);

  const live = (sale: FeedItemPresale): LiveCoin | undefined => {
    const coin = boardCoinOf(coins, sale);
    if (!coin) return undefined;
    const figures = figuresOf(coin.row);
    const view = homeCoinView(coin.row, figures, { column: coin.column, hot: false, nowMs, ...(figures.asOfMs === null ? {} : { tick: figures.asOfMs }) });
    const buy = rowBuy(coin.row, home.quick, nowMs, trading, balances);
    return {
      marketCap: view.marketCap,
      price: null,
      change: view.change,
      spark: view.spark ?? null,
      curve: view.progress,
      ...(view.tick === undefined ? {} : { tick: view.tick }),
      standout: standouts.get(homeCoinKey(coin.row)),
      buy: buy ? {
        label: quickBuyLabel(buy.pill, coin.row.name),
        disabled: !buy.pill.enough,
        busy: home.buys.busy.has(homeCoinKey(coin.row)),
        signs: buy.pill.signs,
        // A post's buy press never opens the Shift dialog, so the tip has no Shift line.
        tip: quickBuyTip(buy.pill, false),
        ...(buy.pay === home.quick.pay ? {} : { amount: buy.pill.amount, coin: buy.pill.coin }),
      } : null,
    };
  };

  const posts: readonly HomePost[] = items.flatMap((item) => {
    const post = homePost(item, {
      viewerCallsign: viewer.callsign ?? null,
      nowMs,
      open,
      shared,
      fresh,
      live,
      rocket: (entryId) => {
        const now = store?.reactions(entryId);
        return { atRead: store?.reactionsAtRead(entryId)?.includes(ROCKET) ?? false, now: now === undefined ? undefined : now.includes(ROCKET) };
      },
    });
    return post ? [post] : [];
  });
  const byId = new Map(posts.map((post) => [post.view.id, post]));

  const { more, setMoreRow } = useFeedEnd(feed, items.length, generation);

  const waiting = useNewPosts(loaded ? newestAt(items) : null);
  const showNew = useCallback(() => {
    if (refreshingTop.current) return;
    refreshingTop.current = true;
    const before = new Set(entryIds);
    setGeneration((current) => current + 1);
    // The first page again, newest first: the pages after it are read again as the reader scrolls.
    void restartFeed(client, options.queryKey, refetch).then((answer) => {
      if (answer.isSuccess) setFresh(new Set((answer.data ?? []).map((item) => item.entry_id).filter((id) => !before.has(id))));
    }).finally(() => { refreshingTop.current = false; });
  }, [client, options.queryKey, refetch, entryIds]);

  const router = useRouter();
  const signIn = () => {
    if (!overlays.openSignIn()) router.push(overlays.signInHref);
  };

  const handlers: PostHandlers = {
    onToggle: (id) => setOpen((now) => (now === id ? null : id)),
    onRocket: (id) => {
      if (!store) {
        signIn();
        return;
      }
      const post = byId.get(id);
      if (!post) return;
      void store.setReaction(id, ROCKET, !post.view.rockets.pressed).then((result) => {
        if (result.status !== "ok") kitToast({ tone: "err", text: reactionErrorMessage(result) }, { id: `rocket:${id}` });
      });
    },
    onShare: (id) => {
      const link = `${window.location.origin}${postPath(id)}`;
      navigator.clipboard.writeText(link).then(() => {
        setShared(id);
        window.setTimeout(() => setShared((now) => (now === id ? null : now)), SHARED_MS);
      }, () => kitToast({ text: link }, { id: `share:${id}` }));
    },
    onBuy: (id) => {
      const coin = boardCoinOf(coins, items.find((item) => item.entry_id === id)?.presale);
      if (!coin) return;
      const buy = rowBuy(coin.row, home.quick, nowMs, trading, balances);
      const view = byId.get(id)?.view.coin;
      if (buy && view) onBuy(buy, { key: homeCoinKey(coin.row), href: view.href, symbol: coin.row.symbol });
    },
  };

  const failed = feed.failureReason !== null && !feed.isFetching;
  const shown = sortPosts(posts, sort);
  return {
    posts: shown.map((post) => post.view),
    handlers,
    sort,
    onSort: setSort,
    newPosts: waiting ? newPostsWords(waiting.count, waiting.more) : null,
    onShowNew: showNew,
    more: Boolean(more),
    moreRef: setMoreRow,
    loading: !loaded && feed.isFetching,
    empty: loaded ? (posts.length ? null : "No posts yet") : failed ? "Posts did not load" : null,
    onRetry: failed && !loaded ? () => void refetch() : null,
    talk: railTalk(posts),
    calls: railCalls(posts),
    onOpenCall: (id: string) => {
      setOpen(id);
      document.querySelector(`[data-pid="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "center" });
    },
  };
}
