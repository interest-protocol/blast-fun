import assert from "node:assert/strict";
import test from "node:test";

import { useQuery } from "@tanstack/react-query";
import { createTestQueryClient, settleQueries, withQueryClient } from "#web/lib/query/test-client.ts";
import { trendingReadOptions } from "./home-seeds";
import { trendingQuery } from "./phone-home-model";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { HomeRetry } = await import("./HomeRetry");
const { ListEnd } = await import("./ListEnd");
const { shownTrendingPage, trendingPageOptions } = await import("./use-trending-page");
const { useTrendingRead } = await import("./use-trending-read");

test("phone Home keeps a focused Retry through failure and removes it on success", async () => {
  const client = createTestQueryClient();
  const secondRead = Promise.withResolvers<string>();
  let attempts = 0;
  function Trending() {
    const read = useQuery({
      queryKey: ["phone-trending"],
      queryFn: async () => {
        attempts += 1;
        if (attempts === 1) throw Error("offline");
        if (attempts === 2) return secondRead.promise;
        return "loaded";
      },
    });
    return <HomeRetry failed={read.isError} fetching={read.fetchStatus !== "idle"} name="Trending" onRetry={read.refetch} />;
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const btn = () => container.querySelector("button");
  try {
    await act(async () => root.render(withQueryClient(client, <Trending />)));
    const retry = await waitFor(btn, "Retry after the initial failure", 1_000);
    assert.equal(retry.getAttribute("aria-label"), "Try again: Trending");
    retry.focus();
    await act(async () => retry.click());
    await waitFor(() => btn()?.getAttribute("aria-busy") === "true", "the second read to become pending", 1_000);
    assert.equal(client.getQueryState(["phone-trending"])?.status, "pending");
    assert.equal(btn(), retry);
    assert.equal(document.activeElement, retry);
    assert.equal(retry.getAttribute("aria-busy"), "true");
    assert.equal(retry.getAttribute("aria-label"), "Try again: Trending (loading)");
    await act(async () => retry.click());
    assert.equal(attempts, 2, "the busy action does not start another read");
    await act(async () => secondRead.reject(Error("still offline")));
    await waitFor(() => retry.getAttribute("aria-busy") === null, "the failed retry to become actionable", 1_000);
    assert.equal(document.activeElement, retry);
    assert.equal(retry.getAttribute("aria-label"), "Try again: Trending");
    await act(async () => retry.click());
    await waitFor(() => !btn(), "a successful retry to clear the error action", 1_000);
    assert.equal(attempts, 3);
  } finally {
    await act(async () => root.unmount());
    container.remove();
    client.clear();
  }
});

test("cold Trending waits through Retry-After even after a cancelled read, then retries once", async (t) => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const client = createTestQueryClient({ queries: { gcTime: 120_000 } });
  const hour = trendingReadOptions(trendingQuery("1h", "trending", 10), true);
  const day = trendingReadOptions(trendingQuery("24h", "trending", 10), true);
  const empty = { coins: [], total: 0, page: 1, pages: 1, next_cursor: null, window: "24h" as const, clock_ms: 0,
    as_of: { checkpoint: 1, timestamp_ms: 0, lag_ms: 0 } };
  client.setQueryData(day.queryKey, { ...empty, total: 7 });
  const recovered = Promise.withResolvers<Response>();
  let attempts = 0;
  t.mock.method(globalThis, "fetch", async () => ++attempts === 1
    ? Response.json({ error: { code: "rate_limited" } }, { status: 429, headers: { "Retry-After": "1" } })
    : recovered.promise);
  function Trending({ options }: { options: typeof hour }) {
    const { read, failed, waiting, retry } = useTrendingRead(options);
    return <>
      <p>{read.data?.total}</p>
      <HomeRetry failed={failed} fetching={read.fetchStatus !== "idle"} name="Trending" onRetry={retry} waiting={waiting} />
    </>;
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const btn = () => container.querySelector("button");
  const show = (options: typeof hour) => act(async () => root.render(withQueryClient(client, <Trending options={options} />)));
  const current = () => client.getQueryState(hour.queryKey);
  try {
    await show(hour);
    await waitFor(() => current()?.fetchFailureCount === 1, "the initial rate-limit response", 1_000);
    assert.equal(current()?.data, undefined);
    assert.equal(current()?.fetchStatus, "fetching");
    await waitFor(() => btn()?.getAttribute("aria-disabled") === "true", "the waiting Retry without switching windows", 1_000);

    await show(day);
    assert.equal(container.querySelector("p")?.textContent, "7");
    assert.equal(current()?.fetchStatus, "idle", "leaving cancels TanStack's pending retry");
    assert.equal(current()?.fetchFailureCount, 0, "the first failure was rolled back");
    now += 100;
    await show(hour);
    assert.equal(attempts, 1, "cold Trending does not fetch at mount during Retry-After");
    await act(async () => settleQueries(client));
    assert.equal(container.querySelector("p")?.textContent, "", "the stalled hour never borrows day-window rows");
    const retry = await waitFor(btn, "the cooldown Retry action", 1_000);
    assert.equal(retry.getAttribute("aria-disabled"), "true");
    assert.equal(retry.getAttribute("aria-label"), "Try again: Trending (waiting)");
    retry.focus();
    await act(async () => retry.click());
    assert.equal(attempts, 1, "neither remount nor a manual press retries before Retry-After");
    assert.equal(document.activeElement, retry);

    now += 1_000;
    await waitFor(() => retry.getAttribute("aria-busy") === "true", "one automatic retry after the deadline", 1_800);
    assert.equal(btn(), retry);
    assert.equal(document.activeElement, retry);
    await act(async () => retry.click());
    assert.equal(attempts, 2, "the automatic read and a press share one request");
    await act(async () => recovered.resolve(Response.json({ ...empty, window: "1h", total: 1 })));
    await waitFor(() => !btn() && container.textContent === "1", "the recovered Trending rows", 1_000);
  } finally {
    await act(async () => root.unmount());
    container.remove();
    client.clear();
  }
});

test("cached Trending keeps the same focused Retry from cooldown through request settlement", async (t) => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const client = createTestQueryClient();
  const options = trendingPageOptions("1h", "trending", 20);
  const page = { coins: [], total: 40, page: 1, pages: 2, next_cursor: null, window: "1h" as const, clock_ms: 0,
    as_of: { checkpoint: 1, timestamp_ms: 0, lag_ms: 0 } };
  client.setQueryData(options.queryKey, page);
  const recovered = Promise.withResolvers<Response>();
  let attempts = 0;
  t.mock.method(globalThis, "fetch", async () => ++attempts === 1
    ? Response.json({ error: { code: "rate_limited" } }, { status: 429, headers: { "Retry-After": "1" } })
    : recovered.promise);
  function Trending() {
    const policy = useTrendingRead(options);
    const shown = shownTrendingPage(client, "1h", "trending", 20, policy.read, policy);
    return <>
      <p>{shown.data?.total}</p>
      <ListEnd label="Loading more coins" more={shown.more} onMore={() => {}} pending={shown.pending}
        retry={shown.retry} shown={20} waiting={shown.waiting} />
    </>;
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const button = () => container.querySelector("button");
  const total = () => container.querySelector("p")?.textContent;
  try {
    await act(async () => root.render(withQueryClient(client, <Trending />)));
    assert.equal(total(), "40");
    assert.equal(button(), null);
    await act(async () => { void client.invalidateQueries({ queryKey: options.queryKey }); });
    const retry = await waitFor(button, "a Retry-After action while cached rows remain", 1_000);
    assert.equal(retry.getAttribute("aria-label"), "Try again (waiting)");
    assert.equal(retry.getAttribute("aria-busy"), null);
    retry.focus();
    await act(async () => retry.click());
    assert.equal(attempts, 1, "manual retry cannot bypass the deadline");

    now += 1_001;
    await waitFor(() => retry.getAttribute("aria-busy") === "true", "the same Retry now busy", 1_800);
    assert.equal(button(), retry);
    assert.equal(document.activeElement, retry);
    assert.equal(total(), "40");
    await act(async () => retry.click());
    await waitFor(() => attempts === 2, "one second request", 1_000);
    await act(async () => recovered.resolve(Response.json({ ...page, total: 13, pages: 1 })));
    await waitFor(() => !button() && total() === "13", "the recovered rows replace the cache and remove Retry", 1_000);
    assert.equal(attempts, 2);
  } finally {
    await act(async () => root.unmount());
    container.remove();
    client.clear();
  }
});
