import { dehydrate, hashKey, hydrate, isCancelledError, QueryClient, type DehydratedState } from "@tanstack/react-query";
import { HOME_PAGE_DEFAULT, socialHomePath, withHomeDiscoverDetails, type HomeCoinsPage, type HomeQuery } from "@blast/core/modules/social/contracts/home.ts";
import type { SocialFeedPage } from "@blast/core/web/contracts/feed.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { withoutTestCoins } from "#web/lib/test-launches.ts";

import { feedFirstPage, HOME_FEED_ENDPOINT } from "../feed-client";
import { SHOW_MORE } from "./desktop/desktop-home-model";
import type { TrendingWindow } from "./app-home-model";
import { trendingQuery } from "./phone-home-model";

/**
 * How long Home's first byte waits for a first-paint read. Ours, and not measured: a read past it paints
 * the tab's own loading, as before the server read it, where the relay alone would wait for the read's
 * work budget plus 5 s.
 */
export const SEED_BUDGET_MS = 1_000;

/**
 * How old a page is at mount when it is a replay from the router cache (browser Back) rather than one
 * just served. Ours, and not measured: Next keeps a dynamic page 30 s, and a page just served mounts
 * within a few seconds of its read. Page age and "older than the seed" compare the server's clock with
 * the browser's, so a device clock off by more than this is a known limit: ahead, every page counts
 * as replayed and is read once more; behind, a replay is not noticed and a seed can lay older rows
 * over the browser's own read, until the list's next live refresh.
 */
export const SEED_REPLAY_MS = 60_000;

const POSTS_HASH = hashKey(queryKeys.feed.list(HOME_FEED_ENDPOINT));

type SeedEntry = DehydratedState["queries"][number];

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

/**
 * After mount, what the seeds do to lists the cache held:
 * - a Trending page older than the seed takes it through `setQueryData`, so the list's own merge
 *   keeps a figure the newer read lacks; never from a replayed page, whose seed is old itself;
 * - Posts is never replaced, so a reader's loaded pages and place stay;
 * - on a replayed page, a list whose rows are the page's own (or older, for Trending) is read again
 *   once if it is on screen, and dropped if not, so its next mount reads it: Back never leaves old
 *   rows on screen as current.
 */
export function followSeeds(client: QueryClient, state: DehydratedState, renderedAt: number, nowMs: number): void {
  fillSeeds(client, state, "effect");
  const replayed = nowMs - renderedAt > SEED_REPLAY_MS;
  for (const seed of state.queries) {
    const posts = seed.queryHash === POSTS_HASH;
    const before = client.getQueryState(seed.queryKey);
    if (!before) continue;
    if (!posts && !replayed && before.dataUpdatedAt < seed.state.dataUpdatedAt) {
      client.setQueryData(seed.queryKey, seed.state.data, { updatedAt: seed.state.dataUpdatedAt });
    }
    const at = client.getQueryState(seed.queryKey)?.dataUpdatedAt ?? 0;
    const pageRows = posts ? at === seed.state.dataUpdatedAt : at <= renderedAt;
    if (replayed && pageRows) reread(client, seed, before.dataUpdatedAt === seed.state.dataUpdatedAt);
  }
}

/**
 * One read of a seeded list with its own options. Not `refetchQueries`: it skips a query whose
 * observer has `staleTime: "static"`, which both seeded lists use. The rows stay on screen while
 * they refresh, so nothing on Home empties or moves on the way back. For a list that still holds
 * only the replayed seed when the read settles:
 * - the read failed: the seed is dropped, so the list shows its own error and retry, as a first
 *   visit does;
 * - the read was cancelled because the list left the screen (TanStack aborts it and puts the seed
 *   back): off screen, the list is dropped (this query only, never one a new mount built under the
 *   same key), so its next mount reads it as a first visit does; back on screen already, it is read
 *   again. Otherwise `staleTime: "static"` would show the seed as
 *   current on the next mount. On desktop the Home search observes the Posts key all the time
 *   (`use-home-search.ts`, disabled until searched), so leaving the Posts tab there never cancels
 *   the read; on phone nothing else observes it. Removing that search read changes nothing here.
 * Rows the browser read itself, or wrote during the read, stay, as after any failed refresh.
 */
function reread(client: QueryClient, seed: SeedEntry, seedOnly: boolean): void {
  const query = client.getQueryCache().find({ queryKey: seed.queryKey, exact: true });
  if (!query?.isActive()) {
    client.removeQueries({ queryKey: seed.queryKey, exact: true });
    return;
  }
  const stillSeed = () => seedOnly && query.state.dataUpdatedAt === seed.state.dataUpdatedAt;
  // A cancelled read, for a list still holding the seed and still this query in the cache (a list
  // removed meanwhile, and maybe built again under the same key by a new mount, is not ours).
  const cancelled = () => {
    if (!stillSeed() || client.getQueryCache().find({ queryKey: seed.queryKey, exact: true }) !== query) return;
    if (query.getObserversCount() === 0) client.getQueryCache().remove(query);
    else reread(client, seed, seedOnly);
  };
  void query.fetch().then(
    // A read that lands always moves `dataUpdatedAt`; the read this call started resolves with the
    // seed when it was cancelled.
    cancelled,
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
      if (query.state.status === "error" && stillSeed()) query.setState({ data: undefined, dataUpdatedAt: 0 });
    },
  );
}

/**
 * Trending's first read on each tree: the phone's ten rows and the desktop's first Show more step.
 * The server reads the longer and gives each tree its own first page from it.
 */
const TRENDING_FIRST_ROWS = [HOME_PAGE_DEFAULT, SHOW_MORE.trending.first] as const;

/** The Trending read the server makes for Home reopened on Trending. */
export function trendingSeedQuery(window: TrendingWindow, sort: string): HomeQuery {
  return trendingQuery(window, sort, Math.max(...TRENDING_FIRST_ROWS));
}

/** `discoverQuery(query, true)`'s cache key (a test pins the two together). */
function discoverKey(query: HomeQuery) {
  return queryKeys.home.discover(withHomeDiscoverDetails(socialHomePath(query)));
}

export type HomeSeeds = Readonly<{
  trending: Readonly<{ query: HomeQuery; page: HomeCoinsPage }> | null;
  posts: SocialFeedPage | null;
}>;

/**
 * What the server read for the tab Home reopens on, as the browser's own reads cache it, for
 * `useHomeSeeds`. That tab then paints its rows in the first frame instead of "Loading"
 * (`fillSeeds`), and a return to Home brings older cached Trending rows up to the newer read
 * (`followSeeds`). Trending gets each tree's first page: the phone's ten rows and the desktop's
 * twelve, each with test coins dropped from its own rows as its browser read drops them; the phone
 * keeps the total and no cursor (Trending grows by rows, never by cursor). Null when nothing was read.
 */
export function homeSeedState(seeds: HomeSeeds, updatedAt: number): DehydratedState | null {
  if (!seeds.trending && !seeds.posts) return null;
  const client = new QueryClient();
  if (seeds.trending) {
    const { query, page } = seeds.trending;
    for (const limit of TRENDING_FIRST_ROWS) {
      if (limit > query.limit) continue;
      const first = limit === query.limit ? page : {
        ...page,
        coins: page.coins.slice(0, limit),
        pages: Math.max(1, Math.ceil(page.total / limit)),
        next_cursor: null,
      };
      client.setQueryData(discoverKey({ ...query, limit }), withoutTestCoins(first), { updatedAt });
    }
  }
  if (seeds.posts) client.setQueryData(queryKeys.feed.list(HOME_FEED_ENDPOINT), feedFirstPage(seeds.posts), { updatedAt });
  return dehydrate(client);
}
