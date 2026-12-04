import { dehydrate, QueryClient, type DehydratedState } from "@tanstack/react-query";
import { HOME_PAGE_DEFAULT, socialHomePath, withHomeDiscoverDetails, type HomeCoinsPage, type HomeQuery } from "@blast/core/modules/social/contracts/home.ts";
import type { SocialFeedPage } from "@blast/core/web/contracts/feed.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { withoutTestCoins } from "#web/lib/test-launches.ts";

import { feedFirstPage, HOME_FEED_ENDPOINT } from "../feed-client";
import { SHOW_MORE } from "./desktop/desktop-home-model";
import type { TrendingWindow } from "./app-home-model";
import { trendingQuery } from "./phone-home-model";

/**
 * How long Home's first byte waits for a first-paint read. This limit is ours: a read past it paints the
 * tab's own loading, as before the server read it, where the relay alone would wait for the read's
 * work budget plus 5 s.
 */
export const SEED_BUDGET_MS = 1_000;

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
 * `HydrationBoundary`. That tab then paints its rows in the first frame instead of "Loading", and a
 * return to Home replaces older cached rows with the newer read (hydration keeps the newer of the
 * two by `updatedAt`). Trending gets each tree's first page: the phone's ten rows and the desktop's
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
