import assert from "node:assert/strict";
import test from "node:test";

import { hydrate, InfiniteQueryObserver, QueryClient, QueryObserver, type DehydratedState, type QueryKey } from "@tanstack/react-query";
import { HOME_PAGE_DEFAULT, type HomeCoinsPage } from "@blast/core/modules/social/contracts/home.ts";
import type { SocialFeedPage } from "@blast/core/web/contracts/feed.ts";
import { CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/web/contracts/create.ts";

import { discoverQuery } from "../coin-home/home-client.ts";
import { HOME_FEED_ENDPOINT } from "../feed-client.ts";
import { feedQuery } from "../feed-query.ts";
import { shownRows } from "./desktop/desktop-home-model.ts";
import { fillSeeds, followSeeds, homeSeedState, SEED_REPLAY_MS, trendingSeedQuery } from "./home-seeds.ts";
import { trendingQuery } from "./phone-home-model.ts";

const AT = 1_800_000_000_000;
const SUI = "0x2::sui::SUI";

function coin(index: number, quote = SUI) {
  return { coin_type: `0x${index}::c::C`, quote: { type: quote } };
}

function page(coins: readonly ReturnType<typeof coin>[], total = 40): HomeCoinsPage {
  return { coins, total, page: 1, pages: 4, next_cursor: "next" } as unknown as HomeCoinsPage;
}

/** The server's seeds, which these tests always have. */
function seedState(...args: Parameters<typeof homeSeedState>): DehydratedState {
  const state = homeSeedState(...args);
  assert.ok(state, "something to hydrate");
  return state;
}

/** The browser's cache after hydrating the server's seeds. */
function hydrated(...args: Parameters<typeof homeSeedState>): QueryClient {
  const client = new QueryClient();
  hydrate(client, seedState(...args));
  return client;
}

test("the server's Trending read is each tree's first page, under the key its own read uses", () => {
  const server = trendingSeedQuery("24h", "volume");
  const client = hydrated({ trending: { query: server, page: page(Array.from({ length: 12 }, (_, index) => coin(index))) }, posts: null }, AT);
  // Desktop: its first Show more step, the whole page.
  const desktop = client.getQueryData<HomeCoinsPage>(discoverQuery(trendingQuery("24h", "volume", shownRows("trending", 0)), true).queryKey);
  assert.equal(desktop?.coins.length, 12);
  // Phone: its first ten rows, the total kept, no cursor past them.
  const phoneKey = discoverQuery(trendingQuery("24h", "volume", HOME_PAGE_DEFAULT), true).queryKey;
  const phone = client.getQueryData<HomeCoinsPage>(phoneKey);
  assert.deepEqual(phone?.coins.map((row) => row.coin_type), Array.from({ length: 10 }, (_, index) => `0x${index}::c::C`));
  assert.equal(phone?.total, 40);
  assert.equal(phone?.next_cursor, null);
  assert.equal(client.getQueryState(phoneKey)?.dataUpdatedAt, AT);
  // Another timeframe or order is not seeded.
  assert.equal(client.getQueryData(discoverQuery(trendingQuery("1h", "volume", HOME_PAGE_DEFAULT), true).queryKey), undefined);
});

test("each tree drops test coins from its own rows, as its browser read does", () => {
  // A test coin at row 11 is past the phone's ten rows: only the desktop drops it.
  const rows = Array.from({ length: 12 }, (_, index) => coin(index, index === 10 ? CREATE_TEST_SUI_QUOTE_TYPE : SUI));
  const client = hydrated({ trending: { query: trendingSeedQuery("1h", "trending"), page: page(rows) }, posts: null }, AT);
  const of = (limit: number) => client.getQueryData<HomeCoinsPage>(discoverQuery(trendingQuery("1h", "trending", limit), true).queryKey);
  assert.equal(of(HOME_PAGE_DEFAULT)?.coins.length, 10);
  assert.equal(of(shownRows("trending", 0))?.coins.length, 11);
});

test("Posts is seeded as the feed's first page; nothing read seeds nothing", () => {
  const posts = { items: [], next_cursor: null } as unknown as SocialFeedPage;
  const client = hydrated({ trending: null, posts }, AT);
  const key = feedQuery(HOME_FEED_ENDPOINT, null).queryKey;
  assert.deepEqual(client.getQueryData(key), { pages: [{ page: posts, answered: 0 }], pageParams: [null] });
  assert.equal(homeSeedState({ trending: null, posts: null }, AT), null);
});

/** A browser cache; `reads` counts every list read its screens send, and `fail` makes them fail. */
function browser(fail = false): { client: QueryClient; reads: unknown[] } {
  const client = new QueryClient();
  const reads: unknown[] = [];
  client.setDefaultOptions({
    queries: {
      retry: false,
      queryFn: async ({ queryKey }) => {
        reads.push(queryKey);
        if (fail) throw new Error("read failed");
        return null;
      },
    },
  });
  return { client, reads };
}

/** A list on screen, read the way Home reads it (`staleTime: "static"`). */
function onScreen(client: QueryClient, queryKey: QueryKey, infinite = false): () => void {
  const observer = infinite
    ? new InfiniteQueryObserver(client, { queryKey, staleTime: "static", initialPageParam: null, getNextPageParam: () => undefined })
    : new QueryObserver(client, { queryKey, staleTime: "static" });
  return observer.subscribe(() => undefined);
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

const POSTS_KEY = feedQuery(HOME_FEED_ENDPOINT, null).queryKey;

function posts(id: string): SocialFeedPage {
  return { items: [{ id }], next_cursor: null } as unknown as SocialFeedPage;
}

test("a return to Home brings older Trending rows up to the newer server read, never back", async () => {
  const query = trendingSeedQuery("24h", "volume");
  const key = discoverQuery(trendingQuery("24h", "volume", HOME_PAGE_DEFAULT), true).queryKey;
  const { client, reads } = browser();
  const row = () => client.getQueryData<HomeCoinsPage>(key)?.coins[0]?.coin_type;
  fillSeeds(client, seedState({ trending: { query, page: page([coin(1)]) }, posts: null }, AT), "render");
  onScreen(client, key);
  assert.equal(row(), "0x1::c::C");
  // The cache holds the list, so the newer seed waits for mount, then lands through setQueryData.
  const newer = seedState({ trending: { query, page: page([coin(2)]) }, posts: null }, AT + 60_000);
  fillSeeds(client, newer, "render");
  assert.equal(row(), "0x1::c::C");
  followSeeds(client, newer, AT + 60_000, AT + 61_000);
  assert.equal(row(), "0x2::c::C");
  assert.equal(client.getQueryState(key)?.dataUpdatedAt, AT + 60_000);
  // A replayed older page keeps the newer rows and reads nothing: they postdate it.
  followSeeds(client, seedState({ trending: { query, page: page([coin(3)]) }, posts: null }, AT), AT, AT + 120_000);
  await settled();
  assert.equal(row(), "0x2::c::C");
  assert.deepEqual(reads, []);
});

test("a return to Home keeps a reader's loaded Posts pages and place", async () => {
  const { client, reads } = browser();
  const reading = { pages: [{ page: posts("a"), answered: 0 }, { page: posts("b"), answered: 0 }, { page: posts("c"), answered: 0 }], pageParams: [null, "b", "c"] };
  client.setQueryData(POSTS_KEY, reading, { updatedAt: AT });
  onScreen(client, POSTS_KEY, true);
  const seed = seedState({ trending: null, posts: posts("new") }, AT + 60_000);
  fillSeeds(client, seed, "render");
  followSeeds(client, seed, AT + 60_000, AT + 61_000);
  assert.equal(client.getQueryData(POSTS_KEY), reading);
  // Replayed later, the reader's own pages are still theirs: not replaced, not read again.
  followSeeds(client, seed, AT + 60_000, AT + 60_000 + SEED_REPLAY_MS + 1);
  await settled();
  assert.equal(client.getQueryData(POSTS_KEY), reading);
  assert.deepEqual(reads, []);
});

test("a replayed page reads the lists on screen again once and drops the rest; a page just served does neither", async () => {
  const { client, reads } = browser();
  const query = trendingSeedQuery("24h", "volume");
  const phoneKey = discoverQuery(trendingQuery("24h", "volume", HOME_PAGE_DEFAULT), true).queryKey;
  const desktopKey = discoverQuery(trendingQuery("24h", "volume", shownRows("trending", 0)), true).queryKey;
  const seed = seedState({ trending: { query, page: page([coin(1)]) }, posts: posts("a") }, AT);
  fillSeeds(client, seed, "render");
  // A phone on Trending: its ten rows and Posts are on screen; the desktop's twelve are not.
  onScreen(client, phoneKey);
  onScreen(client, POSTS_KEY, true);
  followSeeds(client, seed, AT, AT + 5_000);
  await settled();
  assert.deepEqual(reads, []);
  assert.notEqual(client.getQueryData(desktopKey), undefined);

  followSeeds(client, seed, AT, AT + SEED_REPLAY_MS + 1);
  await settled();
  assert.deepEqual(reads.map((key) => JSON.stringify(key)).sort(), [phoneKey, POSTS_KEY].map((key) => JSON.stringify(key)).sort());
  assert.equal(client.getQueryData(desktopKey), undefined, "the desktop's old rows are gone, so its next mount reads them");
});

test("a replayed seed stays on screen while it is read again, never empty, and the fresh rows replace it", async () => {
  const client = new QueryClient();
  const reads: unknown[] = [];
  client.setDefaultOptions({ queries: { retry: false, queryFn: async ({ queryKey }) => { reads.push(queryKey); return posts("new"); } } });
  const seed = seedState({ trending: null, posts: posts("old") }, AT);
  fillSeeds(client, seed, "render");
  const shown: unknown[] = [];
  new InfiniteQueryObserver(client, { queryKey: POSTS_KEY, staleTime: "static", initialPageParam: null, getNextPageParam: () => undefined })
    .subscribe((result) => shown.push(result.data));
  // A second run while the read is in flight (StrictMode's doubled effect, with the list still on screen) joins it.
  followSeeds(client, seed, AT, AT + SEED_REPLAY_MS + 1);
  followSeeds(client, seed, AT, AT + SEED_REPLAY_MS + 1);
  await settled();
  assert.equal(reads.length, 1);
  assert.ok(shown.length > 0 && shown.every((data) => data !== undefined), "Posts never empties on the way back");
  assert.deepEqual(client.getQueryData<{ pages: SocialFeedPage[] }>(POSTS_KEY)?.pages, [posts("new")]);
});

test("a replayed seed whose re-read fails shows the list's own error, not its old rows; the browser's own rows stay", async () => {
  const { client } = browser(true);
  const phoneKey = discoverQuery(trendingQuery("24h", "volume", HOME_PAGE_DEFAULT), true).queryKey;
  // Posts held only the replayed seed; Trending held rows the browser read itself before the page.
  client.setQueryData(phoneKey, page([coin(9)]), { updatedAt: AT - 1_000 });
  const seed = seedState({ trending: { query: trendingSeedQuery("24h", "volume"), page: page([coin(1)]) }, posts: posts("old") }, AT);
  fillSeeds(client, seed, "render");
  onScreen(client, phoneKey);
  onScreen(client, POSTS_KEY, true);
  followSeeds(client, seed, AT, AT + SEED_REPLAY_MS + 1);
  await settled();
  const postsState = client.getQueryState(POSTS_KEY);
  assert.equal(postsState?.status, "error");
  assert.equal(postsState?.data, undefined, "no old posts shown as current");
  // Trending keeps the rows the browser read itself: the replayed seed never replaces them, and its refresh failed.
  assert.equal(client.getQueryData<HomeCoinsPage>(phoneKey)?.coins[0]?.coin_type, "0x9::c::C");
});

test("after a failed re-read, Posts' retry reads again; rows written during the read stay", async () => {
  const { client, reads } = browser(true);
  const seed = seedState({ trending: null, posts: posts("old") }, AT);
  fillSeeds(client, seed, "render");
  const observer = new InfiniteQueryObserver(client, { queryKey: POSTS_KEY, staleTime: "static", initialPageParam: null, getNextPageParam: () => undefined });
  observer.subscribe(() => undefined);
  followSeeds(client, seed, AT, AT + SEED_REPLAY_MS + 1);
  await settled();
  assert.equal(observer.getCurrentResult().isError, true);
  await observer.refetch();
  assert.equal(reads.length, 2, "the error's retry sends a read");

  // A write during the read (new posts shown) makes the rows the browser's own: a failed read keeps them.
  const written = browser(true);
  fillSeeds(written.client, seed, "render");
  onScreen(written.client, POSTS_KEY, true);
  followSeeds(written.client, seed, AT, AT + SEED_REPLAY_MS + 1);
  const shownNew = { pages: [{ page: posts("new"), answered: 0 }], pageParams: [null] };
  written.client.setQueryData(POSTS_KEY, shownNew);
  await settled();
  assert.deepEqual(written.client.getQueryData(POSTS_KEY), shownNew);
});

test("render fills only lists the cache never built; mount fills one built without data", () => {
  const { client } = browser();
  client.getQueryCache().build(client, { queryKey: POSTS_KEY });
  const seed = seedState({ trending: null, posts: posts("a") }, AT);
  fillSeeds(client, seed, "render");
  assert.equal(client.getQueryData(POSTS_KEY), undefined);
  followSeeds(client, seed, AT, AT + 1_000);
  assert.deepEqual(client.getQueryData(POSTS_KEY), { pages: [{ page: posts("a"), answered: 0 }], pageParams: [null] });
});
