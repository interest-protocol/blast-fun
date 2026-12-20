import assert from "node:assert/strict";
import test from "node:test";

import { QueryClient, QueryObserver, type QueryObserverResult } from "@tanstack/react-query";
import type { HomeCoinsPage } from "@blast/core/modules/social/contracts/home.ts";

import { promotionExpiries, rowsInRankOrder, shownTrendingPage, trendingPageOptions } from "./use-trending-page.ts";

test("a compact newcomer takes a ranked slot without growing the page or exceeding the live total", () => {
  const rows = [..."ABCDEFGHIJKL"].map((coin_type) => ({ coin_type, presale_id: null }));
  const top = [..."BCDEFGHIJL"];
  assert.deepEqual(rowsInRankOrder(rows, top, 11, 12).map((coin) => coin.coin_type), [...top, "A"]);
  assert.deepEqual(rowsInRankOrder(rows, top, 11, 10).map((coin) => coin.coin_type), top);
});

const retryPolicy = (read: QueryObserverResult<HomeCoinsPage>) => ({
  failed: read.isError && read.data === undefined,
  waiting: false,
  recovering: false,
  retry: async () => { await read.refetch({ cancelRefetch: false }); },
});

test("a larger Trending read keeps the previous page after failure and retries that exact key", async (t) => {
  const account = new QueryClient();
  const first = trendingPageOptions("1h", "trending", 10);
  const larger = trendingPageOptions("1h", "trending", 20);
  const prior: HomeCoinsPage = {
    coins: [], total: 40, page: 1, pages: 4, next_cursor: null,
    clock_ms: 10, window: "1h", as_of: { checkpoint: 1, timestamp_ms: 10, lag_ms: 0 },
  };
  const full: HomeCoinsPage = { ...prior, total: 37, pages: 2 };
  account.setQueryData(first.queryKey, prior);
  const asks: string[] = [];
  let release: (() => void) | undefined;
  const observer = new QueryObserver(account, {
    ...larger,
    retry: false,
    queryFn: async ({ queryKey }) => {
      asks.push(queryKey[4]);
      if (asks.length === 1) throw new Error("offline");
      await new Promise<void>((resolve) => { release = resolve; });
      return full;
    },
  });
  const unsubscribe = observer.subscribe(() => {});
  t.after(() => { unsubscribe(); account.clear(); });
  const view = (window: "1h" | "24h" = "1h", sort = "trending") => {
    const read = observer.getCurrentResult();
    return shownTrendingPage(account, window, sort, 20, read, retryPolicy(read));
  };
  await observer.refetch();
  const failed = view();
  assert.equal(observer.getCurrentResult().data, undefined, "TanStack drops the last page on a failed new key");
  assert.equal(failed.data, prior, "the table does not lose its successful shorter page");
  assert.equal(failed.failed, false, "still showing rows rather than a first-load error");
  assert.equal(view("24h").data, undefined);
  assert.equal(view("1h", "marketCap").data, undefined);
  assert.ok(failed.retry);
  failed.retry();
  const pending = view();
  assert.ok(pending.pending);
  assert.ok(pending.retry, "the retry button stays mounted and disabled while it is running");
  assert.equal(pending.data, prior);
  assert.ok(release);
  const finished = observer.refetch({ cancelRefetch: false });
  release();
  await finished;
  assert.equal(view().data?.total, full.total);
  assert.equal(view().retry, undefined);
  assert.deepEqual(asks, [larger.queryKey[4], larger.queryKey[4]]);
});

test("a first Trending read failure also exposes a retry without inventing a loaded page", async (t) => {
  const account = new QueryClient();
  const options = trendingPageOptions("1h", "trending", 10);
  const observer = new QueryObserver(account, {
    ...options,
    retry: false,
    queryFn: async () => { throw new Error("offline"); },
  });
  t.after(() => account.clear());
  await observer.refetch();
  const read = observer.getCurrentResult();
  const page = shownTrendingPage(account, "1h", "trending", 10, read, retryPolicy(read));
  assert.equal(page.failed, true);
  assert.equal(page.data, undefined);
  assert.equal(page.more, false);
  assert.ok(page.retry);
});

test("a cooling-down larger Trending read retains rows and uses the same guarded retry as the first page", async (t) => {
  const account = new QueryClient();
  t.after(() => account.clear());
  const first = trendingPageOptions("1h", "trending", 10);
  const larger = trendingPageOptions("1h", "trending", 20);
  const prior: HomeCoinsPage = {
    coins: [], total: 40, page: 1, pages: 4, next_cursor: null,
    clock_ms: 10, window: "1h", as_of: { checkpoint: 1, timestamp_ms: 10, lag_ms: 0 },
  };
  account.setQueryData(first.queryKey, prior);
  const observer = new QueryObserver(account, {
    ...larger,
    enabled: false,
    queryFn: async () => assert.fail("the raw observer cannot bypass Retry-After"),
  });
  const read = observer.getCurrentResult();
  assert.equal(read.status, "pending", "an aborted first read on this key forgets the previous error");
  assert.equal(read.fetchStatus, "idle");
  let calls = 0;
  const policy = { failed: true, waiting: true, recovering: false, retry: async () => { calls++; } };
  const page = shownTrendingPage(account, "1h", "trending", 20, read, policy);
  assert.equal(page.data, prior);
  assert.equal(page.failed, false, "show the previous rows while keeping the page-end retry");
  assert.equal(page.loading, false);
  assert.equal(page.pending, false);
  assert.equal(page.waiting, true);
  assert.equal(page.retry, policy.retry);
  await page.retry?.();
  assert.equal(calls, 1);

  const firstPage = shownTrendingPage(account, "1h", "trending", 10, read, policy);
  assert.equal(firstPage.data, undefined);
  assert.equal(firstPage.failed, true);
  assert.equal(firstPage.loading, false);
  assert.equal(firstPage.retry, policy.retry);
});

test("paid disclosures come only from the read that supplied the displayed rank", () => {
  const launch = { presale_id: "launch", coin_type: "type", promoted_until_ms: 2_000 };
  const old = { presale_id: null, coin_type: "old" };
  const page = [old, launch];
  const rank = [{ metrics: { key: "old" } }, { metrics: { key: "new", promoted_until_ms: 4_000 } }];
  assert.deepEqual([...promotionExpiries("trending", page, undefined)], [["launch", 2_000]]);
  assert.deepEqual([...promotionExpiries("trending", page, rank)], [["new", 4_000]]);
  assert.deepEqual([...promotionExpiries("trending", page, [])], []);
  assert.deepEqual([...promotionExpiries("volume", page, rank)], []);
  assert.deepEqual([...promotionExpiries("trending", [launch, old], undefined)], [], "the first HTTP row is never paid");
  assert.deepEqual([...promotionExpiries("trending", page, [...rank].reverse())], [], "nor is the first streamed row");
});
