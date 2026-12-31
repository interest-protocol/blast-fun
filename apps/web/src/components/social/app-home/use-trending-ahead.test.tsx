import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { useQuery } from "@tanstack/react-query";

import { HOME_PAGE_DEFAULT } from "@blast/core/modules/social/contracts/home.ts";
import type { AppHome } from "@blast/core/modules/social/contracts/app-home.ts";
import { createTestQueryClient, settleQueries, withQueryClient } from "#web/lib/query/test-client.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { APP_HOME_DEFAULT_PREFS, LAUNCHES_WINDOW, type AppHomePrefs } from "./app-home-model";
import { SHOW_MORE } from "./desktop/desktop-home-model";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { appHomeQuery } = await import("./app-home-client");
const { useTrendingAhead } = await import("./use-trending-ahead");
const { useTrendingRead } = await import("./use-trending-read");
const { shownTrendingPage, trendingPageOptions } = await import("./use-trending-page");

const page = (total: number) => ({ coins: [], total, page: 1, pages: 1, next_cursor: null, window: "1h", clock_ms: 0,
  as_of: { checkpoint: 1, timestamp_ms: 0, lag_ms: 0 } });
const board: AppHome = { window: LAUNCHES_WINDOW, clock_ms: 0, as_of: { checkpoint: 1, timestamp_ms: 0, lag_ms: 0 }, columns: { new: [], graduating: [], graduated: [] } };
const TRENDING = /[?&]sort=trending&/;
const LIMIT = SHOW_MORE.trending.first;
const saved: AppHomePrefs = { ...APP_HOME_DEFAULT_PREFS, trendingWindow: "1h" };

/** The rows the board mounts with: the server's, or none, and then it reads them itself. */
type Rows = "server" | "none";

/**
 * Desktop Home, reduced to its tab, the board and the Trending list the tab mounts. With `rows` null the board's code
 * has not come yet, as on a cold opening. The test says when the browser is idle.
 */
async function openHome(t: TestContext, prefs = saved, rows: Rows | null = "server") {
  const client = createTestQueryClient({ queries: { gcTime: 120_000 } });
  const asked: string[] = [];
  const answers: PromiseWithResolvers<Response>[] = [];
  t.mock.method(globalThis, "fetch", (input: RequestInfo | URL) => {
    asked.push(String(input));
    const answer = Promise.withResolvers<Response>();
    answers.push(answer);
    return answer.promise;
  });
  // `idleCode` waits on the window's own timer, as does a read's 15 s limit, which is left out. The queries keep Node's.
  const waiting = new Map<number, () => void>();
  let timers = 0;
  t.mock.method(window, "setTimeout", ((run: () => void, ms: number) => {
    timers += 1;
    if (ms < 1_000) waiting.set(timers, run);
    return timers;
  }) as never);
  t.mock.method(window, "clearTimeout", ((id: number) => { waiting.delete(id); }) as never);
  function List({ prefs }: { prefs: AppHomePrefs }) {
    const { trendingWindow, sort } = prefs;
    const policy = useTrendingRead(trendingPageOptions(trendingWindow, sort, LIMIT));
    const shown = shownTrendingPage(client, trendingWindow, sort, LIMIT, policy.read, policy);
    return <p>{shown.loading ? "loading" : shown.data?.total ?? "failed"}</p>;
  }
  function Board({ rows }: { rows: Rows }) {
    useQuery({ ...appHomeQuery(LAUNCHES_WINDOW), initialData: rows === "server" ? board : undefined }, client);
    return null;
  }
  function Home({ prefs, rows }: { prefs: AppHomePrefs; rows: Rows | null }) {
    useTrendingAhead(prefs, true);
    return <>{rows && <Board rows={rows} />}{prefs.tab === "trending" ? <List prefs={prefs} /> : null}</>;
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    client.clear();
  });
  const show = (prefs: AppHomePrefs, now = rows) => act(async () => root.render(withQueryClient(client, <Home prefs={prefs} rows={now} />)));
  await show(prefs);
  return {
    client, asked, answers, waiting, show,
    text: () => container.textContent,
    goIdle: () => act(async () => { for (const [id, run] of waiting) { waiting.delete(id); run(); } }),
  };
}

test("a press before the early read ends joins it, and shows its rows", async (t) => {
  const home = await openHome(t);
  assert.equal(home.waiting.size, 1);
  assert.deepEqual(home.asked, [], "nothing is asked before the browser is idle");
  await home.goIdle();
  assert.equal(home.asked.length, 1);
  const query = new URL(home.asked[0]!, "http://127.0.0.1").searchParams;
  assert.deepEqual([query.get("window"), query.get("limit")], ["1h", String(LIMIT)], "the saved timeframe, the desktop's first page");

  await home.show({ ...saved, tab: "trending" });
  assert.equal(home.text(), "loading");
  assert.equal(home.asked.length, 1, "the press joins the read on its way");
  await act(async () => { home.answers[0]!.resolve(Response.json(page(7))); await settleQueries(home.client); });
  assert.equal(home.text(), "7");
  assert.equal(home.asked.length, 1);
});

test("a press after the early read shows its rows at once, and going back asks for nothing more", async (t) => {
  const home = await openHome(t);
  await home.goIdle();
  await act(async () => { home.answers[0]!.resolve(Response.json(page(7))); await settleQueries(home.client); });
  await home.show({ ...saved, tab: "trending" });
  assert.equal(home.text(), "7", "no loading row");
  await home.show(saved);
  await home.goIdle();
  assert.equal(home.asked.length, 1);
});

test("a failed early read is not repeated, and the press asks again", async (t) => {
  const home = await openHome(t);
  await home.goIdle();
  await act(async () => { home.answers[0]!.resolve(Response.json({}, { status: 503 })); await settleQueries(home.client); });
  assert.equal(home.asked.length, 1);
  await home.show({ ...saved, tab: "trending" });
  assert.equal(home.asked.length, 2);
  assert.equal(home.text(), "loading", "the trader never sees the failure of a read they did not ask for");
  await act(async () => { home.answers[1]!.resolve(Response.json(page(7))); await settleQueries(home.client); });
  assert.equal(home.text(), "7");
});

test("a board that comes later brings the server's rows, and only Trending is read", async (t) => {
  const home = await openHome(t, saved, null);
  assert.deepEqual(home.asked, [], "waiting for the board asks for nothing");
  assert.equal(home.waiting.size, 0);
  await home.show(saved, "server");
  assert.equal(home.waiting.size, 1);
  await home.goIdle();
  assert.equal(home.asked.length, 1);
  assert.match(home.asked[0]!, TRENDING);
});

test("a board that reads its own rows is read once, and Trending after it", async (t) => {
  const home = await openHome(t, saved, "none");
  assert.equal(home.asked.length, 1);
  assert.doesNotMatch(home.asked[0]!, TRENDING);
  assert.equal(home.waiting.size, 0, "Trending waits for the board's rows");
  await act(async () => { home.answers[0]!.resolve(Response.json(board)); await settleQueries(home.client); });
  assert.equal(home.waiting.size, 1);
  await home.goIdle();
  assert.equal(home.asked.length, 2);
  assert.match(home.asked[1]!, TRENDING);
});

test("a board that failed is not read again by a visit to Trending", async (t) => {
  const home = await openHome(t, saved, "none");
  await act(async () => { home.answers[0]!.resolve(Response.json({}, { status: 503 })); await settleQueries(home.client); });
  const reads = () => home.asked.filter((path) => !TRENDING.test(path)).length;
  assert.equal(reads(), 1);
  await home.show({ ...saved, tab: "trending" });
  await home.show(saved);
  assert.equal(reads(), 1);
  assert.equal(home.waiting.size, 0);
});

test("nothing is read ahead when Trending opens on another list, or when it has rows", async (t) => {
  for (const other of [{ following: true }, { positions: true }, { tab: "trending" }] as const) {
    const home = await openHome(t, { ...saved, ...other });
    assert.equal(home.waiting.size, 0, JSON.stringify(other));
    t.mock.restoreAll();
  }

  const held = await openHome(t);
  held.client.setQueryData(trendingPageOptions("1h", "trending", HOME_PAGE_DEFAULT).queryKey, page(3) as never);
  assert.equal(held.waiting.size, 1);
  await held.goIdle();
  assert.deepEqual(held.asked, [], "the Top 10's page already opens the list");
});
