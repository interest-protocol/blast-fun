import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";

import { QueryProvider } from "#web/lib/query/provider.tsx";
import { HOME_DEFAULT_QUERY, HOME_DEFAULT_WINDOW, type HomeCoin, type HomeCoinsByIds, type HomeCoinsPage } from "@blast/core/modules/social/contracts/home.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { installLiveSocket, liveTicket } from "../../../../test/fixtures/lib/live-socket.testing.ts";
import { newestHomeCoin, newestHomeRows } from "./home-market-rows";
import { homeVolume } from "./home-model";
import type { HomeRankSnapshot } from "@blast/core/web/contracts/home-rank.ts";
import { coinsByIdsQuery, discoverQuery } from "./home-client";

// Load the production lineup in this isolated test process before the component reads its build-time setting.
const qsuiCoinType = "0xb5d52b6fc4cfcd15ec65ebfb10437709057b0d0aa6d69f1d0f885dea9eeaceb8::qsui::QSUI";
const previous = process.env.NEXT_PUBLIC_BLAST_HOME_FEATURED_COIN;
process.env.NEXT_PUBLIC_BLAST_HOME_FEATURED_COIN = qsuiCoinType;
const { featuredPages, HOME_FEATURED_COINS, shuffledFeaturedIds } = await import("./featured-coins");
const { FeaturedCoins } = await import("./FeaturedCoins");
if (previous === undefined) delete process.env.NEXT_PUBLIC_BLAST_HOME_FEATURED_COIN;
else process.env.NEXT_PUBLIC_BLAST_HOME_FEATURED_COIN = previous;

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

test("all six carousel orders are possible without shuffling the request", (t) => {
  assert.equal(HOME_FEATURED_COINS[2], qsuiCoinType);
  const original = [...HOME_FEATURED_COINS];
  const orders = new Set<string>();
  for (const last of [0.1, 0.5, 0.9]) {
    for (const middle of [0.1, 0.9]) {
      const draws = [last, middle];
      t.mock.method(Math, "random", () => draws.shift()!);
      const order = shuffledFeaturedIds();
      t.mock.restoreAll();
      assert.deepEqual([...order].sort(), [...original].sort());
      orders.add(order.join(","));
    }
  }
  assert.equal(orders.size, 6);
  assert.deepEqual(HOME_FEATURED_COINS, original);
});

test("Home features NOGAS, JOEY and QSUI, opens on a random one, and leads each with its market cap", async (t) => {
  const dom = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const live = installLiveSocket();
  t.mock.method(globalThis, "fetch", async () => liveTicket());
  const [nogasSale, joeyType, qsuiType] = HOME_FEATURED_COINS;
  const coins = [
    { ...featured("NOGAS", "0x34c1749c40571ae39c8253faf89aa28cb30e18cf7b2823106f327dc6ed8edf1c::nogas::NOGAS", nogasSale, "84213", 1250), dex_volume: { usd: "12000", usd_complete: true, venues: { cetus: { usd: "12000", usd_complete: true }, bluefin: { usd: "0", usd_complete: true } } } },
    featured("JOEY", joeyType, null, "12000", -300),
    { ...featured("QSUI", qsuiType, null, "8207", 50500), name: "Quantum Sui", verified_team: true },
  ];
  const read: HomeCoinsByIds = { coins, missing: [], window: HOME_DEFAULT_WINDOW, clock_ms: 1000, as_of: { checkpoint: 1, timestamp_ms: 500, lag_ms: 0 }, pool_volumes: {} };

  for (const [random, first] of [[0.1, "JOEY"], [0.4, "QSUI"], [0.9, "NOGAS"]] as const) {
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
    const pages = [...host.querySelectorAll('[aria-label="Featured coin pairs"] > [data-slide-key]')];
    const slides = [...host.querySelectorAll('[role="group"][aria-label="Featured coins"] > [data-slide-key]')];
    assert.deepEqual(pages.map(page => page.querySelectorAll(".card").length), [2, 1]);
    const symbols = slides.map(slide => slide.querySelector("a")?.textContent);
    const wideSymbols = pages.flatMap(page => [...page.querySelectorAll(".card")].map(card => card.querySelector("a")?.textContent));
    assert.deepEqual(wideSymbols, symbols);
    assert.deepEqual([...symbols].sort(), ["JOEY", "NOGAS", "QSUI"]);
    assert.equal(symbols[0], first, `Math.random ${random} opens on ${first}`);
    const qsui = slides.find(slide => slide.textContent?.includes("QSUI"));
    assert.equal(qsui?.querySelector("a")?.getAttribute("href"), `/coin/${encodeURIComponent(qsuiType)}`);
    assert.ok(qsui?.querySelector('[aria-label="Known deployer"]'));
    assert.ok(qsui?.querySelector('button[aria-label="Buy QSUI"]'));
    const nogas = slides.find((slide) => slide.textContent?.includes("NOGAS"));
    assert.match(nogas?.textContent ?? "", /\$84\.2K/);
    assert.match(nogas?.textContent ?? "", /\+12\.5%/);
    assert.match(nogas?.textContent ?? "", /\$12K vol/, "the 24h volume follows the move");
    assert.doesNotMatch(slides.find((slide) => slide.textContent?.includes("JOEY"))?.textContent ?? "", /vol/, "no volume line without a trade");
    assert.ok(nogas?.querySelector('button[aria-label="Buy NOGAS"]'));
    // A refresh in another response order keeps the same carousel order.
    await act(async () => {
      client.setQueryData(coinsByIdsQuery(HOME_FEATURED_COINS, HOME_DEFAULT_WINDOW, undefined, true).queryKey, {
        ...read, coins: [...coins].reverse(),
      });
    });
    const refreshed = host.querySelectorAll('[role="group"][aria-label="Featured coins"] > [data-slide-key]');
    assert.deepEqual([...refreshed].map(slide => slide.querySelector("a")?.textContent), symbols);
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

test("before its read lands the carousel holds three skeleton slides; a failed read says so in their space and Retry waits again", async (t) => {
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
  assert.equal(section?.querySelectorAll('[role="group"][aria-label="Featured coins"] > [data-slide-key] > [aria-hidden=true]').length, 3);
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
  assert.equal(section?.querySelectorAll('[role="group"][aria-label="Featured coins"] > [data-slide-key] > [aria-hidden=true]').length, 3);
  await act(async () => root.unmount());
  host.remove();
  client.clear();
  live.restore();
});

test("a featured coin and its list row draw one newest read, even when the list's loaded rows lack the coin", async (t) => {
  const [nogasSale, joeyType] = HOME_FEATURED_COINS;
  const own = [featured("NOGAS", "0x1::nogas::NOGAS", nogasSale, "84213", 1250), featured("JOEY", joeyType, null, "12000", -77)];
  const later = featured("JOEY", joeyType, null, "11900", -82);
  const other = featured("OTHER", "0x2::other::OTHER", null, "500", 10);
  const stamp = (checkpoint: number) => ({ checkpoint, timestamp_ms: checkpoint * 100, lag_ms: 0 });
  const read: HomeCoinsByIds = { coins: own, missing: [], window: HOME_DEFAULT_WINDOW, clock_ms: 1000, as_of: stamp(4), pool_volumes: {} };
  // Page 1 is loaded and lacks JOEY; page 2, read later, holds it.
  const pageOne = { coins: [other], as_of: stamp(9) } as unknown as HomeCoinsPage;
  const pageTwo = { coins: [later], as_of: stamp(12) } as unknown as HomeCoinsPage;

  // The shared rule: newest checkpoint, then newest read time; the list row and the card take the same coin.
  const rows = newestHomeRows([read, pageOne, pageTwo], undefined);
  assert.equal(rows.get(joeyType)?.coin, later);
  assert.equal(rows.get(joeyType)?.checkpoint, 12);
  const olderRow = { ...own[1]!, change_24h_from_ms: 1, readCheckpoint: 4, readAsOf: 400 };
  const drawn = newestHomeCoin(rows, olderRow) as typeof olderRow;
  assert.equal(drawn.change_24h_bps, -82, "an older list row takes the newer read");
  assert.equal("change_24h_from_ms" in drawn, false, "nothing from the older read survives");
  assert.equal(newestHomeCoin(rows, olderRow), drawn, "the same row while neither read changes");
  const newerRow = { ...later, readCheckpoint: 12, readAsOf: 1200 };
  assert.equal(newestHomeCoin(newestHomeRows([read], undefined), newerRow), newerRow, "an older read never replaces a newer row");
  const rankedRow = { ...olderRow, metrics: { coin_type: joeyType, lifecycle: "open", venue: "cetus" } } as unknown as typeof olderRow;
  assert.equal(newestHomeCoin(rows, rankedRow), rankedRow, "a rank row for another lifecycle keeps the row as read");
  // A ranked row the list's page lacks shows the full coin, with its move and Buy, as the card does.
  const rankOnly = { rankOnly: true, coin_type: joeyType, presale_id: null, lifecycle: later.lifecycle, venue: later.venue,
    metrics: { key: joeyType, coin_type: joeyType, lifecycle: later.lifecycle, venue: later.venue } } as unknown as Parameters<typeof newestHomeCoin>[1];
  const promoted = newestHomeCoin(rows, rankOnly) as typeof olderRow;
  assert.equal("rankOnly" in promoted, false);
  assert.equal(promoted.change_24h_bps, -82);
  assert.equal((promoted as { metrics?: unknown }).metrics, (rankOnly as { metrics: unknown }).metrics, "it keeps its rank metrics");
  assert.equal("rankOnly" in newestHomeCoin(rows, { ...rankOnly, readAsOf: 5000 } as typeof rankOnly), true, "never from a read older than its page");
  // A read's own value at least as new as a held one beats it.
  const heldRead = { ...pageTwo, as_of: stamp(30), coins: [{ ...later, change_24h_bps: -99, retainedMarketAsOf: 100 }] };
  assert.equal(newestHomeRows([pageTwo, heldRead], undefined).get(joeyType)?.coin.change_24h_bps, -82);
  // An own read older than the held value never wins over it (an inactive page kept from long ago).
  const heldLater = { ...heldRead, coins: [{ ...later, change_24h_bps: -99, retainedMarketAsOf: 2000 }] };
  assert.equal(newestHomeRows([pageTwo, heldLater], undefined).get(joeyType)?.coin.change_24h_bps, -99);
  const heldRow = { ...later, change_24h_bps: -99, retainedMarketAsOf: 2000, readCheckpoint: 30, readAsOf: 3000 };
  assert.equal(newestHomeCoin(newestHomeRows([pageTwo], undefined), heldRow), heldRow, "an older page never redraws a held row");
  // A live rank row gives both the same volume figure.
  const rank = { rows: [{ key: joeyType, volume_source: "dex_volume", volume_usd: "4200", volume_complete: true, volume_below_cent: false }] } as unknown as HomeRankSnapshot;
  assert.equal(homeVolume(later, newestHomeRows([pageTwo], rank).get(joeyType)?.metrics).text, "$4.2K");

  const dom = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const live = installLiveSocket();
  t.mock.method(globalThis, "fetch", async () => liveTicket());
  t.mock.method(Math, "random", () => 0.9);
  const client = new QueryClient();
  client.setQueryData(coinsByIdsQuery(HOME_FEATURED_COINS, HOME_DEFAULT_WINDOW, undefined, true).queryKey, read);
  const host = dom.document.createElement("div");
  dom.document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(
    <AppRouterContext value={router}><QueryProvider client={client}>
      <FeaturedCoins nowMs={1000} trading />
    </QueryProvider></AppRouterContext>,
  ));
  assert.match(host.textContent ?? "", /−0\.77%|-0\.77%/, "its own read while no other read holds the coin");
  await act(async () => { client.setQueryData(discoverQuery(HOME_DEFAULT_QUERY, true).queryKey, pageOne); });
  assert.match(host.textContent ?? "", /−0\.77%|-0\.77%/, "a list page without the coin changes nothing");
  await act(async () => { client.setQueryData(discoverQuery({ ...HOME_DEFAULT_QUERY, page: 2 }, true).queryKey, pageTwo); });
  assert.match(host.textContent ?? "", /−0\.82%|-0\.82%/, "the newer page that holds the coin wins, as on its list row");
  // A newer featured read wins back, for the list row too: neither side falls back to an older read.
  await act(async () => { client.setQueryData(coinsByIdsQuery(HOME_FEATURED_COINS, HOME_DEFAULT_WINDOW, undefined, true).queryKey, { ...read, as_of: stamp(20) }); });
  assert.match(host.textContent ?? "", /−0\.77%|-0\.77%/);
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
