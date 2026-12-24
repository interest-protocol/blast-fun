import assert from "node:assert/strict";
import test from "node:test";

import { HOME_PAGE_DEFAULT, type HomeCoinsPage } from "@blast/core/modules/social/contracts/home.ts";
import type { AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";

import { installTestDom, testEvent } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { environmentManager, timeoutManager } = await import("@tanstack/react-query");
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { HomeStrip } = await import("./HomeRankings.tsx");
const { usePhoneTicker } = await import("./use-phone-ticker.tsx");
const { trendingPageOptions } = await import("./use-trending-page.ts");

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

function PhoneStrip({ live }: Readonly<{ live: boolean }>) {
  return usePhoneTicker({ nowMs: NOW, live }).ticker;
}

/** The phone's strip, and the desktop row beside it over the same cache. No read here is ever answered. */
async function strips(t: import("node:test").TestContext, first: readonly object[], { live = false, desktop = false } = {}) {
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", (input: RequestInfo | URL) => {
    asked.push(String(input instanceof Request ? input.url : input));
    return new Promise<Response>(() => {});
  });
  const queries = createTestQueryClient({ queries: { gcTime: 600_000 } });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    queries.clear();
  });
  const read = (coins: readonly object[]) => act(async () => { queries.setQueryData(trendingPageOptions("24h", "trending", HOME_PAGE_DEFAULT).queryKey, pageOf(coins)); });
  await read(first);
  await act(async () => root.render(withQueryClient(queries, <AppRouterContext value={router}>
    <section>{desktop && <HomeStrip live={false} nowMs={NOW} trading={false} />}</section>
    <PhoneStrip live={live} />
  </AppRouterContext>)));
  const row = () => container.querySelector('ul[aria-label="Top 10 trending coins"]')!;
  return {
    read, row,
    reads: () => asked.filter((url) => url.includes("sort=trending")).length,
    desktop: () => [...container.querySelectorAll("section [data-rank]")].map((card) => [card.querySelector("b")?.textContent, card.querySelector(".k-delta")?.textContent, Boolean(card.querySelector("button"))]),
    phone: () => [...row().children].map((item) => [item.querySelector("b")?.textContent, item.querySelector(".k-delta")?.textContent, Boolean(item.querySelector("button"))]),
    names: () => [...row().children].map((item) => item.querySelector("b")?.textContent).join(" "),
    finger: (type: string, touches = 0) => act(async () => { row().dispatchEvent(testEvent(type, { touches: { length: touches } })); }),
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

test("the strip's order holds from the first touch until the swipe has come to rest", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pass = (ms: number) => act(async () => { t.mock.timers.tick(ms); });
  const { finger, names, read } = await strips(t, [coin("ONE", 300), coin("THREE", 200)]);
  await finger("touchstart", 1);
  await finger("pointercancel");
  await read([coin("THREE", 500), coin("ONE", 100)]);
  await pass(1_000);
  assert.equal(names(), "ONE THREE", "the browser took the pointer for the scroll; the finger is still down");
  await finger("touchend");
  await pass(150);
  await finger("scroll");
  await pass(150);
  assert.equal(names(), "ONE THREE", "still gliding");
  await pass(50);
  assert.equal(names(), "THREE ONE");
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
