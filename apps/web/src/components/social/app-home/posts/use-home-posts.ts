"use client";

/*
 * The Posts tab's reads and presses. The posts are the For You feed's own query (`feedQuery`, the
 * cache `FeedList` reads); its next page loads as the list's end comes near. Live coin figures
 * and the one-tap buy come from the same cached board read as Launches and
 * the live channels Home's lists share (`useRowFigures`). Rockets go through the viewer-state
 * store; the new-posts pill reads `/api/social/feed/new` on Home's freshness signal.
 */
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { SOCIAL_FEED_NEW_PATH, socialFeedNewResponseSchema, type SocialFeedNewResponse } from "@blast/core/web/contracts/feed.ts";
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import type { FeedItem, FeedItemPresale } from "@blast/core/web/contracts/items.ts";
import { HOME_COINS_MAX_IDS, HOME_DEFAULT_WINDOW } from "@blast/core/modules/social/contracts/home.ts";
import { postPath } from "@blast/core/web/contracts/item-routes.ts";
import { quickBuyLabel, quickBuyTip } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import type { PostHandlers, RailCoin } from "#web/components/blast-ui/blocks/home/posts/post.ts";
import { newPostsWords, tradesWords } from "#web/components/blast-ui/blocks/home/posts/post.ts";
import { showToast } from "#web/components/blast-ui/show-toast.tsx";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { withoutTestCoins } from "#web/lib/test-launches.ts";

import { followedFiguresQuery } from "../../coin-home/home-client";
import { homeCoinKey } from "../../coin-home/home-model";
import { marketPoll } from "../../coin-home/market-batch.ts";
import { HOME_FEED_ENDPOINT } from "../../feed-client";
import { useHomeFreshness } from "../use-home-freshness.ts";
import { feedItems, feedQuery, latestAsOf, restartFeed, type FeedPages } from "../../feed-query";
import { useFeedOverlays } from "../../feed-ui/shell-bridge";
import { liveFreshness } from "../../home/activity-hints";
import { browserGapTimers, hintedGap, NEW_POSTS_MIN_GAP_MS, NEW_POSTS_POLL_MS } from "../../home/feed-freshness";
import { ROCKET } from "../../post/RocketButton";
import { useSocialViewer } from "../../SignInGate";
import { reactionErrorMessage } from "../../viewer-state-client";
import { useViewerStateStore } from "../../ViewerState";
import { appHomeQuery } from "../app-home-client";
import { LAUNCHES_WINDOW, type QuickPay } from "../app-home-model";
import { homeCoinView, listStandouts } from "../home-coin-view";
import { rowBuy, rowSell } from "../phone-home-model";
import { useEndReached } from "#web/lib/use-end-reached.ts";
import { useQuickBuyState, type HomeController } from "../use-home-controller";
import type { HomeTradeHistory } from "../use-home-board";
import { useRowFigures } from "../use-home-rows";
import type { HomeBuyPress } from "../use-quick-buy";
import { boardCoinOf, boardCoins, groupTrades, homePost, mostTraded, newestAt, salesOffBoard, shownItems, withReadCoins, type BoardCoin, type FeedTail, type HomePost, type LiveCoin } from "./posts-model";

export type HomePostsInput = Readonly<{
  home: HomeController;
  /** The screen's clock (it ticks every 30 s). */
  nowMs: number;
  trading: boolean;
  balances: Readonly<Record<QuickPay, string>> | null;
  /** The screen's one-tap buy (`AppHomeScreen` owns `useQuickBuy` and renders its runner). */
  onBuy: HomeBuyPress;
  quickSell: (row: AppHomeCoin) => NonNullable<LiveCoin["sell"]>;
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

/**
 * Home's board coins by sale and by coin type. Posts reads the same public, CDN-cached board as
 * Launches (one shared cache entry, so no extra request when Launches already has it): opened
 * first, Posts had no board, and every post fell back to a bare price.
 */
function useBoardCoins(): ReadonlyMap<string, BoardCoin> {
  const client = useAppQueryClient();
  const board = useQuery(appHomeQuery(LAUNCHES_WINDOW), client).data;
  return useMemo(() => board ? boardCoins(board.columns) : NO_ROWS, [board]);
}

/**
 * The coins the posts are about: the board's, and those it does not list read by id, so every coin has its figures and
 * its Buy whatever the news is. The read is public, shared by its ids and asked for again each minute, as the watchlist's.
 */
function usePostCoins(board: ReadonlyMap<string, BoardCoin>, items: readonly FeedItem[]): ReadonlyMap<string, BoardCoin> {
  // Sorted, so viewers of one feed send the same URL and share its cache entry.
  const ids = board !== NO_ROWS ? salesOffBoard(board, items).slice(0, HOME_COINS_MAX_IDS).toSorted() : [];
  const read = useQuery({ ...followedFiguresQuery(ids, HOME_DEFAULT_WINDOW), refetchInterval: marketPoll }, useAppQueryClient()).data;
  return useMemo(() => read ? withReadCoins(board, withoutTestCoins(read).coins) : board, [board, read]);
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
  isFetching: boolean;
  fetchNextPage: (options?: Readonly<{ cancelRefetch?: boolean }>) => unknown;
}>;

/**
 * A feed's next page as its end comes near; one request at a time (an ask while one is out joins it).
 *
 * A feed is read a screenful at a time and scrolled fast, so its end is asked for much further out
 * than a list of coins, where a first page that ends just below the fold must not read twice.
 */
function useFeedEnd(feed: FeedPaging, pages: number, generation: number, stalled: boolean) {
  const more = feed.hasNextPage;
  const manual = stalled || typeof IntersectionObserver === "undefined";
  const { fetchNextPage } = feed;
  const read = useCallback(() => void fetchNextPage({ cancelRefetch: false }), [fetchNextPage]);
  const idle = more && !feed.isFetching;
  const setMoreRow = useEndReached(idle && !manual ? read : null, `${generation}:${pages}`, 800);
  return { more, setMoreRow, onLoadOlder: idle && manual ? read : null };
}

function feedMessage(loaded: boolean, failed: boolean, count: number) {
  if (loaded) return count ? null : "No theses yet";
  return failed ? "Theses did not load" : null;
}

/** Where the loaded pages end. They follow the feed's rank, which lifts a big post or one with a why above its time (`for-you.ts`). */
function feedEnd({ pages }: FeedPages): Pick<FeedTail, "untilMs" | "lastPage"> {
  const earlier = new Set(pages.slice(0, -1).flatMap(({ page }) => page.items.map((item) => item.entry_id)));
  const plain = pages.flatMap(({ page }) => page.items).filter((item) => !item.pinned && !item.big && item.why === null).at(-1);
  return {
    untilMs: plain?.occurred_at_ms ?? Infinity,
    lastPage: new Set(pages.at(-1)?.page.items.map((item) => item.entry_id).filter((id) => !earlier.has(id))),
  };
}

/**
 * The end a run can still go past; undefined once there is no older page. `failed`: the next page did not load. It
 * stays so until the list moves on: a later read of the pages before it clears the query's own error, but nothing
 * asks for that page again except the reader.
 */
function useFeedTail(data: ReturnType<typeof feedSelection> | undefined, more: boolean, nextFailed: boolean, generation: number) {
  const position = `${generation}:${data?.pages ?? 0}`;
  const [failedAt, setFailedAt] = useState<string | null>(null);
  if (nextFailed && failedAt !== position) setFailedAt(position);
  const failed = nextFailed || failedAt === position;
  const tail: FeedTail | undefined = data && more ? { ...data.end, loading: !failed && !data.repeated } : undefined;
  return { tail, failed };
}

function feedSelection(data: FeedPages) {
  // A page can merge into the previous trade group. Keep paging through that case,
  // but stop an unchanged cursor or a run of pages adding no visible card.
  const cursor = data.pages.at(-1)?.page.next_cursor;
  const repeated = cursor != null && data.pageParams.includes(cursor);
  const recent = data.pages.length > 3
    ? new Set(data.pages.slice(-3).flatMap(({ page }) => page.items.map(item => item.entry_id)))
    : null;
  if (recent) {
    for (const { page } of data.pages.slice(0, -3)) {
      for (const item of page.items) recent.delete(item.entry_id);
    }
  }
  return { items: feedItems(data), asOf: latestAsOf(data), pages: data.pages.length, recent, repeated, end: feedEnd(data) };
}

export function useHomePosts({ home, nowMs, trading, balances, onBuy, quickSell, tradeHistory }: HomePostsInput) {
  const client = useAppQueryClient();
  const buys = useQuickBuyState(home.quickBuys);
  const options = feedQuery(HOME_FEED_ENDPOINT, null);
  const feed = useInfiniteQuery({ ...options, select: feedSelection }, client);
  const { refetch } = feed;
  useHomeFreshness("Theses", feed.data?.asOf, feed.isRefetchError);
  const loaded = feed.data !== undefined;
  const items = useMemo(() => shownItems(feed.data?.items ?? [], nowMs), [feed.data, nowMs]);
  const viewer = useSocialViewer();
  const overlays = useFeedOverlays();
  const store = useViewerStateStore();
  useSyncExternalStore(store?.subscribe ?? subscribeNothing, () => store?.version() ?? 0, () => 0);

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

  const board = useBoardCoins();
  // The rail's most traded coins on Launches: the board's own counts, no extra read.
  const tradedRows = useMemo(() => mostTraded(board), [board]);
  const coins = usePostCoins(board, items);
  const onScreen = useMemo(() => {
    const rows = new Set<AppHomeCoin>(tradedRows.map(({ row }) => row));
    for (const item of items) {
      const coin = boardCoinOf(coins, item.presale);
      if (coin) rows.add(coin.row);
    }
    return [...rows];
  }, [items, coins, tradedRows]);
  const { figuresOf } = useRowFigures(onScreen, { window: HOME_DEFAULT_WINDOW, nowMs, tradeHistory });
  // Pink marks the coins that stand out among the ones the posts on screen are about.
  const standouts = listStandouts(onScreen, figuresOf);

  const market = (coin: BoardCoin) => {
    const figures = figuresOf(coin.row);
    const view = homeCoinView(coin.row, figures, { column: coin.column, hot: false, nowMs, ...(figures.asOfMs === null ? {} : { tick: figures.asOfMs }) });
    const buy = rowBuy(coin.row, home.quick, nowMs, trading, balances);
    const live: LiveCoin = {
      marketCap: view.marketCap,
      price: null,
      change: view.change,
      spark: view.spark ?? null,
      curve: view.progress,
      ...(view.tick === undefined ? {} : { tick: view.tick }),
      standout: standouts.get(homeCoinKey(coin.row)),
      sell: rowSell(buy) ? quickSell(coin.row) : undefined,
      buy: buy ? {
        label: quickBuyLabel(buy.pill, coin.row.name),
        disabled: !buy.pill.amount || (!buy.pill.enough && !buy.pill.routes),
        busy: buys.busy.has(homeCoinKey(coin.row)),
        signs: buy.pill.signs,
        tip: quickBuyTip(buy.pill, true),
        ...(buy.pill.amount ? { amount: buy.pill.amount, coin: buy.pill.coin, routed: !buy.pill.enough && buy.pill.routes } : {}),
      } : null,
    };
    return { live, view };
  };
  const live = (sale: FeedItemPresale) => {
    const coin = boardCoinOf(coins, sale);
    return coin && market(coin).live;
  };
  const traded: RailCoin[] = tradedRows.map((coin) => {
    const { live: { marketCap, change, standout }, view } = market(coin);
    const { trades } = coin;
    return {
      key: coin.row.coin_type, symbol: view.symbol, name: view.name, logo: view.logo, toneKey: coin.row.coin_type, href: view.href, kind: view.kind, trades, window: HOME_DEFAULT_WINDOW, marketCap, change,
      ...(standout ? { standout } : {}),
      label: [view.symbol, `${tradesWords(trades)} in ${HOME_DEFAULT_WINDOW}`, marketCap ? `market cap ${marketCap}` : null, change?.text ?? null].filter(Boolean).join(", "),
    };
  });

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

  const { tail, failed: failedEnd } = useFeedTail(feed.data, feed.hasNextPage, feed.isFetchNextPageError, generation);
  const shown = groupTrades(posts, tail);
  const recent = feed.data?.recent;
  const stalled = failedEnd || feed.data?.repeated || Boolean(recent && !shown.some(row => recent.has(row.id)));
  const { more, setMoreRow, onLoadOlder } = useFeedEnd(feed, feed.data?.pages ?? 0, generation, stalled);

  const waiting = useNewPosts(loaded ? newestAt(items) : null);
  const showNew = useCallback(() => {
    if (refreshingTop.current) return;
    refreshingTop.current = true;
    const before = new Set(entryIds);
    setGeneration((current) => current + 1);
    // The first page again, newest first: the pages after it are read again as the reader scrolls.
    void restartFeed(client, options.queryKey, refetch).then((answer) => {
      if (answer.isSuccess) setFresh(new Set((answer.data?.items ?? []).map((item) => item.entry_id).filter((id) => !before.has(id))));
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
        if (result.status !== "ok") showToast(reactionErrorMessage(result), { tone: "error", id: `rocket:${id}` });
      });
    },
    onShare: (id) => {
      const link = `${window.location.origin}${postPath(id)}`;
      navigator.clipboard.writeText(link).then(() => {
        setShared(id);
        window.setTimeout(() => setShared((now) => (now === id ? null : now)), SHARED_MS);
      }, () => showToast(link, { tone: "neutral", id: `share:${id}` }));
    },
    onBuy: (id, dialog = false) => {
      const coin = boardCoinOf(coins, items.find((item) => item.entry_id === id)?.presale);
      if (!coin) return;
      const buy = rowBuy(coin.row, home.quick, nowMs, trading, balances);
      const view = byId.get(id)?.view.coin;
      if (buy && view) onBuy(buy, { key: homeCoinKey(coin.row), href: view.href, symbol: coin.row.symbol }, dialog);
    },
  };

  const failed = feed.failureReason !== null && !feed.isFetching;
  return {
    posts: shown,
    handlers,
    now: nowMs,
    newPosts: waiting ? newPostsWords(waiting.count, waiting.more) : null,
    onShowNew: () => {
      if (waiting) showNew();
    },
    more: Boolean(more),
    moreRef: setMoreRow,
    onLoadOlder,
    loading: !loaded && feed.isFetching,
    empty: more ? null : feedMessage(loaded, failed, posts.length),
    onRetry: failed && !loaded ? () => void refetch() : null,
    traded,
  };
}
