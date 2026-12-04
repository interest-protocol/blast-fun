"use client";

import { createContext, useContext } from "react";
import { socialHomePath, type HomeCoinsPage, type HomeQuery } from "@blast/core/modules/social/contracts/home.ts";
import type { SocialFeedPage } from "@blast/core/web/contracts/feed.ts";

import { feedFirstPage, type FeedPages } from "../feed-query";

/**
 * What the server read for the tab Home reopens on, so that tab paints its rows in the first frame
 * instead of "Loading". Launches has its own seed (the board); Following has none, because it is the
 * viewer's own list and the server cannot see a sign-in kept in the browser.
 */
export type HomeSeeds = Readonly<{
  /** When the server read them, on the server's clock. */
  at: number;
  /** Trending's first page, read for `query` (the desktop's first page, the longer of the two trees'). */
  trending: Readonly<{ query: HomeQuery; page: HomeCoinsPage }> | null;
  /** Posts' first page of the main feed. */
  posts: SocialFeedPage | null;
}>;

export const NO_SEEDS: HomeSeeds = { at: 0, trending: null, posts: null };

/**
 * How old a seed may be when its tab first mounts. A tab opened later, or one whose read the cache
 * has dropped, reads fresh rather than paint the page load's numbers.
 */
export const SEED_FRESH_MS = 60_000;

function fresh(seeds: HomeSeeds, nowMs: number): boolean {
  return nowMs - seeds.at < SEED_FRESH_MS;
}

/**
 * Trending's seed for `query`, or undefined when the server read another timeframe or order, or a
 * shorter page. For a shorter query (the phone's ten rows) it keeps the first rows and the total;
 * Trending grows by rows, never by cursor, so the cursor is dropped.
 */
export function trendingSeed(seeds: HomeSeeds, query: HomeQuery, nowMs: number): HomeCoinsPage | undefined {
  const seed = seeds.trending;
  if (!seed || !fresh(seeds, nowMs) || query.limit > seed.query.limit) return undefined;
  // The same read but for its length: the request paths match once the lengths do.
  if (socialHomePath({ ...query, limit: seed.query.limit }) !== socialHomePath(seed.query)) return undefined;
  if (query.limit === seed.query.limit) return seed.page;
  return {
    ...seed.page,
    coins: seed.page.coins.slice(0, query.limit),
    pages: Math.max(1, Math.ceil(seed.page.total / query.limit)),
    next_cursor: null,
  };
}

/** Posts' seed, or undefined once it is too old. */
export function postsSeed(seeds: HomeSeeds, nowMs: number): SocialFeedPage | undefined {
  return seeds.posts && fresh(seeds, nowMs) ? seeds.posts : undefined;
}

/** Trending's `initialData` for `query`: the seed, its age checked when the cache first asks. */
export function trendingSeedOptions(seeds: HomeSeeds, query: HomeQuery) {
  return { initialData: () => trendingSeed(seeds, query, Date.now()), initialDataUpdatedAt: seeds.at };
}

/** Posts' `initialData`: the seed as the feed's first page, its age checked when the cache first asks. */
export function postsSeedOptions(seeds: HomeSeeds) {
  return {
    initialData: (): FeedPages | undefined => {
      const page = postsSeed(seeds, Date.now());
      return page && feedFirstPage(page);
    },
    initialDataUpdatedAt: seeds.at,
  };
}

export const HomeSeedsContext = createContext<HomeSeeds>(NO_SEEDS);

export function useHomeSeeds(): HomeSeeds {
  return useContext(HomeSeedsContext);
}
