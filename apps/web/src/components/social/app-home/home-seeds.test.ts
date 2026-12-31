import assert from "node:assert/strict";
import test from "node:test";

import { hydrate, QueryClient, QueryObserver, type DehydratedState, type QueryKey } from "@tanstack/react-query";
import { HOME_PAGE_DEFAULT, type HomeCoinsPage } from "@blast/core/modules/social/contracts/home.ts";
import { isLiveTrendingSeed } from "@blast/core/modules/social/contracts/home-trending-seed.ts";
import { CREATE_TEST_SUI_QUOTE_TYPE } from "@blast/core/web/contracts/create.ts";

import { coinsByIdsQuery, discoverQuery } from "../coin-home/home-client.ts";
import { shownRows } from "./desktop/desktop-home-model.ts";
import { fillSeeds, followSeeds, homeSeedState, reopenedListKey, SEED_REPLAY_MS, trendingSeedQuery } from "./home-seeds.ts";
import { trendingQuery } from "./phone-home-model.ts";

const AT = 1_800_000_000_000;
const SUI = "0x2::sui::SUI";

function coin(index: number, quote = SUI, symbol = "C") {
  return { coin_type: `0x${index}::c::C`, symbol, quote: { type: quote } };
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
  const server = trendingSeedQuery("24h", "marketCap");
  const client = hydrated({ query: server, page: page(Array.from({ length: 12 }, (_, index) => coin(index))) }, AT);
  // Desktop: its first Show more step, the whole page.
  const desktop = client.getQueryData<HomeCoinsPage>(discoverQuery(trendingQuery("24h", "marketCap", shownRows("trending", 0)), true).queryKey);
  assert.equal(desktop?.coins.length, 12);
  // Phone: its first ten rows, the total kept, no cursor past them.
  const phoneKey = discoverQuery(trendingQuery("24h", "marketCap", HOME_PAGE_DEFAULT), true).queryKey;
  const phone = client.getQueryData<HomeCoinsPage>(phoneKey);
  assert.deepEqual(phone?.coins.map((row) => row.coin_type), Array.from({ length: 10 }, (_, index) => `0x${index}::c::C`));
  assert.equal(phone?.total, 40);
  assert.equal(phone?.next_cursor, null);
  assert.equal(client.getQueryState(phoneKey)?.dataUpdatedAt, AT);
  // Another timeframe or order is not seeded.
  assert.equal(client.getQueryData(discoverQuery(trendingQuery("1h", "marketCap", HOME_PAGE_DEFAULT), true).queryKey), undefined);
});

test("the 24h trade opt-in has separate phone, desktop and legacy cache entries", () => {
  const request = (limit: number, enabled: boolean) => trendingQuery("24h", "trending", limit, enabled);
  const opted = request(12, true);
  assert.deepEqual(trendingSeedQuery("24h", "trending"), opted);
  const seed = new URL(discoverQuery(opted, true).queryKey[4], "https://dev.blast.fun");
  assert.equal(isLiveTrendingSeed(seed, false, true), false, "never hydrate from the all-market publisher");
  assert.equal(isLiveTrendingSeed(seed), false);
  for (const limit of [10, 12, 20, 22, 50]) {
    const query = trendingQuery("24h", "trending", limit);
    assert.deepEqual(query, request(limit, true));
    const url = new URL(discoverQuery(query, true).queryKey[4], seed);
    assert.equal(isLiveTrendingSeed(url, false, true), false);
    assert.deepEqual(url.searchParams.getAll("community_only"), ["1"]);
    assert.deepEqual(url.searchParams.getAll("hide_zero_trades"), ["1"]);
  }
  const asksFor = { "1m": ["minute_change"], "5m": ["window_open"], "1h": [], "6h": ["window_open"], "24h": [] };
  for (const window of ["1m", "5m", "1h", "6h", "24h"] as const) {
    for (const sort of ["trending", "volume", "newest", "marketCap", "gainers"]) {
      const query = trendingQuery(window, sort, 12);
      const url = new URL(discoverQuery(query, true).queryKey[4], seed);
      assert.equal(url.searchParams.get("community_only"), "1");
      assert.equal(url.searchParams.get("daily_gainers"), window === "24h" && sort === "trending" ? "1" : null);
      assert.deepEqual(["minute_change", "window_open"].filter((name) => url.searchParams.get(name) === "1"), asksFor[window]);
    }
  }
  const rows = Array.from({ length: 12 }, (_, i) => coin(i));
  const client = hydrated({ query: opted, page: page(rows, 14) }, AT);
  for (const limit of [10, 12]) {
    const key = discoverQuery(request(limit, true), true).queryKey;
    assert.match(key[4], /[?&]hide_zero_trades=1(?:&|$)/);
    assert.match(key[4], /[?&]dex_swaps=1(?:&|$)/);
    assert.equal(client.getQueryData<HomeCoinsPage>(key)?.total, 14);
    assert.equal(client.getQueryData<HomeCoinsPage>(key)?.coins.length, limit);
    assert.equal(client.getQueryData(discoverQuery(request(limit, false), true).queryKey), undefined);
  }
  for (const sort of ["marketCap", "newest"]) assert.deepEqual(trendingQuery("24h", sort, 12), trendingQuery("24h", sort, 12, false));
  assert.deepEqual(trendingQuery("1h", "trending", 12), trendingQuery("1h", "trending", 12, false));
  client.clear();
});

test("Trending asks for the last five minutes' volume in every window, and a coin's own read does not", () => {
  for (const window of ["1m", "5m", "1h", "6h", "24h"] as const) {
    assert.match(discoverQuery(trendingQuery(window, "trending", 12), true).queryKey[4], /[?&]recent_volume=1(?:&|$)/, window);
  }
  assert.doesNotMatch(JSON.stringify(coinsByIdsQuery(["0x1::c::C"], "24h", undefined, "row").queryKey), /recent_volume/);
});

test("each tree drops test coins and slurs from its own rows, as its browser read does", () => {
  // A test coin at row 11 is past the phone's ten rows: only the desktop drops it.
  const rows = Array.from({ length: 12 }, (_, index) => coin(index, index === 10 ? CREATE_TEST_SUI_QUOTE_TYPE : SUI));
  const client = hydrated({ query: trendingSeedQuery("1h", "trending"), page: page(rows) }, AT);
  const of = (limit: number) => client.getQueryData<HomeCoinsPage>(discoverQuery(trendingQuery("1h", "trending", limit), true).queryKey);
  assert.equal(of(HOME_PAGE_DEFAULT)?.coins.length, 10);
  assert.equal(of(shownRows("trending", 0))?.coins.length, 11);
  const slur = hydrated({ query: trendingSeedQuery("1h", "trending"), page: page([coin(1), coin(2, SUI, "FAGS")]) }, AT);
  const shown = slur.getQueryData<HomeCoinsPage>(discoverQuery(trendingQuery("1h", "trending", HOME_PAGE_DEFAULT), true).queryKey);
  assert.deepEqual(shown?.coins.map((row) => row.coin_type), ["0x1::c::C"]);
});

/**
 * More reads than any test expects: past it a read never settles, so a re-read loop stops and its test
 * fails on the read count instead of spinning on microtasks (which no test timeout interrupts).
 */
const READ_CAP = 5;
const never = () => new Promise<never>(() => undefined);

/** A browser cache; `reads` counts every list read its screens send, and `fail` makes them fail. */
function browser(fail = false): { client: QueryClient; reads: unknown[] } {
  const client = new QueryClient();
  const reads: unknown[] = [];
  client.setDefaultOptions({
    queries: {
      retry: false,
      queryFn: async ({ queryKey }) => {
        reads.push(queryKey);
        if (reads.length > READ_CAP) return never();
        if (fail) throw new Error("read failed");
        return null;
      },
    },
  });
  return { client, reads };
}

/** A list on screen, read the way Home reads it (`staleTime: "static"`). */
function onScreen(client: QueryClient, queryKey: QueryKey): () => void {
  return new QueryObserver(client, { queryKey, staleTime: "static" }).subscribe(() => undefined);
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Movers: one key for both trees, so these tests watch one list. */
const LIST_QUERY = trendingSeedQuery("24h", "gainers");
const LIST_KEY = discoverQuery(LIST_QUERY, true).queryKey;
const OLD = page([coin(1)]);
const NEW = page([coin(2)]);
const MINE = page([coin(3)]);

test("a return to Home brings older Trending rows up to the newer server read, never back", async () => {
  const query = trendingSeedQuery("24h", "marketCap");
  const key = discoverQuery(trendingQuery("24h", "marketCap", HOME_PAGE_DEFAULT), true).queryKey;
  const { client, reads } = browser();
  const row = () => client.getQueryData<HomeCoinsPage>(key)?.coins[0]?.coin_type;
  fillSeeds(client, seedState({ query, page: page([coin(1)]) }, AT), "render");
  onScreen(client, key);
  assert.equal(row(), "0x1::c::C");
  // The cache holds the list, so the newer seed waits for mount, then lands through setQueryData.
  const newer = seedState({ query, page: page([coin(2)]) }, AT + 60_000);
  fillSeeds(client, newer, "render");
  assert.equal(row(), "0x1::c::C");
  followSeeds(client, newer, AT + 60_000, AT + 61_000);
  assert.equal(row(), "0x2::c::C");
  assert.equal(client.getQueryState(key)?.dataUpdatedAt, AT + 60_000);
  // A replayed older page keeps the newer rows and reads nothing: they postdate it.
  followSeeds(client, seedState({ query, page: page([coin(3)]) }, AT), AT, AT + 120_000);
  await settled();
  assert.equal(row(), "0x2::c::C");
  assert.deepEqual(reads, []);
});

test("a newly served Trending document with an older source cut keeps both browser lists current", () => {
  const query = trendingSeedQuery("24h", "trending");
  const { client } = browser();
  const keys = [HOME_PAGE_DEFAULT, shownRows("trending", 0)].map((limit) =>
    discoverQuery(trendingQuery("24h", "trending", limit), true).queryKey);
  const sourcePage = (index: number, clock: number, checkpoint: number): HomeCoinsPage => ({
    ...page([coin(index)]),
    clock_ms: clock,
    as_of: { timestamp_ms: clock, checkpoint, lag_ms: 0 },
  });
  const current = sourcePage(8, AT + 4_000, 8);
  for (const key of keys) client.setQueryData(key, current, { updatedAt: AT + 5_000 });

  for (const behind of [sourcePage(4, AT + 3_000, 8), sourcePage(4, AT + 4_500, 7)]) {
    const seed = seedState({ query, page: behind }, AT + 6_000);
    followSeeds(client, seed, AT + 6_000, AT + 6_010);
    for (const key of keys) {
      assert.deepEqual(client.getQueryData(key), current);
      assert.equal(client.getQueryState(key)?.dataUpdatedAt, AT + 5_000);
    }
  }
});

test("a replayed page reads the lists on screen again once and drops the rest; a page just served does neither", async () => {
  const { client, reads } = browser();
  const query = trendingSeedQuery("24h", "marketCap");
  const phoneKey = discoverQuery(trendingQuery("24h", "marketCap", HOME_PAGE_DEFAULT), true).queryKey;
  const desktopKey = discoverQuery(trendingQuery("24h", "marketCap", shownRows("trending", 0)), true).queryKey;
  const seed = seedState({ query, page: page([coin(1)]) }, AT);
  fillSeeds(client, seed, "render");
  // A phone on Trending: its ten rows are on screen; the desktop's twelve are not.
  onScreen(client, phoneKey);
  followSeeds(client, seed, AT, AT + 5_000);
  await settled();
  assert.deepEqual(reads, []);
  assert.notEqual(client.getQueryData(desktopKey), undefined);

  followSeeds(client, seed, AT, AT + SEED_REPLAY_MS + 1);
  await settled();
  assert.deepEqual(reads, [phoneKey]);
  assert.equal(client.getQueryData(desktopKey), undefined, "the desktop's old rows are gone, so its next mount reads them");
});

test("a replayed seed stays on screen while it is read again, never empty, and the fresh rows replace it", async () => {
  const client = new QueryClient();
  const reads: unknown[] = [];
  client.setDefaultOptions({
    queries: { retry: false, queryFn: async ({ queryKey }) => { reads.push(queryKey); return reads.length > READ_CAP ? never() : NEW; } },
  });
  const seed = seedState({ query: LIST_QUERY, page: OLD }, AT);
  fillSeeds(client, seed, "render");
  const shown: unknown[] = [];
  listObserver(client).subscribe((result) => shown.push(result.data));
  // The effect running again while the read is in flight, with the list still on screen, joins the read.
  // (React StrictMode unmounts between its two runs; that is the list leaving the screen, tested below.)
  followSeeds(client, seed, AT, AT + SEED_REPLAY_MS + 1);
  followSeeds(client, seed, AT, AT + SEED_REPLAY_MS + 1);
  await settled();
  assert.equal(reads.length, 1);
  assert.ok(shown.length > 0 && shown.every((data) => data !== undefined), "the list never empties on the way back");
  assert.deepEqual(client.getQueryData(LIST_KEY), NEW);
});

test("a replayed seed whose re-read fails shows the list's own error, not its old rows; the browser's own rows stay", async () => {
  const { client } = browser(true);
  const phoneKey = discoverQuery(trendingQuery("24h", "marketCap", HOME_PAGE_DEFAULT), true).queryKey;
  // Movers held only the replayed seed; Trending held rows the browser read itself before the page.
  client.setQueryData(phoneKey, page([coin(9)]), { updatedAt: AT - 1_000 });
  const seeds = [seedState({ query: trendingSeedQuery("24h", "marketCap"), page: OLD }, AT), seedState({ query: LIST_QUERY, page: OLD }, AT)];
  for (const seed of seeds) fillSeeds(client, seed, "render");
  onScreen(client, phoneKey);
  onScreen(client, LIST_KEY);
  for (const seed of seeds) followSeeds(client, seed, AT, AT + SEED_REPLAY_MS + 1);
  await settled();
  const listState = client.getQueryState(LIST_KEY);
  assert.equal(listState?.status, "error");
  assert.equal(listState?.data, undefined, "no old rows shown as current");
  // Trending keeps the rows the browser read itself: the replayed seed never replaces them, and its refresh failed.
  assert.equal(client.getQueryData<HomeCoinsPage>(phoneKey)?.coins[0]?.coin_type, "0x9::c::C");
});

test("after a failed re-read, the list's retry reads again; rows written during the read stay", async () => {
  const { client, reads } = browser(true);
  const seed = seedState({ query: LIST_QUERY, page: OLD }, AT);
  fillSeeds(client, seed, "render");
  const observer = listObserver(client);
  observer.subscribe(() => undefined);
  followSeeds(client, seed, AT, AT + SEED_REPLAY_MS + 1);
  await settled();
  assert.equal(observer.getCurrentResult().isError, true);
  assert.equal(observer.getCurrentResult().data, undefined, "no data, so the list renders its Retry control");
  await observer.refetch();
  assert.equal(reads.length, 2, "the error's retry sends a read");

  // A write during the read (a live refresh) makes the rows the browser's own: a failed read keeps them.
  const written = browser(true);
  fillSeeds(written.client, seed, "render");
  onScreen(written.client, LIST_KEY);
  followSeeds(written.client, seed, AT, AT + SEED_REPLAY_MS + 1);
    written.client.setQueryData(LIST_KEY, NEW);
  await settled();
  assert.deepEqual(written.client.getQueryData(LIST_KEY), NEW);
});

/** A browser whose list reads hang until the list leaves the screen (they honour the abort), or answer `NEW`. */
function hanging(): { client: QueryClient; reads: unknown[]; answer: (now: boolean) => void } {
  const client = new QueryClient();
  const reads: unknown[] = [];
  let answers = false;
  client.setDefaultOptions({
    queries: {
      retry: false,
      queryFn: ({ queryKey, signal }) => {
        reads.push(queryKey);
        if (reads.length > READ_CAP) return never();
        if (answers) return Promise.resolve(NEW);
        return new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))));
      },
    },
  });
  return { client, reads, answer: (now) => { answers = now; } };
}

const listObserver = (client: QueryClient) => new QueryObserver(client, { queryKey: LIST_KEY, staleTime: "static" });

test("a list that leaves the screen during its re-read is read on its next mount, never shown old", async () => {
  // Phone: the trader switches tab mid-read, so the read is aborted and TanStack puts the seed back.
  const off = hanging();
  const seed = seedState({ query: LIST_QUERY, page: OLD }, AT);
  fillSeeds(off.client, seed, "render");
  const leave = listObserver(off.client).subscribe(() => undefined);
  followSeeds(off.client, seed, AT, AT + SEED_REPLAY_MS + 1);
  leave();
  await settled();
  assert.equal(off.client.getQueryState(LIST_KEY), undefined, "the replayed seed is dropped off screen");
  off.answer(true);
  const back = listObserver(off.client);
  back.subscribe(() => undefined);
  await settled();
  assert.equal(off.reads.length, 2, "the next mount reads");
  assert.deepEqual(off.client.getQueryData(LIST_KEY), NEW);

  // Back on the list before the abort settles: the list is on screen again, so it is read again there.
  const quick = hanging();
  fillSeeds(quick.client, seed, "render");
  const first = listObserver(quick.client).subscribe(() => undefined);
  followSeeds(quick.client, seed, AT, AT + SEED_REPLAY_MS + 1);
  first();
  quick.answer(true);
  const shown: unknown[] = [];
  listObserver(quick.client).subscribe((result) => shown.push(result.data));
  await settled();
  await settled();
  assert.equal(quick.reads.length, 2);
  assert.deepEqual(quick.client.getQueryData(LIST_KEY), NEW);
  assert.ok(shown.every((data) => data !== undefined), "never empty on screen");
});

test("a re-read cancelled because its list was removed is not a failure: the rows on screen stay", async () => {
  const { client } = hanging();
  const seed = seedState({ query: LIST_QUERY, page: OLD }, AT);
  fillSeeds(client, seed, "render");
  const observer = listObserver(client);
  observer.subscribe(() => undefined);
  followSeeds(client, seed, AT, AT + SEED_REPLAY_MS + 1);
  client.removeQueries({ queryKey: LIST_KEY, exact: true });
  await settled();
  assert.notEqual(observer.getCurrentResult().data, undefined);
});

test("a cancelled re-read that joined a read already out still drops the list off screen", async () => {
  const { client } = hanging();
  const seed = seedState({ query: LIST_QUERY, page: OLD }, AT);
  fillSeeds(client, seed, "render");
  const leave = listObserver(client).subscribe(() => undefined);
  // A read of the list is already out (its own mount, say): the replay joins it rather than starting one.
  void client.getQueryCache().find({ queryKey: LIST_KEY, exact: true })!.fetch().catch(() => undefined);
  followSeeds(client, seed, AT, AT + SEED_REPLAY_MS + 1);
  leave();
  await settled();
  assert.equal(client.getQueryState(LIST_KEY), undefined);
});

test("a list removed and built again by a new mount during the gap is never removed in its place", async () => {
  const { client, answer } = hanging();
  const seed = seedState({ query: LIST_QUERY, page: OLD }, AT);
  fillSeeds(client, seed, "render");
  const leave = listObserver(client).subscribe(() => undefined);
  followSeeds(client, seed, AT, AT + SEED_REPLAY_MS + 1);
  leave();
  // Before the cancelled read settles, the list is removed and a new mount builds and reads it again.
  client.removeQueries({ queryKey: LIST_KEY, exact: true });
  answer(true);
  const mount = listObserver(client);
  mount.subscribe(() => undefined);
  await settled();
  await settled();
  assert.deepEqual(client.getQueryData(LIST_KEY), NEW, "the new mount's read lands");
});

const LATER = AT + SEED_REPLAY_MS + 1;
const PREFS_TRENDING = { tab: "trending", view: "list", headerSort: null, trendingWindow: "24h", sort: "marketCap" } as const;
const PHONE_TRENDING = discoverQuery(trendingQuery("24h", "marketCap", HOME_PAGE_DEFAULT), true).queryKey;
const DESKTOP_TRENDING = discoverQuery(trendingQuery("24h", "marketCap", shownRows("trending", 0)), true).queryKey;
const listOnScreen = { shown: LIST_KEY, hidden: null };

test("the reopened list's key is the one each tree reads", () => {
  const byVolume = { ...PREFS_TRENDING, sort: "trending", headerSort: "volume" };
  assert.deepEqual(reopenedListKey(byVolume, "desktop"), discoverQuery(trendingQuery("24h", "volume", 12), true).queryKey);
  assert.deepEqual(reopenedListKey(byVolume, "phone"), discoverQuery(trendingQuery("24h", "trending", 10), true).queryKey);
  assert.deepEqual(reopenedListKey(PREFS_TRENDING, "phone"), PHONE_TRENDING);
  assert.deepEqual(reopenedListKey(PREFS_TRENDING, "desktop"), DESKTOP_TRENDING);
  assert.deepEqual(reopenedListKey({ ...PREFS_TRENDING, sort: "gainers" }, "phone"), LIST_KEY);
  assert.equal(reopenedListKey({ ...PREFS_TRENDING, tab: "posts" }, "phone"), null);
  assert.equal(reopenedListKey({ ...PREFS_TRENDING, tab: "launches" }, "desktop"), null);
});

test("a return to Home with no seed reads the reopened list once when its one page is old, rows on screen throughout", async () => {
  const { client, reads } = browser();
  client.setQueryData(LIST_KEY, OLD, { updatedAt: AT });
  const shown: unknown[] = [];
  listObserver(client).subscribe((result) => shown.push(result.data));
  followSeeds(client, null, LATER, LATER, listOnScreen);
  await settled();
  assert.equal(reads.length, 1);
  assert.ok(shown.every((data) => data !== undefined), "never empty");
  assert.notDeepEqual(client.getQueryData(LIST_KEY), OLD, "the fresh read landed");

  // Fresh rows: nothing is read.
  const quiet = browser();
  quiet.client.setQueryData(LIST_KEY, NEW, { updatedAt: LATER - SEED_REPLAY_MS });
  onScreen(quiet.client, LIST_KEY);
  followSeeds(quiet.client, null, LATER, LATER, listOnScreen);
  await settled();
  assert.equal(quiet.reads.length, 0);
});

test("a seeded return whose list is also old is read exactly once, not once per rule", async () => {
  const { client, reads } = browser();
  const seed = seedState({ query: LIST_QUERY, page: OLD }, AT);
  fillSeeds(client, seed, "render");
  onScreen(client, LIST_KEY);
  followSeeds(client, seed, AT, LATER, listOnScreen);
  await settled();
  assert.equal(reads.length, 1);
});

test("before the width is known both Trending trees observe; a phone return reads only the phone's list", async () => {
  // Seeded and replayed: the phone's key is read, the desktop's dropped.
  const seeded = browser();
  const seed = seedState({ query: trendingSeedQuery("24h", "marketCap"), page: page([coin(1)]) }, AT);
  fillSeeds(seeded.client, seed, "render");
  onScreen(seeded.client, PHONE_TRENDING);
  onScreen(seeded.client, DESKTOP_TRENDING);
  const phone = { shown: reopenedListKey(PREFS_TRENDING, "phone"), hidden: reopenedListKey(PREFS_TRENDING, "desktop") };
  followSeeds(seeded.client, seed, AT, LATER, phone);
  await settled();
  assert.deepEqual(seeded.reads, [PHONE_TRENDING]);
  assert.equal(seeded.client.getQueryState(DESKTOP_TRENDING), undefined);

  // No seed, both cached and old: still one read, the phone's.
  const cached = browser();
  cached.client.setQueryData(PHONE_TRENDING, page([coin(2)]), { updatedAt: AT });
  cached.client.setQueryData(DESKTOP_TRENDING, page([coin(2)]), { updatedAt: AT });
  onScreen(cached.client, PHONE_TRENDING);
  onScreen(cached.client, DESKTOP_TRENDING);
  followSeeds(cached.client, null, LATER, LATER, phone);
  await settled();
  assert.deepEqual(cached.reads, [PHONE_TRENDING]);
  assert.notEqual(cached.client.getQueryState(DESKTOP_TRENDING), undefined, "still observed: kept");

  // A soft return mounts one tree: the other tree's old copy is dropped unread, so a resize reads it.
  const soft = browser();
  soft.client.setQueryData(PHONE_TRENDING, page([coin(3)]), { updatedAt: AT });
  soft.client.setQueryData(DESKTOP_TRENDING, page([coin(3)]), { updatedAt: AT });
  onScreen(soft.client, PHONE_TRENDING);
  followSeeds(soft.client, null, LATER, LATER, phone);
  await settled();
  assert.deepEqual(soft.reads, [PHONE_TRENDING]);
  assert.equal(soft.client.getQueryState(DESKTOP_TRENDING), undefined);
});

test("an old list read again on return keeps the browser's rows if the read fails, and is dropped if it leaves the screen", async () => {
  const failing = browser(true);
  failing.client.setQueryData(LIST_KEY, MINE, { updatedAt: AT });
  onScreen(failing.client, LIST_KEY);
  followSeeds(failing.client, null, LATER, LATER, listOnScreen);
  await settled();
  assert.deepEqual(failing.client.getQueryData(LIST_KEY), MINE, "the browser's own rows stay, as after any failed refresh");

  const leaving = hanging();
  leaving.client.setQueryData(LIST_KEY, MINE, { updatedAt: AT });
  const leave = listObserver(leaving.client).subscribe(() => undefined);
  followSeeds(leaving.client, null, LATER, LATER, listOnScreen);
  leave();
  await settled();
  assert.equal(leaving.client.getQueryState(LIST_KEY), undefined, "off screen, old rows are dropped so the next mount reads");
});

test("render fills only lists the cache never built; mount fills one built without data", () => {
  const { client } = browser();
  client.getQueryCache().build(client, { queryKey: LIST_KEY });
  const seed = seedState({ query: LIST_QUERY, page: OLD }, AT);
  fillSeeds(client, seed, "render");
  assert.equal(client.getQueryData(LIST_KEY), undefined);
  followSeeds(client, seed, AT, AT + 1_000);
  assert.deepEqual(client.getQueryData(LIST_KEY), OLD);
});
