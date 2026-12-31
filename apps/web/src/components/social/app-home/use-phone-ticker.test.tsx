import assert from "node:assert/strict";
import test from "node:test";

import { HOME_PAGE_DEFAULT, type HomeCoinsPage } from "@blast/core/modules/social/contracts/home.ts";
import type { AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";

import { installTestDom, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { environmentManager, onlineManager, timeoutManager } = await import("@tanstack/react-query");
const { act, useEffect } = await import("react");
const { createRoot } = await import("react-dom/client");
const { HomeStrip } = await import("./HomeRankings.tsx");
const { usePhoneTicker } = await import("./use-phone-ticker.tsx");
const { useSettledTrade } = await import("./use-last-trade.ts");
const { tickerTrade } = await import("./phone-home-model.ts");
const { desktopBuyOf } = await import("./desktop/desktop-home-model.ts");
const { tradeAmount } = await import("#web/components/blast-ui/blocks/home/phone/trade-amount.ts");
const { liveTradesQuery } = await import("./use-live-trades.ts");
const { trendingPageOptions } = await import("./use-trending-page.ts");
const { setShellPref } = await import("#web/components/blast-ui/use-shell-prefs.ts");
const { ANSWER_TTL_MS, expireTapeNames, forgetTapeNames, learnTapeName, setTapeNamesEnabled, tapeNamesNow, tapeNamesWanted } = await import("../buy-alerts/tape-names.ts");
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

const ME = `0x${"b".repeat(64)}`;
const OTHER = `0x${"9".repeat(64)}`;
const wallet = (address: string) => ({ type: "address", address, short: `${address.slice(0, 6)}…${address.slice(-4)}` });
const MOONCAT = { type: "account", callsign: "mooncat", avatar_url: null, display_name: null, x_handle: null, verified: false, path: "/@mooncat" };
/** The server's row of a trade, as it comes over the wire. */
const event = (activity_id: string, ageMs: number, actor: object, over: object = {}) => ({
  kind: "trade_buy", activity_id, entry_id: `a:${activity_id}`, occurred_at_ms: NOW - ageMs, digest: null, tokens: "1", refund: null, has_why: false, actor,
  coin: { chain: "sui", network: "mainnet", coin_type: `0x${"c".repeat(64)}::q::QCAT`, presale_id: null, lifecycle: "live", decimals: 9, symbol: "QCAT", name: "Q Cat", icon_url: null },
  quote: { atoms: "10000000000", usd: "42.00", usd_complete: true, quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9 }, ...over,
});
const MINUTE = 60_000;

/** Home's live line over a board that knows two old trades. `answer` is the server's list of trades, or its failure. */
async function homeLine(t: import("node:test").TestContext, { answer, shown = true, account = { callsign: "me", wallets: [{ address: ME }] } }: Readonly<{
  answer: () => Promise<Response>;
  shown?: boolean;
  account?: object | null;
}>) {
  let reads = 0;
  t.mock.method(globalThis, "fetch", (input: RequestInfo | URL) => {
    if (!String(input instanceof Request ? input.url : input).includes("activity-stream")) return new Promise<Response>(() => undefined);
    reads += 1;
    return answer();
  });
  const visibility = (state: string) => act(async () => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
    document.dispatchEvent(testEvent("visibilitychange"));
  });
  // The app's own retries, so a test sees whether the line turns them off.
  const queries = createTestQueryClient({ queries: { gcTime: 600_000, retry: 2, retryDelay: 0 } });
  queries.setQueryData(trendingPageOptions("24h", "trending", HOME_PAGE_DEFAULT).queryKey, pageOf([coin("ONE", 300)]));
  const page = document.body.appendChild(document.createElement("div"));
  document.body.setAttribute("data-blast-ui", "");
  const root = createRoot(page);
  t.after(async () => {
    await act(async () => root.unmount());
    page.remove();
    queries.clear();
    forgetTapeNames();
    setShellPref("amountsHidden", false);
    document.body.removeAttribute("data-blast-ui");
    Reflect.deleteProperty(document, "visibilityState");
  });
  await visibility(shown ? "visible" : "hidden");
  setTapeNamesEnabled(true);
  const last = (minutes: number, usd: string) => ({ last_trade: { at_ms: NOW - minutes * MINUTE, side: "buy", usd } });
  const initial = { columns: { new: [coin("OLD", 0, last(9, "7")), coin("QCAT", 0, last(5, "42"))], graduating: [], graduated: [] } } as unknown as NonNullable<Parameters<typeof usePhoneTicker>[0]["home"]>["initial"];
  const board: { history?: ReturnType<typeof usePhoneTicker>["tradeHistory"] } = {};
  const opened: number[] = [];
  const onTopTen = () => { opened.push(1); };
  function Strip({ atHome }: Readonly<{ atHome: boolean }>) {
    const { ticker, tradeHistory } = usePhoneTicker({ nowMs: NOW, live: true, ...(atHome && { home: { initial, onTopTen } }) });
    useEffect(() => { board.history = tradeHistory; });
    return ticker;
  }
  const render = (who: object | null, on = true, atHome = true) => act(async () => root.render(withQueryClient(queries, <AppRouterContext value={router}>
    <SocialAccountContext value={{ status: who ? "ready" : "loading", account: who } as unknown as Parameters<typeof SocialAccountContext>[0]["value"]}>
      {on && <Strip atHome={atHome} />}
    </SocialAccountContext>
  </AppRouterContext>)));
  await render(account);
  const cat = { presale_id: null, launch_id: null, coin_type: "0xa::c::CAT", symbol: "CAT", name: "CAT", icon_url: null, decimals: 9 };
  return {
    page, queries, opened, visibility,
    reads: () => reads,
    line: () => page.querySelector("[data-home-live-trade]")!.textContent,
    topTen: () => page.querySelector("[data-home-top-ten]")!,
    signIn: (who: object) => render(who),
    leave: () => render(account, false),
    open: () => render(account),
    openOther: () => render(account, true, false),
    lands: (ageMs = 0, over: object = {}) => act(async () => board.history!.setTrade({
      id: "93:1:0:0", coin: cat, side: "sell", atMs: NOW - ageMs, actor: `0x${"a".repeat(64)}`, amount: 12, pay: "SUI", usd: "36.2", big: false, expiresAt: Date.now() + MINUTE, ...over,
    })),
  };
}

const list = (...events: readonly object[]) => async () => Response.json({
  window: "24h", from_ms: NOW - 86_400_000, to_ms: NOW, clock_ms: NOW, events, next_cursor: null, as_of: { checkpoint: 1, timestamp_ms: NOW, lag_ms: 0 },
}, { headers: { date: new Date(NOW).toUTCString() } });
const never = () => new Promise<Response>(() => undefined);

test("Home's live line starts with the newest trade by someone else, and keeps the Top 10 under it when a trade lands", async (t) => {
  let answer: (response: Response) => void = () => undefined;
  const { line, topTen, page, lands, opened } = await homeLine(t, { answer: () => new Promise((resolve) => { answer = resolve; }) });
  assert.match(line(), /A traderboughtQCAT\$425m/);
  assert.match(topTen().textContent, /ONE/);

  // A server from before the market cap leaves it out, a newer one sends it, and a null means it is not known.
  const rows = [event("90:1:0:0", MINUTE, wallet(ME)), event("89:1:0:0", 2 * MINUTE, MOONCAT, { market_cap_usd: null }), event("88:1:0:0", 3 * MINUTE, MOONCAT, { market_cap_usd: "45000.00" })];
  await act(async () => answer(await list(...rows)()));
  // The viewer's own newer trade is not news to them.
  await waitFor(() => /mooncatboughtQCAT/.test(line()), "the trade with its trader");
  assert.doesNotMatch(page.querySelector(".tk")!.className, /g-|au-/);

  await lands();
  assert.match(line(), /soldCAT\$36/);
  assert.match(topTen().textContent, /ONE/);
  await act(async () => topTen().querySelector<HTMLButtonElement>("button")!.click());
  assert.equal(opened.length, 1);
});

test("a report that comes late does not take the live line from a newer trade", async (t) => {
  const { line, lands } = await homeLine(t, { answer: list(event("95:1:0:0", 5_000, MOONCAT)) });
  await waitFor(() => /mooncat/.test(line()), "the read's trade");
  await lands(30_000);
  assert.match(line(), /mooncatboughtQCAT/);
  await lands(0);
  assert.match(line(), /soldCAT/, "a newer one does");
});

test("the list's settled dollars take the place of the ones a trade executed at", async (t) => {
  let answer: (page: Response) => void = () => undefined;
  const { line, lands } = await homeLine(t, { answer: () => new Promise((resolve) => { answer = resolve; }) });
  const mine = event("95:1:0:0", 0, MOONCAT, { quote: { atoms: "6000000000", usd: "19.20", usd_complete: true, quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9 } });
  await lands(0, { id: "95:1:0:0", position: "95:1:0:0", side: "buy", usd: "32", coin: mine.coin });
  assert.match(line(), /\$32/);
  await act(async () => answer(await list(mine)()));
  await waitFor(() => /\$19/.test(line()), "the settled amount");
  assert.doesNotMatch(line(), /\$32/);
});

test("both headers take the settled amount of their own trade, also beside a sale in the same transaction", async (t) => {
  const priced = { atoms: "6000000000", usd: "19.20", usd_complete: true, quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9 };
  // Without a dollar price, what was paid takes the place of the estimate.
  const unpriced = { ...priced, usd: null, usd_complete: false };
  for (const [sell, buy, settled, shown] of [
    ["95:1:0:0", "95:1:1:0", priced, String.raw`\$19`], ["95:1:1:0", "95:1:0:0", priced, String.raw`\$19`], ["95:1:0:0", "95:1:1:0", unpriced, "6 SUI"],
  ] as const) {
    await t.test(`the buy at ${buy} settles at ${settled.usd}`, async (each) => {
      let answer: (page: Response) => void = () => undefined;
      const { line, lands, queries } = await homeLine(each, { answer: () => new Promise((resolve) => { answer = resolve; }) });
      const mine = event(buy, 0, MOONCAT, { quote: settled });
      const latest = { id: buy, position: buy, side: "buy", usd: "32", amount: 10, pay: "SUI", atMs: NOW, coin: mine.coin, actor: ME, big: false, expiresAt: NOW + MINUTE } as unknown as NonNullable<Parameters<typeof useSettledTrade>[0]>;
      let desktop: ReturnType<typeof desktopBuyOf> = null;
      function Header() {
        const trade = useSettledTrade(latest);
        useEffect(() => { desktop = desktopBuyOf(tickerTrade(trade, tapeNamesNow())); });
        return null;
      }
      const header = createRoot(document.createElement("div"));
      each.after(() => act(async () => header.unmount()));
      await act(async () => header.render(withQueryClient(queries, <Header />)));
      await lands(0, { id: buy, position: buy, side: "buy", usd: "32", coin: mine.coin });
      assert.match(`${line()} ${desktop!.amount}`, /\$32.* \$32/);
      const rows = [mine, event(sell, 0, MOONCAT, { kind: "trade_sell" })];
      await act(async () => answer(await list(...sell > buy ? rows.toReversed() : rows)()));
      await waitFor(() => new RegExp(`bought.*${shown}`).test(line()), "the settled amount");
      assert.match(desktop!.amount, new RegExp(`^${shown}`));
    });
  }
});

test("a buy settled in two coins shows its whole dollars alone, or no amount while a part has none", async (t) => {
  const sui = { atoms: "6000000000", usd: "18.00", usd_complete: true, quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9 };
  const usdc = { atoms: "5000000", usd: "5.00", usd_complete: true, quote_type: "0xa::usdc::USDC", quote_symbol: "USDC", quote_decimals: 6 };
  for (const [second, amount, detail] of [[usdc, "$23", "$23"], [{ ...usdc, usd: null, usd_complete: false }, "", null]] as const) {
    let answer: (page: Response) => void = () => undefined;
    const { lands, queries } = await homeLine(t, { answer: () => new Promise((resolve) => { answer = resolve; }) });
    const rows = [event("95:1:1:0", 0, MOONCAT, { quote: second }), event("95:1:0:0", 0, MOONCAT, { quote: sui })];
    const latest = { id: "95:1:0:0", position: "95:1:0:0", side: "buy", usd: "32", amount: 10, pay: "SUI", atMs: NOW, coin: rows[1]!.coin, actor: ME, big: false, expiresAt: NOW + MINUTE } as unknown as NonNullable<Parameters<typeof useSettledTrade>[0]>;
    let shown: ReturnType<typeof tickerTrade> = null;
    function Header() {
      const trade = useSettledTrade(latest);
      useEffect(() => { shown = tickerTrade(trade, tapeNamesNow()); });
      return null;
    }
    const header = createRoot(document.createElement("div"));
    await act(async () => header.render(withQueryClient(queries, <Header />)));
    assert.equal(tradeAmount(shown!, "detail"), "$32 (10 SUI)");
    await lands(0, { id: "95:1:0:0", position: "95:1:0:0", side: "buy", usd: "32", coin: rows[1]!.coin });
    await act(async () => answer(await list(...rows)()));
    await waitFor(() => desktopBuyOf(shown)!.amount === amount, "the settled amount");
    assert.equal(tradeAmount(shown!, "detail"), detail);
    await act(async () => header.unmount());
  }
});

test("a name the line knows goes as soon as the list names nobody on that trade", async (t) => {
  let answer: (page: Response) => void = () => undefined;
  const { line, lands } = await homeLine(t, { answer: () => new Promise((resolve) => { answer = resolve; }) });
  const mine = event("95:1:0:0", 0, wallet(OTHER), { quote: null });
  await act(async () => learnTapeName("95:1:0:0", { callsign: "mooncat", avatarUrl: null }, Date.now() - 5_000));
  await lands(0, { id: "95:1:0:0", position: "95:1:0:0", side: "buy", coin: mine.coin });
  assert.match(line(), /mooncat/);
  await act(async () => answer(await list(mine)()));
  await waitFor(() => !/mooncat/.test(line()), "the name to go");
  await act(async () => learnTapeName("95:1:0:0", { callsign: "mooncat", avatarUrl: null }, Date.now() - 4_000));
  assert.doesNotMatch(line(), /mooncat/, "an older answer that comes late doesn't bring it back");
  await act(async () => learnTapeName("95:1:0:0", { callsign: "mooncat", avatarUrl: null }, Date.now() + 1));
  assert.match(line(), /mooncat/, "one surely given later does");
});

test("the live line's trader goes with the device's names, and once the read is too old to vouch for them", async (t) => {
  const { line } = await homeLine(t, { answer: list(event("95:1:0:0", 5_000, MOONCAT)) });
  await waitFor(() => /mooncat/.test(line()), "the trader's name");
  await act(async () => setTapeNamesEnabled(false));
  assert.match(line(), /^QA traderbought/);
  await act(async () => setTapeNamesEnabled(true));
  assert.match(line(), /^Qmooncat/);
  await act(async () => { expireTapeNames(Date.now() + ANSWER_TTL_MS); });
  assert.deepEqual(tapeNamesWanted(), ["95:1:0:0"], "asked about again, as the trade on show");
  await act(async () => learnTapeName("95:1:0:0", null));
  assert.match(line(), /^QA traderbought/, "they went private");
});

test("a focused line keeps its trade, never the amount it executed at once the trade has settled", async (t) => {
  for (const newer of [false, true]) {
    let answer: (page: Response) => void = () => undefined;
    const { line, page, lands } = await homeLine(t, { answer: () => new Promise((resolve) => { answer = resolve; }) });
    const row = event("95:1:0:0", 0, MOONCAT, { quote: { atoms: "6000000000", usd: "18.00", usd_complete: true, quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9 } });
    await lands(0, { id: "95:1:0:0", side: "buy", usd: "32", coin: row.coin });
    const link = page.querySelector<HTMLAnchorElement>("[data-home-live-trade] a")!;
    Object.defineProperty(link, "matches", { value: () => true });
    await act(async () => link.focus());
    if (newer) await lands(0, { id: "96:1:0:0" });
    assert.match(line(), /boughtQCAT\$32/);
    await act(async () => answer(await list(row)()));
    await waitFor(() => /boughtQCAT\$18/.test(line()), "the settled amount");
    assert.match(link.getAttribute("aria-label")!, /\$18/);
    await act(async () => link.blur());
    assert.match(line(), newer ? /soldCAT\$36/ : /boughtQCAT\$18/);
  }
});

test("a focused line lets go of a trade that may be the viewer's when balances hide", async (t) => {
  const { line, page } = await homeLine(t, { answer: never, account: null });
  const link = page.querySelector<HTMLAnchorElement>("[data-home-live-trade] a")!;
  Object.defineProperty(link, "matches", { value: () => true });
  await act(async () => link.focus());
  assert.match(line(), /\$42/);
  await act(async () => setShellPref("amountsHidden", true));
  assert.doesNotMatch(page.textContent, /\$42/);
});

test("a focused line lets go of a trade once its wallet is known to be the viewer's", async (t) => {
  const { line, page, signIn } = await homeLine(t, { answer: list(event("95:1:0:0", MINUTE, wallet(OTHER))) });
  await waitFor(() => /0x99/.test(line()), "the newest trade");
  await act(async () => setShellPref("amountsHidden", true));
  const link = page.querySelector<HTMLAnchorElement>("[data-home-live-trade] a")!;
  Object.defineProperty(link, "matches", { value: () => true });
  await act(async () => link.focus());
  await signIn({ callsign: "me", wallets: [{ address: ME }] });
  assert.match(line(), /0x99/, "the same account read again is no reason to let go");
  await signIn({ callsign: "me", wallets: [{ address: ME }, { address: OTHER }] });
  assert.doesNotMatch(line(), /0x99/);
});

test("only the trade on the line is asked about again, and only while it is there", async (t) => {
  const { line, lands, leave, open } = await homeLine(t, { answer: list(event("95:1:0:0", 5_000, MOONCAT)) });
  await waitFor(() => /mooncat/.test(line()), "the newest trade");
  await lands(30_000, { position: "93:1:0:0" });
  assert.match(line(), /mooncat/, "an older trade that comes late is not news");
  await act(async () => { learnTapeName("93:1:0:0", null); expireTapeNames(Date.now() + ANSWER_TTL_MS - 4_000); });
  assert.deepEqual(tapeNamesWanted(), ["95:1:0:0"]);
  assert.match(line(), /mooncat/, "it keeps its name meanwhile");
  await leave();
  assert.deepEqual(tapeNamesWanted(), [], "nobody sees it any more");
  await open();
  assert.match(line(), /mooncat/, "the list is still as young as its names");
});

test("away from Home the Top 10 keeps its line, also once Home has read the day's trades", async (t) => {
  const { line, page, openOther } = await homeLine(t, { answer: list(event("95:1:0:0", 5_000, MOONCAT)) });
  await waitFor(() => /mooncat/.test(line()), "the newest trade");
  await openOther();
  assert.doesNotMatch(page.textContent, /mooncat|QCAT/);
  assert.match(page.textContent, /ONE/);
});

test("leaving Home before the list answers doesn't ask for it again on the way back", async (t) => {
  const { line, reads, leave, open } = await homeLine(t, { answer: never });
  assert.equal(reads(), 1);
  await leave();
  await open();
  assert.equal(reads(), 1);
  assert.match(line(), /A traderboughtQCAT/);
});

test("the live line asks the server once: not from a hidden page, and never again after a failure", async (t) => {
  const { line, reads, visibility, queries } = await homeLine(t, { answer: async () => new Response("", { status: 503 }), shown: false });
  assert.equal(reads(), 0);
  assert.match(line(), /A traderboughtQCAT/, "the board's own trade stands meanwhile");
  await visibility("visible");
  const state = () => queries.getQueryCache().find({ queryKey: liveTradesQuery().queryKey })!.state;
  await waitFor(() => state().status === "error", "the failed read");
  assert.equal(reads(), 1);
  await visibility("hidden");
  await visibility("visible");
  await act(async () => { onlineManager.setOnline(false); onlineManager.setOnline(true); });
  assert.deepEqual([reads(), state().fetchStatus], [1, "idle"]);
});
