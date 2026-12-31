import { dehydrate, hashKey, hydrate, isCancelledError, QueryClient, type DehydratedState, type Query, type QueryKey } from "@tanstack/react-query";
import { HOME_PAGE_DEFAULT, HOME_PAGE_MAX, socialHomePath, withHomeDiscoverDetails, type HomeCoinsPage, type HomeQuery } from "@blast/core/modules/social/contracts/home.ts";
import { homeCoinsPageReadSchema } from "@blast/core/web/contracts/home-read-schemas.ts";
import type { SocialFeedPage } from "@blast/core/web/contracts/feed.ts";
import { cleanTrending } from "#web/lib/clean-coins.ts";
import { queryKeys } from "#web/lib/query/keys.ts";

import { discoverQuery } from "../coin-home/home-client";
import { marketReadCoolingDown, marketRetryAfterAt, retryMarketRead } from "../coin-home/market-refresh";
import { feedFirstPage, HOME_FEED_ENDPOINT } from "../feed-client";
import { SHOW_MORE } from "./desktop/desktop-home-model";
import type { AppHomePrefs, TrendingWindow } from "./app-home-model";
import { chipSort, rankedListOf, trendingQuery, viewSort } from "./phone-home-model";

/**
 * How old a page is at mount when it is a replay from the router cache (a return to Home) rather than one
 * just served, and how old the reopened list's rows may be on a return to Home before they are read
 * again. Ours, and not measured: a link reuses Home for 5 minutes (`unstable_dynamicStaleTime`) and Back
 * at any age, and a page just served mounts within a few seconds of its read. Rows the browser read
 * carry the browser's own clock, so their age is
 * exact. Only a seed's time is the server's: a device clock off by more than this is a known limit
 * there. Ahead, every seeded page counts as replayed and is read once more; behind, a replay is not
 * noticed and a seed can lay older rows over the browser's own read, until the list's next live
 * refresh or the next return to Home.
 */
export const SEED_REPLAY_MS = 60_000;

/**
 * Reopening an old Trending key (a window, sort or page size) starts a read even
 * with no socket hint. Fresh seeds and recent keys stay cached. The live loop
 * still owns ongoing refreshes. An outstanding failed-read cooldown takes
 * precedence over the age of retained rows.
 */
export function trendingReadOptions(query: HomeQuery, visible: boolean) {
  return {
    ...discoverQuery(query, true),
    enabled: visible,
    staleTime: (query: Pick<Query, "state">) => marketReadCoolingDown(query, Date.now()) ? "static" : SEED_REPLAY_MS,
    refetchOnReconnect: false,
  };
}

const POSTS_HASH = hashKey(queryKeys.feed.list(HOME_FEED_ENDPOINT));
const trendingCut = homeCoinsPageReadSchema.pick({ clock_ms: true, as_of: true }).loose();

/**
 * Puts the seeds into the cache for lists it does not hold yet, so they paint in the first render on
 * the server and at hydration. During render only lists the cache never built: changing one it has
 * would update other components mid-render. After mount, also lists built without data (a failed read).
 */
export function fillSeeds(client: QueryClient, state: DehydratedState, during: "render" | "effect"): void {
  const queries = state.queries.filter((seed) => {
    const entry = client.getQueryState(seed.queryKey);
    return during === "render" ? entry === undefined : entry?.data === undefined;
  });
  if (queries.length > 0) hydrate(client, { ...state, queries });
}

/** Which Home tree is on screen: the phone's or the desktop's. Their Trending lists read different keys. */
export type HomeTree = "phone" | "desktop";

type ListPrefs = Pick<AppHomePrefs, "tab" | "trendingWindow" | "sort" | "view" | "headerSort">;

export function reopenedTrendingQuery(prefs: ListPrefs, tree: HomeTree) {
  // A header sorts the coins of Movers and Most holders in the browser, over the same read.
  const sort = rankedListOf(prefs.sort) ?? (tree === "phone" ? chipSort(prefs.sort) : viewSort(prefs.view, prefs.sort, prefs.headerSort));
  return trendingSeedQuery(prefs.trendingWindow, sort);
}

/** The cache key of the list Home reopens on, as `tree` reads it; null for Launches. */
export function reopenedListKey(prefs: ListPrefs, tree: HomeTree): QueryKey | null {
  if (prefs.tab === "posts") return queryKeys.feed.list(HOME_FEED_ENDPOINT);
  if (prefs.tab !== "trending") return null;
  return discoverKey(firstTrendingQuery(prefs, tree));
}

/** What the Trending tab reads first in `tree`, for the timeframe and order saved on this device. */
function firstTrendingQuery(prefs: ListPrefs, tree: HomeTree): HomeQuery {
  const query = reopenedTrendingQuery(prefs, tree);
  if (rankedListOf(prefs.sort)) return query;
  return { ...query, limit: tree === "phone" ? HOME_PAGE_DEFAULT : SHOW_MORE.trending.first };
}

/** The longest page held for this window and order, up to `query.limit` rows: a list shows it while its own page loads. */
export function heldTrendingPage(client: QueryClient, query: HomeQuery): HomeCoinsPage | undefined {
  for (let { limit } = query; limit >= HOME_PAGE_DEFAULT; limit--) {
    const page = client.getQueryData<HomeCoinsPage>(discoverKey({ ...query, limit }));
    if (page) return page;
  }
  return undefined;
}

/**
 * Reads the first page a press on Trending would ask for, into that list's own cache entry, so a press during
 * the read joins it. Nothing when the list already has rows to open with, or while a failed read must wait.
 * With no list on screen a failure is neither tried again nor kept, so the press starts as if nothing was read;
 * only a wait the server asked for stays.
 */
export function readTrendingAhead(client: QueryClient, prefs: ListPrefs, tree: HomeTree): void {
  const query = firstTrendingQuery(prefs, tree);
  const options = trendingReadOptions(query, true);
  const exactly = { queryKey: options.queryKey, exact: true };
  const entry = () => client.getQueryCache().find(exactly);
  if (heldTrendingPage(client, query) || marketReadCoolingDown(entry(), Date.now())) return;
  const onScreen = () => entry()?.isActive() === true;
  const retry = (attempt: number, error: Error) => onScreen() && retryMarketRead(attempt, error);
  client.fetchQuery({ ...options, retry }).catch(() => {
    if (!onScreen() && marketRetryAfterAt(entry()) === 0) client.removeQueries(exactly);
  });
}

/**
 * The reopened list on a return to Home: `shown` as the tree on screen reads it, `hidden` as the other
 * tree would. Before the width is known both trees mount but neither reads. This is passed once the
 * visible tree is known and the other tree is unmounted.
 */
export type ReopenedList = Readonly<{ shown: QueryKey | null; hidden: QueryKey | null }>;

/**
 * After mount, on every return to Home:
 * - a Trending page older than the seed takes it through `setQueryData`, so the list's own merge
 *   keeps a figure the newer read lacks; never from a replayed page, whose seed is old itself;
 * - Posts is never replaced, so a reader's loaded pages and place stay;
 * - on a replayed page, a list whose rows are the page's own (or older, for Trending) is read again
 *   once if it is on screen, and dropped if not, so its next mount reads it;
 * - the reopened list on screen, if it holds one page older than `SEED_REPLAY_MS`, is read again
 *   once, whether or not the response carried a seed. A Posts list the reader paged is theirs: it
 *   keeps its pages, and the feed's new-posts pill brings newer ones.
 * So Back never leaves old rows on screen as current, and no list is read twice for one return.
 */
export function followSeeds(client: QueryClient, state: DehydratedState | null, renderedAt: number, nowMs: number, reopened?: ReopenedList): void {
  const shown = reopened?.shown ?? null;
  // Posts is one key for both trees: then there is no other tree's copy to drop.
  const hidden = reopened?.hidden && !sameKey(reopened.hidden, shown) ? reopened.hidden : null;
  const done = state ? followSeedPages(client, state, renderedAt, nowMs, hidden) : new Set<string>();
  if (hidden && !done.has(hashKey(hidden))) dropOldUnobserved(client, hidden, nowMs);
  if (shown && !done.has(hashKey(shown))) readAgainIfOld(client, shown, nowMs);
}

const sameKey = (a: QueryKey, b: QueryKey | null): boolean => b !== null && hashKey(a) === hashKey(b);
const isOld = (at: number, nowMs: number): boolean => nowMs - at > SEED_REPLAY_MS;

function canAdoptTrendingSeed(held: unknown, seed: unknown): boolean {
  const current = trendingCut.safeParse(held);
  if (!current.success) return true;
  const next = trendingCut.safeParse(seed);
  // The document can be newer than the browser read while carrying an older source cut.
  return next.success && next.data.clock_ms >= current.data.clock_ms &&
    next.data.as_of.checkpoint >= current.data.as_of.checkpoint;
}

/** Fill missing pages and merge fresh Trending seed rows before the visible observer can fetch. */
export function prepareSeedPages(client: QueryClient, state: DehydratedState, renderedAt: number, nowMs: number): void {
  fillSeeds(client, state, "effect");
  if (isOld(renderedAt, nowMs)) return;
  for (const seed of state.queries) {
    const held = client.getQueryState(seed.queryKey);
    if (seed.queryHash !== POSTS_HASH && held && held.dataUpdatedAt < seed.state.dataUpdatedAt &&
      canAdoptTrendingSeed(held.data, seed.state.data)) {
      client.setQueryData(seed.queryKey, seed.state.data, { updatedAt: seed.state.dataUpdatedAt });
    }
  }
}

/** The seed rules; returns the lists they already read again or dropped. */
function followSeedPages(client: QueryClient, state: DehydratedState, renderedAt: number, nowMs: number, hidden: QueryKey | null): Set<string> {
  prepareSeedPages(client, state, renderedAt, nowMs);
  const done = new Set<string>();
  if (!isOld(renderedAt, nowMs)) return done;
  for (const seed of state.queries) {
    const cached = client.getQueryCache().find({ queryKey: seed.queryKey, exact: true });
    if (!cached) continue;
    const before = cached.state;
    const at = before.dataUpdatedAt;
    const pageRows = seed.queryHash === POSTS_HASH ? at === seed.state.dataUpdatedAt : at <= renderedAt;
    if (!pageRows) continue;
    done.add(seed.queryHash);
    if (hidden && sameKey(hidden, seed.queryKey)) {
      if (!marketReadCoolingDown(cached, nowMs)) client.removeQueries({ queryKey: seed.queryKey, exact: true });
    } else {
      reread(client, seed.queryKey, before.dataUpdatedAt, before.dataUpdatedAt === seed.state.dataUpdatedAt);
    }
  }
  return done;
}

/** The other tree's old copy, unobserved after a return: dropped, so a later resize reads it. */
function dropOldUnobserved(client: QueryClient, queryKey: QueryKey, nowMs: number): void {
  const query = client.getQueryCache().find({ queryKey, exact: true });
  if (query && !query.isActive() && isOld(query.state.dataUpdatedAt, nowMs) && !marketReadCoolingDown(query, nowMs)) {
    client.getQueryCache().remove(query);
  }
}

/** The reopened list on screen, holding one old page: read again. A Posts list the reader paged stays theirs. */
function readAgainIfOld(client: QueryClient, queryKey: QueryKey, nowMs: number): void {
  const held = client.getQueryState(queryKey);
  if (held?.data === undefined || !isOld(held.dataUpdatedAt, nowMs)) return;
  const pages = (held.data as { pages?: readonly unknown[] }).pages?.length ?? 1;
  if (pages <= 1) reread(client, queryKey, held.dataUpdatedAt, false);
}

/**
 * One read of a list with its own options, for rows `heldAt` old. Not `refetchQueries`: it skips a
 * Posts observer with `staleTime: "static"`. The rows stay on screen
 * while they refresh, so nothing on Home empties or moves on the way back. For a list still holding
 * those rows when the read settles:
 * - the read was cancelled because the list left the screen (TanStack aborts it and puts the rows
 *   back): off screen, the list is dropped (this query only, never one a new mount built under the
 *   same key), so its next mount reads it as a first visit does; back on screen already, it is read
 *   again. Otherwise `staleTime: "static"` would show the old rows as current on the next mount. On
 *   desktop the Home search observes the Posts key all the time (`use-home-search.ts`, disabled until
 *   searched), so leaving the Posts tab there never cancels the read; on phone nothing else observes
 *   it. Removing that search read changes nothing here.
 * - the read failed and the rows are only a replayed seed (`seedOnly`): the seed is dropped, so the
 *   list shows its own error and retry, as a first visit does. Rows the browser read itself, or wrote
 *   during the read, stay, as after any failed refresh.
 */
function reread(client: QueryClient, queryKey: QueryKey, heldAt: number, seedOnly: boolean): void {
  const query = client.getQueryCache().find({ queryKey, exact: true });
  if (query && query.queryHash !== POSTS_HASH && marketReadCoolingDown(query, Date.now())) return;
  if (!query?.isActive()) {
    client.removeQueries({ queryKey, exact: true });
    return;
  }
  const unchanged = () => query.state.dataUpdatedAt === heldAt;
  // A cancelled read, for a list still holding its rows and still this query in the cache (a list
  // removed meanwhile, and maybe built again under the same key by a new mount, is not ours): read
  // again, which drops the list instead when nothing on screen reads it.
  const cancelled = () => {
    if (!unchanged() || client.getQueryCache().find({ queryKey, exact: true }) !== query) return;
    reread(client, queryKey, heldAt, seedOnly);
  };
  const readsBefore = query.state.dataUpdateCount;
  void query.fetch().then(
    // A reverted read resolves with the cached rows if this call started it.
    // A successful read increments the count even if it lands in the same millisecond.
    () => { if (query.state.dataUpdateCount === readsBefore) cancelled(); },
    (error: unknown) => {
      // A read this call joined rather than started rejects when it is cancelled instead.
      if (isCancelledError(error)) {
        cancelled();
        return;
      }
      // Every failure the app can produce dispatches "error" before it rethrows. The one hole: a
      // plain `refetch()` (cancelRefetch) on a seeded list could land a failure with status still
      // "success". Today the only such callers are the lists' Retry controls, which render only
      // when the list has no data, so the seed can never be under them.
      if (seedOnly && query.state.status === "error" && unchanged()) query.setState({ data: undefined, dataUpdatedAt: 0 });
    },
  );
}

/**
 * Trending's first read on each tree: the phone's ten rows and the desktop's first Show more step.
 * The server reads the longer and gives each tree its own first page from it.
 */
const TRENDING_FIRST_ROWS = [HOME_PAGE_DEFAULT, SHOW_MORE.trending.first] as const;

/** The Trending read the server makes for Home reopened on Trending. Movers and Most holders rank a whole page in the browser, on both trees. */
export function trendingSeedQuery(window: TrendingWindow, sort: string): HomeQuery {
  return trendingQuery(window, sort, rankedListOf(sort) ? HOME_PAGE_MAX : Math.max(...TRENDING_FIRST_ROWS));
}

/** `discoverQuery(query, true)`'s cache key (a test pins the two together). */
function discoverKey(query: HomeQuery) {
  return queryKeys.home.discover(withHomeDiscoverDetails(socialHomePath(query)));
}

export const topTenQuery = () => trendingQuery("24h", "trending", HOME_PAGE_DEFAULT);

export type HomeSeeds = Readonly<{
  trending: Readonly<{ query: HomeQuery; page: HomeCoinsPage }> | null;
  posts: SocialFeedPage | null;
}>;

/**
 * What the server read for the tab Home reopens on, as the browser's own reads cache it, for
 * `useHomeSeeds`. That tab then paints its rows in the first frame instead of "Loading"
 * (`fillSeeds`), and a return to Home brings older cached Trending rows up to the newer read
 * (`followSeeds`). Trending gets each tree's first page: the phone's ten rows and the desktop's
 * twelve, each with the coins its browser read leaves out dropped from its own rows (`cleanTrending`); the phone
 * keeps the total and no cursor (Trending grows by rows, never by cursor). Null when nothing was read.
 */
export function homeSeedState(seeds: HomeSeeds, updatedAt: number): DehydratedState | null {
  if (!seeds.trending && !seeds.posts) return null;
  const client = new QueryClient();
  if (seeds.trending) {
    const { query, page } = seeds.trending;
    for (const limit of query.limit === HOME_PAGE_MAX ? [HOME_PAGE_MAX] : TRENDING_FIRST_ROWS) {
      if (limit > query.limit) continue;
      const first = limit === query.limit ? page : {
        ...page,
        coins: page.coins.slice(0, limit),
        pages: Math.max(1, Math.ceil(page.total / limit)),
        next_cursor: null,
      };
      client.setQueryData(discoverKey({ ...query, limit }), cleanTrending(first), { updatedAt });
    }
  }
  if (seeds.posts) client.setQueryData(queryKeys.feed.list(HOME_FEED_ENDPOINT), feedFirstPage(seeds.posts), { updatedAt });
  return dehydrate(client);
}
