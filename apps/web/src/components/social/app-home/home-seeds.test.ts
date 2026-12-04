import assert from "node:assert/strict";
import test from "node:test";

import { hydrate, QueryClient, type DehydratedState } from "@tanstack/react-query";
import { HOME_PAGE_DEFAULT, type HomeCoinsPage } from "@blast/core/modules/social/contracts/home.ts";
import type { SocialFeedPage } from "@blast/core/web/contracts/feed.ts";
import { CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/web/contracts/create.ts";

import { discoverQuery } from "../coin-home/home-client.ts";
import { HOME_FEED_ENDPOINT } from "../feed-client.ts";
import { feedQuery } from "../feed-query.ts";
import { shownRows } from "./desktop/desktop-home-model.ts";
import { homeSeedState, trendingSeedQuery } from "./home-seeds.ts";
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

test("a newer server read replaces older cached rows when Home is visited again", () => {
  const query = trendingSeedQuery("24h", "volume");
  const client = hydrated({ trending: { query, page: page([coin(1)]) }, posts: null }, AT);
  hydrate(client, seedState({ trending: { query, page: page([coin(2)]) }, posts: null }, AT + 60_000));
  const key = discoverQuery(trendingQuery("24h", "volume", HOME_PAGE_DEFAULT), true).queryKey;
  assert.equal(client.getQueryData<HomeCoinsPage>(key)?.coins[0]?.coin_type, "0x2::c::C");
  // An older one (a page replayed from the router cache) does not.
  hydrate(client, seedState({ trending: { query, page: page([coin(3)]) }, posts: null }, AT));
  assert.equal(client.getQueryData<HomeCoinsPage>(key)?.coins[0]?.coin_type, "0x2::c::C");
});
