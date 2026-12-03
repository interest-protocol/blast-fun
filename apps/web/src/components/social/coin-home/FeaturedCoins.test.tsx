import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";

import { QueryProvider } from "#web/lib/query/provider.tsx";
import { HOME_DEFAULT_QUERY, HOME_DEFAULT_WINDOW, type HomeCoin, type HomeCoinsByIds, type HomeCoinsPage } from "@blast/core/modules/social/contracts/home.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { installLiveSocket, liveTicket } from "../../../../test/fixtures/lib/live-socket.testing.ts";
import { FeaturedCoins } from "./FeaturedCoins";
import { featuredPages, featuredSnapshots, HOME_FEATURED_COINS } from "./featured-coins";
import { coinsByIdsQuery, discoverQuery } from "./home-client";

const router = { bfcacheId: "test", back() {}, forward() {}, refresh() {}, hmrRefresh() {}, push() {}, replace() {}, prefetch: async () => {} };

function featured(symbol: string, coinType: string, presaleId: string | null, marketCap: string, change: number): HomeCoin {
  return {
    presale_id: presaleId, coin_type: coinType, symbol, name: symbol, icon_url: null, decimals: 9,
    lifecycle: "migrated", venue: "cetus", tradable: true, opened_ms: null, launched_ms: null, launch_id: null,
    quote: { type: "0x2::sui::SUI", symbol: "SUI", decimals: 9 }, sale: null,
    price_usd: "0.01", price_as_of_ms: 500, change_24h_bps: change, holders: 120, holders_as_of_ms: null, fdv_usd: null, spark: [],
    mobile_market: { market_cap_usd: marketCap, change_1h_bps: null },
    activity: { scope: "pool", window: "24h", from_ms: 0, to_ms: 1, participants: 0, events: 0,
      buyers: 0, sellers: 0, backers: 0, claimers: 0, bought: [], sold: [], committed: [], latest_ms: null, preview: [] },
    top_holders: { holders: [], share_bps: null }, discussion: { posts: 0 }, rank: { score: 0, why: "" },
  };
}

test("Home features only NOGAS and JOEY, opens on a random one, and leads each with its market cap", async (t) => {
  const dom = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const live = installLiveSocket();
  t.mock.method(globalThis, "fetch", async () => liveTicket());
  const [nogasSale, joeyType] = HOME_FEATURED_COINS;
  const coins = [
    { ...featured("NOGAS", "0x34c1749c40571ae39c8253faf89aa28cb30e18cf7b2823106f327dc6ed8edf1c::nogas::NOGAS", nogasSale, "84213", 1250), dex_volume: { usd: "12000", usd_complete: true, venues: { cetus: { usd: "12000", usd_complete: true }, bluefin: { usd: "0", usd_complete: true } } } },
    featured("JOEY", joeyType, null, "12000", -300),
  ];
  const read: HomeCoinsByIds = { coins, missing: [], window: HOME_DEFAULT_WINDOW, clock_ms: 1000, as_of: { checkpoint: 1, timestamp_ms: 500, lag_ms: 0 }, pool_volumes: {} };

  for (const [random, first] of [[0.9, "NOGAS"], [0.1, "JOEY"]] as const) {
    const client = new QueryClient();
    client.setQueryData(coinsByIdsQuery(HOME_FEATURED_COINS, HOME_DEFAULT_WINDOW, undefined, true).queryKey, read);
    t.mock.method(Math, "random", () => random);
    const host = dom.document.createElement("div");
    dom.document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(
      <AppRouterContext value={router}><QueryProvider client={client}>
        <FeaturedCoins nowMs={1000} trading />
      </QueryProvider></AppRouterContext>,
    ));
    // Where two fit, the row shows both at once, in the same order as the carousel that takes over on narrow screens.
    const row = [...host.querySelectorAll("section > div:first-child > div > .card")];
    assert.equal(row.length, 2);
    assert.match(row[0]?.querySelector("a")?.textContent ?? "", new RegExp(first));
    const slides = [...host.querySelectorAll("[data-slide-key]")];
    assert.equal(slides.length, 2);
    assert.equal(slides[0]?.querySelector("a")?.textContent, first, `Math.random ${random} opens on ${first}`);
    const nogas = slides.find((slide) => slide.textContent?.includes("NOGAS"));
    assert.match(nogas?.textContent ?? "", /\$84\.2K/);
    assert.match(nogas?.textContent ?? "", /\+12\.5%/);
    assert.match(nogas?.textContent ?? "", /\$12K vol/, "the 24h volume follows the move");
    assert.doesNotMatch(slides.find((slide) => slide.textContent?.includes("JOEY"))?.textContent ?? "", /vol/, "no volume line without a trade");
    assert.ok(nogas?.querySelector('button[aria-label="Buy NOGAS"]'));
    // Trading off: the slides keep their figures and draw no Buy.
    await act(async () => root.render(
      <AppRouterContext value={router}><QueryProvider client={client}>
        <FeaturedCoins nowMs={1000} trading={false} />
      </QueryProvider></AppRouterContext>,
    ));
    assert.equal(host.querySelector("button[aria-label^='Buy']"), null);
    assert.match(host.textContent ?? "", /\$84\.2K/);
    await act(async () => root.unmount());
    host.remove();
    client.clear();
    t.mock.restoreAll();
    t.mock.method(globalThis, "fetch", async () => liveTicket());
  }
  live.restore();
});

test("before its read lands the carousel holds two skeleton slides; a failed read says so in their space and Retry waits again", async (t) => {
  const dom = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const live = installLiveSocket();
  // The ids read fails (its answer is no Home read); the stream ticket still answers.
  t.mock.method(globalThis, "fetch", async () => liveTicket());
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const host = dom.document.createElement("div");
  dom.document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(
    <AppRouterContext value={router}><QueryProvider client={client}>
      <FeaturedCoins nowMs={1000} trading />
    </QueryProvider></AppRouterContext>,
  ));
  const key = coinsByIdsQuery(HOME_FEATURED_COINS, HOME_DEFAULT_WINDOW, undefined, true).queryKey;
  const section = host.querySelector('section[aria-label="Featured coins"]');
  assert.ok(section, "the space is held, not given back");
  assert.equal(section?.getAttribute("aria-busy"), "true");
  assert.equal(section?.querySelectorAll("[data-slide-key] > [aria-hidden=true]").length, 2);
  await waitFor(() => client.getQueryState(key)?.status === "error", "the ids read fails");
  await waitFor(() => section?.querySelector('[role="alert"]') !== null, "the failure shows");
  assert.match(section?.querySelector('[role="alert"]')?.textContent ?? "", /Coins couldn’t load/);
  assert.equal(section?.getAttribute("aria-busy"), null, "a failed read is not busy");
  assert.equal(section?.querySelector("a"), null, "no slide claims a coin it has not read");
  // Retry starts another read (left hanging here): the skeletons and the busy flag come back.
  t.mock.restoreAll();
  t.mock.method(globalThis, "fetch", () => new Promise<Response>(() => {}));
  const retry = [...section?.querySelectorAll("button") ?? []].find((button) => button.textContent === "Retry");
  assert.ok(retry, "the failure offers Retry");
  await act(async () => retry?.click());
  await waitFor(() => section?.getAttribute("aria-busy") === "true", "Retry waits again");
  assert.equal(section?.querySelector('[role="alert"]'), null);
  assert.equal(section?.querySelectorAll("[data-slide-key] > [aria-hidden=true]").length, 2);
  await act(async () => root.unmount());
  host.remove();
  client.clear();
  live.restore();
});

test("a featured coin on the list below takes the list's read, so both show the same 24h move", async (t) => {
  const [nogasSale, joeyType] = HOME_FEATURED_COINS;
  const own = [featured("NOGAS", "0x1::nogas::NOGAS", nogasSale, "84213", 1250), featured("JOEY", joeyType, null, "12000", -77)];
  const listed = featured("JOEY", joeyType, null, "11900", -82);
  const page = { coins: [listed], as_of: { checkpoint: 9, timestamp_ms: 900, lag_ms: 0 } } as unknown as HomeCoinsPage;
  assert.deepEqual(featuredSnapshots(own, 4, page), [{ coin: own[0], checkpoint: 4, buy: own[0] }, { coin: listed, checkpoint: 9, buy: listed }]);
  // An older list row still draws the figures, but the newer featured read decides Buy.
  assert.equal(featuredSnapshots(own, 12, page)[1]?.buy, own[1]);
  assert.equal(featuredSnapshots(own, 12, page)[1]?.coin, listed);
  assert.deepEqual(featuredSnapshots(own, 4, undefined).map(({ checkpoint }) => checkpoint), [4, 4]);

  const dom = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const live = installLiveSocket();
  t.mock.method(globalThis, "fetch", async () => liveTicket());
  t.mock.method(Math, "random", () => 0.9);
  const client = new QueryClient();
  const read: HomeCoinsByIds = { coins: own, missing: [], window: HOME_DEFAULT_WINDOW, clock_ms: 1000, as_of: { checkpoint: 4, timestamp_ms: 500, lag_ms: 0 }, pool_volumes: {} };
  client.setQueryData(coinsByIdsQuery(HOME_FEATURED_COINS, HOME_DEFAULT_WINDOW, undefined, true).queryKey, read);
  const host = dom.document.createElement("div");
  dom.document.body.append(host);
  const root = createRoot(host);
  const render = () => act(async () => root.render(
    <AppRouterContext value={router}><QueryProvider client={client}>
      <FeaturedCoins listQuery={HOME_DEFAULT_QUERY} nowMs={1000} trading />
    </QueryProvider></AppRouterContext>,
  ));
  await render();
  assert.match(host.textContent ?? "", /−0\.77%|-0\.77%/, "its own read until the list has the coin");
  const listKey = discoverQuery(HOME_DEFAULT_QUERY, true).queryKey;
  await act(async () => { client.setQueryData(listKey, page); });
  assert.match(host.textContent ?? "", /−0\.77%|-0\.77%/, "a cached page with no list on screen is ignored");
  // The list mounts and watches its read: the card follows it without a read of its own.
  const unwatch = await act(async () => new QueryObserver(client, { queryKey: listKey, enabled: false }).subscribe(() => {}));
  assert.match(host.textContent ?? "", /−0\.82%|-0\.82%/);
  assert.doesNotMatch(host.textContent ?? "", /0\.77%/);
  // A failed refresh keeps the list's old page: the card goes back to its own read until the list reads again.
  const entry = client.getQueryCache().find({ queryKey: listKey, exact: true });
  await act(async () => { entry?.setState({ status: "error", error: new Error("offline") }); });
  assert.match(host.textContent ?? "", /−0\.77%|-0\.77%/, "a failed list refresh does not hold the card");
  await act(async () => { client.setQueryData(listKey, page); });
  assert.match(host.textContent ?? "", /−0\.82%|-0\.82%/);
  await act(async () => unwatch());
  assert.match(host.textContent ?? "", /−0\.77%|-0\.77%/, "the list hides: back to the card's own read");
  await act(async () => root.unmount());
  host.remove();
  client.clear();
  live.restore();
});

test("past two coins, the wide bar rotates pairs and a lone last coin gets a page of its own", () => {
  assert.deepEqual(featuredPages(["a", "b"]), [["a", "b"]]);
  assert.deepEqual(featuredPages(["a", "b", "c"]), [["a", "b"], ["c"]]);
  assert.deepEqual(featuredPages(["a", "b", "c", "d"]), [["a", "b"], ["c", "d"]]);
  assert.deepEqual(featuredPages([]), []);
});
