import assert from "node:assert/strict";
import test from "node:test";

import { QueryClient, QueryObserver } from "@tanstack/react-query";
import type { HomeCoinsPage } from "@blast/core/modules/social/contracts/home.ts";

import { shownTrendingPage, trendingPageOptions } from "./use-trending-page.ts";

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
  const view = () => shownTrendingPage(account, "1h", "trending", 20, observer.getCurrentResult());
  await observer.refetch();
  const failed = view();
  assert.equal(observer.getCurrentResult().data, undefined, "TanStack drops the last page on a failed new key");
  assert.equal(failed.data, prior, "the table does not lose its successful shorter page");
  assert.equal(failed.failed, false, "still showing rows rather than a first-load error");
  assert.equal(shownTrendingPage(account, "24h", "trending", 20, observer.getCurrentResult()).data, undefined);
  assert.equal(shownTrendingPage(account, "1h", "volume", 20, observer.getCurrentResult()).data, undefined);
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
  const page = shownTrendingPage(account, "1h", "trending", 10, observer.getCurrentResult());
  assert.equal(page.failed, true);
  assert.equal(page.data, undefined);
  assert.equal(page.more, false);
  assert.ok(page.retry);
});
