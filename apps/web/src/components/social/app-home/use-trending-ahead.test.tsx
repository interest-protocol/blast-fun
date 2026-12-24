import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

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
const board = { window: LAUNCHES_WINDOW } as unknown as AppHome;
const LIMIT = SHOW_MORE.trending.first;
const saved: AppHomePrefs = { ...APP_HOME_DEFAULT_PREFS, trendingWindow: "1h" };

/** Desktop Home, reduced to its tab and the Trending list the tab mounts. The test says when the browser is idle. */
async function openHome(t: TestContext, prefs = saved, rows = true) {
  const client = createTestQueryClient({ queries: { gcTime: 120_000 } });
  if (rows) client.setQueryData(appHomeQuery(LAUNCHES_WINDOW).queryKey, board);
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
  function Home({ prefs }: { prefs: AppHomePrefs }) {
    useTrendingAhead(prefs, true);
    return prefs.tab === "trending" ? <List prefs={prefs} /> : null;
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    client.clear();
  });
  const show = async (prefs: AppHomePrefs) => {
    await act(async () => root.render(withQueryClient(client, <Home prefs={prefs} />)));
    // Rows Home already has are answered in this turn, so an early read is waiting for its idle moment by now.
    await act(async () => new Promise((resolve) => setImmediate(resolve)));
  };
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

test("nothing is read ahead without Home's rows, when Trending opens on another list, or when it has rows", async (t) => {
  const empty = await openHome(t, saved, false);
  assert.equal(empty.asked.length, 1, "only Home's own read");
  assert.equal(empty.waiting.size, 0);
  t.mock.restoreAll();

  for (const other of [{ following: true }, { myCoins: true }, { tab: "trending" }] as const) {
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
