import assert from "node:assert/strict";
import test from "node:test";

import { HOME_PAGE_DEFAULT, type HomeCoinsPage } from "@blast/core/modules/social/contracts/home.ts";
import type { AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";

import { installTestDom, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { environmentManager, timeoutManager } = await import("@tanstack/react-query");
const { act, useEffect } = await import("react");
const { createRoot } = await import("react-dom/client");
const { HomeStrip } = await import("./HomeRankings.tsx");
const { usePhoneTicker } = await import("./use-phone-ticker.tsx");
const { liveTradesQuery } = await import("./use-live-trades.ts");
const { trendingPageOptions } = await import("./use-trending-page.ts");
const { setShellPref } = await import("#web/components/blast-ui/use-shell-prefs.ts");
const { SocialAccountContext } = await import("../use-social-account.ts");

// It took this process for a server, where a query sets no timer.
environmentManager.setIsServer(() => false);

const router = { push: () => undefined, replace: () => undefined, prefetch: () => undefined } as unknown as AppRouterInstance;
// On the second: a poll is spread by the millisecond of its last answer.
const NOW = Math.floor(Date.now() / 1_000) * 1_000;

const coin = (symbol: string, change: number, over: object = {}) => ({
  coin_type: `0x${symbol.length}::c::${symbol}`, presale_id: null, launch_id: null, symbol, name: symbol, decimals: 9, icon_url: null,
  venue: "cetus", lifecycle: "migrated", tradable: true, curve: null, sale: null, quote: { type: "0x2::sui::SUI", symbol: "SUI", decimals: 9 },
  price_usd: "0.001", price_as_of_ms: NOW, change_24h_bps: change, holders: null, holders_as_of_ms: null, launched_ms: null, spark: [],
  dex_volume: { usd: "1100.00", usd_complete: true }, dex_swaps: { scope: "cetus_bluefin", count: 9, market_checkpoint: 1, to_ms: NOW },
  activity: { scope: "pool", window: "24h", from_ms: NOW - 86_400_000, to_ms: NOW, latest_ms: null, events: 0, buyers: 0, sellers: 0, backers: 0, claimers: 0, bought: [], sold: [], committed: [] },
  ...over,
});
const pageOf = (coins: readonly object[]) => ({
  coins, total: coins.length, page: 1, pages: 1, next_cursor: null,
  clock_ms: Date.now(), window: "24h", as_of: { checkpoint: 1, timestamp_ms: Date.now(), lag_ms: 0 },
}) as unknown as HomeCoinsPage;

/** As on Home: the strip is read above the tabs, and each tab draws it on its own screen. */
function PhoneStrip({ live, tab }: Readonly<{ live: boolean; tab: string }>) {
  return <main key={tab}>{usePhoneTicker({ nowMs: NOW, live }).ticker}</main>;
}

/** The phone's strip, and the desktop row beside it over the same cache. A read here is answered only by `answer`. */
async function strips(t: import("node:test").TestContext, first: readonly object[] | null, { live = false, desktop = false, phone = true } = {}) {
  const asked: ((response: Response) => void)[] = [];
  t.mock.method(globalThis, "fetch", (input: RequestInfo | URL) => new Promise<Response>((resolve) => {
    if (String(input instanceof Request ? input.url : input).includes("sort=trending")) asked.push(resolve);
  }));
  const queries = createTestQueryClient({ queries: { gcTime: 600_000 } });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    queries.clear();
  });
  const read = (coins: readonly object[]) => act(async () => { queries.setQueryData(trendingPageOptions("24h", "trending", HOME_PAGE_DEFAULT).queryKey, pageOf(coins)); });
  if (first) await read(first);
  const open = (tab: string) => act(async () => root.render(withQueryClient(queries, <AppRouterContext value={router}>
    <section>{desktop && <HomeStrip live={live} nowMs={NOW} trading={false} />}</section>
    {phone && <PhoneStrip live={live} tab={tab} />}
  </AppRouterContext>)));
  await open("launches");
  const row = () => container.querySelector('ul[aria-label="Top 10 trending coins"]')!;
  return {
    open, read, row,
    reads: () => asked.length,
    answer: (response: Response) => act(async () => {
      asked.at(-1)!(response);
      await new Promise((resolve) => setImmediate(resolve));
    }),
    desktop: () => [...container.querySelectorAll("section [data-rank]")].map((card) => [card.querySelector("b")?.textContent, card.querySelector(".k-delta")?.textContent, Boolean(card.querySelector("button"))]),
    phone: () => [...row().children].map((item) => [item.querySelector("b")?.textContent, item.querySelector(".k-delta")?.textContent, Boolean(item.querySelector("button"))]),
    names: () => [...row().children].map((item) => item.querySelector("b")?.textContent).join(" "),
    /** `on`: where the fingers still on the glass came down. */
    finger: (type: string, ...on: ("row" | "page")[]) => act(async () => {
      row().dispatchEvent(testEvent(type, { touches: on.map((place) => ({ target: place === "row" ? row().querySelector("a") : document.body })) }));
    }),
  };
}

test("the phone's strip is Home's Top 10: the same coins, order, moves and paid place as the desktop row", async (t) => {
  const many = Array.from({ length: 12 }, (_, at) => coin(`C${"X".repeat(at)}`, 900 - at * 100, at === 2 ? { promoted_until_ms: NOW + 3_600_000 } : {}));
  const { desktop, phone, row } = await strips(t, many, { desktop: true });
  assert.equal(phone().length, 10);
  assert.deepEqual(phone()[2], ["CXX", "+7.0%", true], "the third place is paid for");
  assert.deepEqual(phone(), desktop());
  assert.equal(row().querySelector("a")?.getAttribute("aria-label"), "#1 C, +9.0%. Open C");
});

test("the strip's order holds from the first touch until the finger has left", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pass = (ms: number) => act(async () => { t.mock.timers.tick(ms); });
  const { finger, names, read } = await strips(t, [coin("ONE", 300), coin("THREE", 200)]);
  await finger("touchstart", "row");
  await finger("pointercancel");
  await read([coin("THREE", 500), coin("ONE", 100)]);
  await pass(1_000);
  assert.equal(names(), "ONE THREE", "the browser took the pointer for the scroll; the finger is still down");
  await finger("touchend");
  await pass(150);
  assert.equal(names(), "ONE THREE");
  await pass(50);
  assert.equal(names(), "THREE ONE");
});

test("the strip's order lets go when its finger lifts while another stays on the page, and when its tab closes under a finger", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pass = (ms: number) => act(async () => { t.mock.timers.tick(ms); });
  const { finger, names, open, read } = await strips(t, [coin("ONE", 300), coin("THREE", 200)]);
  await finger("touchstart", "row");
  await finger("touchend", "page");
  await pass(200);
  await read([coin("THREE", 500), coin("ONE", 100)]);
  await pass(1);
  assert.equal(names(), "THREE ONE");

  await finger("touchstart", "row");
  await open("trending");
  await read([coin("ONE", 600), coin("THREE", 500)]);
  await pass(1);
  assert.equal(names(), "ONE THREE");
});

test("the strip has one timer of 30 seconds, and any answer for the same page starts it again", async (t) => {
  const timers: number[] = [];
  t.mock.method(timeoutManager, "setInterval", (_: () => void, ms: number) => timers.push(ms));
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: NOW });
  const page = [coin("ONE", 300)];
  const { read, reads } = await strips(t, page, { live: true });
  await read(page);
  timers.length = 0;
  await act(async () => { t.mock.timers.tick(20_000); });
  await read(page);
  assert.deepEqual(timers, [30_000], "Trending read it: the strip waits another 30 seconds");
  await act(async () => { t.mock.timers.tick(120_000); });
  assert.equal(reads(), 0, "no second poll beside that timer");
});

const outage = (status: number, headers?: HeadersInit) => Response.json({ error: { code: "service_unavailable", message: "x" } }, { status, headers });

/** The query timers now running, by their time. */
function runningTimers(t: import("node:test").TestContext) {
  const running = new Map<number, Readonly<{ tick: () => void; ms: number }>>();
  let id = 0;
  t.mock.method(timeoutManager, "setInterval", (tick: () => void, ms: number) => { running.set(++id, { tick, ms }); return id; });
  t.mock.method(timeoutManager, "clearInterval", (which: number) => { running.delete(which); });
  return { times: () => [...running.values()].map(({ ms }) => ms), tick: () => act(async () => { for (const { tick } of [...running.values()]) tick(); }) };
}

test("the strip's refresh waits out the server's Retry-After, then takes up its 30 seconds again", async (t) => {
  const timers = runningTimers(t);
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: NOW });
  const { answer, reads } = await strips(t, [coin("ONE", 300)], { live: true });
  await timers.tick();
  assert.equal(reads(), 1);
  await answer(outage(429, { "retry-after": "60" }));
  await act(async () => { t.mock.timers.tick(1); });
  assert.deepEqual(timers.times(), []);
  await act(async () => { t.mock.timers.tick(59_000); });
  assert.deepEqual([reads(), timers.times()], [1, []]);
  await act(async () => { t.mock.timers.tick(2_000); });
  assert.equal(timers.times().length, 1);
});

test("the desktop Top 10 asks again by itself after a failed read", async (t) => {
  const timers = runningTimers(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { answer, reads } = await strips(t, null, { desktop: true, phone: false, live: true });
  // The read itself, and its own quick retries.
  for (let read = 1; read <= 3; read += 1) {
    assert.equal(reads(), read);
    await answer(outage(503));
    await act(async () => { t.mock.timers.tick(8_000); });
  }
  const [again] = timers.times();
  assert.ok(again! >= 11_000 && again! <= 19_000, String(again));
});

// Fails if the strip names the viewer's own buy with its amount in the moment before it knows their wallets.
test("while balances hide, the strip shows no trade until the viewer's account is read", async (t) => {
  t.mock.method(globalThis, "fetch", () => new Promise<Response>(() => undefined));
  const queries = createTestQueryClient({ queries: { gcTime: 600_000 } });
  queries.setQueryData(trendingPageOptions("24h", "trending", HOME_PAGE_DEFAULT).queryKey, pageOf([coin("ONE", 300)]));
  const page = document.body.appendChild(document.createElement("div"));
  document.body.setAttribute("data-blast-ui", "");
  const root = createRoot(page);
  t.after(async () => {
    await act(async () => root.unmount());
    page.remove();
    queries.clear();
    setShellPref("amountsHidden", false);
    document.body.removeAttribute("data-blast-ui");
  });
  const board: { history?: ReturnType<typeof usePhoneTicker>["tradeHistory"] } = {};
  function Strip() {
    const { ticker, tradeHistory } = usePhoneTicker({ nowMs: NOW, live: false });
    useEffect(() => { board.history = tradeHistory; });
    return ticker;
  }
  const show = (status: string) => act(async () => root.render(withQueryClient(queries, <AppRouterContext value={router}>
    <SocialAccountContext value={{ status, account: status === "ready" ? { callsign: "me", wallets: [] } : null } as unknown as Parameters<typeof SocialAccountContext>[0]["value"]}>
      <Strip />
    </SocialAccountContext>
  </AppRouterContext>)));
  await act(async () => setShellPref("amountsHidden", true));
  await show("loading");
  const cat = { presale_id: null, launch_id: null, coin_type: "0xa::c::CAT", symbol: "CAT", name: "CAT", icon_url: null, decimals: 9 };
  await act(async () => board.history!.setTrade({
    id: "43:1:0:0", coin: cat, side: "buy", atMs: NOW, actor: `0x${"a".repeat(64)}`, amount: 12, pay: "SUI", big: false, expiresAt: Date.now() + 60_000,
  }));
  assert.doesNotMatch(page.textContent, /CAT/);
  assert.match(page.textContent, /ONE/, "the Top 10 stands there meanwhile");
  await show("error");
  assert.doesNotMatch(page.textContent, /CAT/);
  await show("ready");
  assert.match(page.textContent, /12.SUI/, "it is another trader's");
});

test("Home's live line starts with the newest trade by someone else, and keeps the Top 10 under it when a trade lands", async (t) => {
  t.mock.method(globalThis, "fetch", () => new Promise<Response>(() => undefined));
  const queries = createTestQueryClient({ queries: { gcTime: 600_000 } });
  queries.setQueryData(trendingPageOptions("24h", "trending", HOME_PAGE_DEFAULT).queryKey, pageOf([coin("ONE", 300)]));
  const page = document.body.appendChild(document.createElement("div"));
  const root = createRoot(page);
  t.after(async () => {
    await act(async () => root.unmount());
    page.remove();
    queries.clear();
  });
  const last = (minutes: number, usd: string) => ({ last_trade: { at_ms: NOW - minutes * 60_000, side: "buy", usd } });
  const initial = { columns: { new: [coin("OLD", 0, last(9, "7")), coin("QCAT", 0, last(5, "42"))], graduating: [], graduated: [] } } as unknown as NonNullable<Parameters<typeof usePhoneTicker>[0]["home"]>["initial"];
  const board: { history?: ReturnType<typeof usePhoneTicker>["tradeHistory"] } = {};
  let opened = 0;
  const onTopTen = () => { opened += 1; };
  function Strip() {
    const { ticker, tradeHistory } = usePhoneTicker({ nowMs: NOW, live: false, home: { initial, onTopTen } });
    useEffect(() => { board.history = tradeHistory; });
    return ticker;
  }
  const me = `0x${"b".repeat(64)}`;
  const event = (activity_id: string, minutes: number, actor: object) => ({
    kind: "trade_buy", activity_id, occurred_at_ms: NOW - minutes * 60_000, actor, tokens: "1", market_cap_usd: null, coin: coin("QCAT", 0),
    quote: { atoms: "10000000000", usd: "42", quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9 },
  });
  await act(async () => root.render(withQueryClient(queries, <AppRouterContext value={router}>
    <SocialAccountContext value={{ status: "ready", account: { callsign: "me", wallets: [{ address: me }] } } as unknown as Parameters<typeof SocialAccountContext>[0]["value"]}>
      <Strip />
    </SocialAccountContext>
  </AppRouterContext>)));
  const line = () => page.querySelector("[data-home-live-trade]")!.textContent;
  const topTen = () => page.querySelector("[data-home-top-ten]")!;
  assert.match(line(), /A traderboughtQCAT\$425m/);
  assert.match(topTen().textContent, /ONE/);

  await act(async () => {
    queries.setQueryData(liveTradesQuery().queryKey, { events: [event("90:1:0:0", 1, { type: "wallet", address: me }), event("89:1:0:0", 2, { type: "account", callsign: "mooncat", avatar_url: null })] } as never);
  });
  // The viewer's own newer trade is not news to them.
  await waitFor(() => /mooncatboughtQCAT/.test(line()), "the trade with its trader");
  assert.doesNotMatch(page.querySelector(".tk")!.className, /g-|au-/);

  const cat = { presale_id: null, launch_id: null, coin_type: "0xa::c::CAT", symbol: "CAT", name: "CAT", icon_url: null, decimals: 9 };
  await act(async () => board.history!.setTrade({
    id: "93:1:0:0", coin: cat, side: "sell", atMs: NOW, actor: `0x${"a".repeat(64)}`, amount: 12, pay: "SUI", usd: "36.2", big: false, expiresAt: Date.now() + 60_000,
  }));
  assert.match(line(), /soldCAT\$36/);
  assert.match(topTen().textContent, /ONE/);
  await act(async () => topTen().querySelector<HTMLButtonElement>("button")!.click());
  assert.equal(opened, 1);
});
