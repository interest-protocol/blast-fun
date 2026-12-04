import assert from "node:assert/strict";
import test from "node:test";

import { HOME_PAGE_DEFAULT, type HomeCoinsPage } from "@blast/core/modules/social/contracts/home.ts";
import type { SocialFeedPage } from "@blast/core/web/contracts/feed.ts";

import { shownRows, SHOW_MORE } from "./desktop/desktop-home-model.ts";
import { postsSeed, SEED_FRESH_MS, trendingSeed, type HomeSeeds } from "./home-seeds.ts";
import { trendingQuery } from "./phone-home-model.ts";

const AT = 1_800_000_000_000;
const coins = Array.from({ length: SHOW_MORE.trending.first }, (_, index) => ({ coin_type: `0x${index}::c::C` }));
const page = { coins, total: 40, page: 1, pages: 4, next_cursor: "next" } as unknown as HomeCoinsPage;
const posts = { items: [] } as unknown as SocialFeedPage;
// The server's read, exactly as feed/page.tsx makes it.
const serverRead = trendingQuery("24h", "volume", SHOW_MORE.trending.first);
const seeds: HomeSeeds = { at: AT, trending: { query: serverRead, page }, posts };

test("the server's Trending read seeds both trees' first page", () => {
  // Desktop: its first page is the server's read.
  assert.equal(trendingSeed(seeds, trendingQuery("24h", "volume", shownRows("trending", 0)), AT), page);
  // Phone: ten rows of the same read, the total kept, and no cursor past the twelve the server read.
  const phone = trendingSeed(seeds, trendingQuery("24h", "volume", HOME_PAGE_DEFAULT), AT);
  assert.deepEqual(phone?.coins, coins.slice(0, HOME_PAGE_DEFAULT));
  assert.equal(phone?.total, 40);
  assert.equal(phone?.pages, 4);
  assert.equal(phone?.next_cursor, null);
});

test("a Trending seed is skipped for another read, a longer page, or once it is old", () => {
  assert.equal(trendingSeed(seeds, trendingQuery("1h", "volume", HOME_PAGE_DEFAULT), AT), undefined);
  assert.equal(trendingSeed(seeds, trendingQuery("24h", "newest", HOME_PAGE_DEFAULT), AT), undefined);
  assert.equal(trendingSeed(seeds, trendingQuery("24h", "volume", shownRows("trending", 1)), AT), undefined);
  assert.equal(trendingSeed(seeds, serverRead, AT + SEED_FRESH_MS), undefined);
  assert.equal(trendingSeed({ ...seeds, trending: null }, serverRead, AT), undefined);
});

test("a Posts seed holds until it is old", () => {
  assert.equal(postsSeed(seeds, AT + SEED_FRESH_MS - 1), posts);
  assert.equal(postsSeed(seeds, AT + SEED_FRESH_MS), undefined);
  assert.equal(postsSeed({ ...seeds, posts: null }, AT), undefined);
});
