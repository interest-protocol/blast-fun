import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";

import { QueryProvider } from "#web/lib/query/provider.tsx";
import { HOME_DEFAULT_QUERY, HOME_PAGE_DEFAULT, type HomeCoinsPage, type HomeQuery, type HomeCoin } from "@blast/core/modules/social/contracts/home.ts";
import { homeBuyRoute, homeCoinKey, tradeCoinOf } from "./home-model";
import { installTestDom, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { isHomeRankQuery, projectHomeRank, useHomeRank, type HomeRankRow } from "./use-home-rank";
import type { HomeRankSnapshot } from "@blast/core/web/contracts/home-rank.ts";
import { installLiveSocket, liveTicket, LIVE_TICKET_PATH } from "../../../../test/fixtures/lib/live-socket.testing.ts";
import { trendingPageOptions, useTrendingPage } from "../app-home/use-trending-page.ts";
import { liveFigures } from "../app-home/app-home-model.ts";

const coin: HomeCoin = {
  presale_id: null, coin_type: "0x1::fixture::TEST", symbol: "TEST", name: "A long fixture token name",
  icon_url: null, decimals: 9, lifecycle: "migrated", venue: "cetus", tradable: true,
  opened_ms: null, launched_ms: null, launch_id: null, quote: { type: "0x2::sui::SUI", symbol: "SUI", decimals: 9 }, sale: null,
  price_usd: null, price_as_of_ms: null, change_24h_bps: null, holders: null,
  holders_as_of_ms: null, fdv_usd: null, spark: [],
  activity: { scope: "pool", window: "24h", from_ms: 0, to_ms: 1, participants: 0, events: 0,
    buyers: 0, sellers: 0, backers: 0, claimers: 0, bought: [], sold: [], committed: [], latest_ms: null, preview: [] },
  top_holders: { holders: [], share_bps: null }, discussion: { posts: 0 }, rank: { score: 0, why: "" },
};

const router = { bfcacheId: "test", back() {}, forward() {}, refresh() {}, hmrRefresh() {}, push() {}, replace() {}, prefetch: async () => {} };

test("a newer Home price revalues each supply independently and preserves missing values", async () => {
  const { coinAtPrice } = await import("./live-market");
  const base: HomeCoin = { ...coin, price_usd: "1", price_as_of_ms: 500, fdv_usd: "100.00",
    change_24h_bps: 0, mobile_market: { market_cap_usd: "45.00", change_1h_bps: 0 },
    live_inputs: { total_supply: "100000000000", circulating_supply: "45000000000", open_1h_usd: "0.5",
      open_24h_usd: "1", baselines_until_ms: 1000 } };
  const tick = { coin_type: base.coin_type, usd_price: "2", as_of_ms: 600 };
  const next = coinAtPrice(base, tick);
  assert.equal(next.fdv_usd, "200.00");
  assert.equal(next.change_24h_bps, 10_000);
  assert.deepEqual(next.mobile_market, { market_cap_usd: "90.00", change_1h_bps: 30_000 });
  assert.equal(coinAtPrice(base, { ...tick, as_of_ms: 400 }), base);
  assert.equal(coinAtPrice(base, { ...tick, as_of_ms: 1000 }).change_24h_bps, 0);
  const rolling = { ...base, live_inputs: { ...base.live_inputs!, open_24h_until_ms: 600 } };
  const expiredDay = coinAtPrice(rolling, tick);
  assert.equal(expiredDay.change_24h_bps, 0);
  assert.equal(expiredDay.mobile_market?.change_1h_bps, 30_000);
  const unknown = coinAtPrice({ ...base, live_inputs: { ...base.live_inputs!, circulating_supply: null } }, tick);
  assert.equal(unknown.mobile_market?.market_cap_usd, null);
});

// Fails if a stray tick paints a price on a sale that has not settled.
test("a price tick leaves an opening-round curve and a live presale unpriced; a migrated sale still takes it", async () => {
  const { coinAtPrice } = await import("./live-market");
  const tick = { coin_type: coin.coin_type, usd_price: "2", as_of_ms: 600 };
  const round: HomeCoin = { ...coin, curve: { lifecycle: "opening_round", progress_bps: null, quote_remaining: null } };
  const presale: HomeCoin = { ...coin, presale_id: "0xsale", lifecycle: "open" };
  assert.equal(coinAtPrice(round, tick), round);
  assert.equal(coinAtPrice(presale, tick), presale);
  assert.equal(coinAtPrice({ ...presale, lifecycle: "migrated" }, tick).price_usd, "2");
});

test("Buy picks the coin's own way in: its curve, its open sale, or the swap once it trades on a pool", () => {
  const launch = "0x" + "a".repeat(64);
  const curve: HomeCoin = { ...coin, lifecycle: "live", venue: "blast", launch_id: launch, curve: { lifecycle: "live", progress_bps: 4000, quote_remaining: "1" } };
  const sale: HomeCoin = { ...coin, lifecycle: "open", venue: "blast", presale_id: "0xsale", sale: { start_ms: 100, end_ms: 900, raise_target: "10", raised: "1", participants: 1 } };
  assert.equal(homeBuyRoute(curve, 500), "curve");
  assert.equal(homeBuyRoute({ ...curve, curve: { ...curve.curve!, lifecycle: "migration_ready" } }, 500), null);
  assert.equal(homeBuyRoute(coin, 500), "swap");
  assert.equal(homeBuyRoute({ ...coin, tradable: false }, 500), null);
  assert.equal(homeBuyRoute(sale, 500), "join");
  assert.equal(homeBuyRoute(sale, 50), null, "not open yet");
  assert.equal(homeBuyRoute(sale, 900), null, "ended");

  // The curve buy names its launch, the join its quote; the swap carries only the coin.
  assert.equal(tradeCoinOf(curve, "curve").launch_id, launch);
  assert.deepEqual(
    [tradeCoinOf(sale, "join").in_presale, tradeCoinOf(sale, "join").quote_symbol, tradeCoinOf(sale, "join").quote_type],
    [true, "SUI", "0x2::sui::SUI"],
  );
  assert.deepEqual(Object.keys(tradeCoinOf(coin, "swap")).sort(), ["coin_type", "decimals", "icon_url", "name", "presale_id", "symbol", "usd_price"]);
});

test("only the first ten unfiltered public Trending rows for supported windows subscribe", () => {
  const pilot: HomeQuery = { ...HOME_DEFAULT_QUERY, sort: "trending", presales: true, window: "1h" };
  assert.ok(isHomeRankQuery(pilot));
  assert.ok(isHomeRankQuery({ ...pilot, window: "24h" }));
  for (const change of [
    { window: "5m" }, { window: "6h" }, { presales: false }, { limit: 5 }, { page: 2 }, { cursor: "cursor" },
    { stage: "almost" }, { sort: "relevant" }, { minParticipants: 1 }, { age: "24h" },
    { tradable: true }, { knownDeployer: true }, { ranked: true },
  ] satisfies Partial<HomeQuery>[]) assert.equal(isHomeRankQuery({ ...pilot, ...change }), false);
});

for (const window of ["1h", "24h"] as const) test(`Home desktop Trending (${window}) keeps the right paid seats and rejects an out-of-date trade route`, async (t) => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { env } = process;
  const flag = env.NEXT_PUBLIC_BLAST_HOME_RANK_STREAM_ENABLED;
  env.NEXT_PUBLIC_BLAST_HOME_RANK_STREAM_ENABLED = "true";
  const client = new QueryClient();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const live = installLiveSocket();
  t.after(async () => {
    await act(() => root.unmount());
    host.remove();
    client.clear();
    live.restore();
    if (flag === undefined) delete env.NEXT_PUBLIC_BLAST_HOME_RANK_STREAM_ENABLED;
    else env.NEXT_PUBLIC_BLAST_HOME_RANK_STREAM_ENABLED = flag;
  });
  const coins = ["1", "2", "3"].map((id) => ({ ...coin, activity: { ...coin.activity, window }, coin_type: `0x${id.repeat(64)}::coin::COIN`, symbol: `TEST${id}` }));
  const [first, second, third] = coins;
  assert.ok(first && second && third);
  const expires = Date.now() + 60_000;
  const page: HomeCoinsPage = { coins: [first, { ...second, promoted_until_ms: expires }, third], total: 3, page: 1, pages: 1, next_cursor: null, window,
    clock_ms: 20, as_of: { checkpoint: 1, timestamp_ms: Date.now(), lag_ms: 0 } };
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) =>
    String(input).endsWith(LIVE_TICKET_PATH) ? liveTicket() : Response.json(page));
  const desktopLimit = 12;
  client.setQueryData(trendingPageOptions(window, "trending", desktopLimit).queryKey, page);
  function Trending() {
    const { rows, entries, rankMetrics, promoted } = useTrendingPage(window, "trending", desktopLimit, true, true);
    return <ol data-order={entries.map(entry => entry.symbol).join(",")} data-paid={[...promoted.keys()].join(",")}>{rows.map((entry) => {
      const { volume, dexTrades } = liveFigures(entry, { window, rank: rankMetrics.get(homeCoinKey(entry)) });
      return <li key={entry.coin_type} data-volume={volume.text} data-swaps={dexTrades}>{entry.symbol}</li>;
    })}</ol>;
  }
  const disclosed = () => host.querySelector("ol")!.dataset.paid;
  const shown = () => [...host.querySelectorAll("li")].map((item) => item.textContent);
  await act(() => root.render(<QueryProvider client={client}><Trending /></QueryProvider>));
  assert.deepEqual(shown(), ["TEST1", "TEST2", "TEST3"]);
  assert.equal(host.querySelector("li")?.getAttribute("data-volume"), null);
  assert.equal(disclosed(), second.coin_type);
  const socket = await waitFor(() => live.sockets[0], "the desktop market socket");
  const rank = (base: HomeCoin): HomeRankRow => ({
    key: base.coin_type, coin_type: base.coin_type, symbol: base.symbol, name: base.name, lifecycle: base.lifecycle, venue: base.venue,
    icon_url: null, score: 1, volume_usd: "12", volume_complete: true, volume_below_cent: false, volume_source: "dex_volume",
    activity_events: 7, participants: 3, trade_scope: "cetus_bluefin", trades: 1, traders: null,
  });
  const frame = {
    kind: `home_trending_${window}`, revision: 1, rows: [rank({ ...first, coin_type: "0x2::sui::SUI", symbol: "SUI" }), rank(second), { ...rank(first), venue: "bluefin", promoted_until_ms: expires }, { ...rank(third), promoted_until_ms: expires }], total: 4,
    clock_ms: 20, dex_clock_ms: 20, presale_checkpoint: 2, market_checkpoint: 2,
  };
  const wrongWindow = { ...frame, kind: window === "1h" ? "home_trending_24h" : "home_trending_1h", revision: 50, rows: [rank(third)], total: 1 };
  await act(() => {
    socket.emit("hint", { type: "hello", home_rank: true, set: true, provenance: {
      network: "mainnet", deployment_fingerprint: null, checkpoint: 2, timestamp_ms: 20, observed_ms: 20, lag_ms: 0,
    } });
    const subscription = socket.sets().at(-1);
    assert.ok(subscription && "home_rank" in subscription && subscription.home_rank === true, "the twelve-row desktop requests the shared top-ten ranking");
    socket.emit("set", { seq: subscription.seq, ok: true, held: subscription });
    socket.emit("home_rank", wrongWindow);
  });
  assert.deepEqual(shown(), ["TEST1", "TEST2", "TEST3"], "Trending keeps HTTP when the gateway sends another window");
  await act(() => {
    socket.emit("home_rank", frame);
  });
  assert.deepEqual(shown(), ["TEST2", "TEST3"], "the conflicting route cannot show a buy action");
  const expectedOrder = "TEST1,TEST2,TEST3";
  const expectedPaid = second.coin_type;
  assert.equal(host.querySelector("ol")!.dataset.order, expectedOrder, "including the compact row");
  assert.equal(disclosed(), expectedPaid, "only the source that chose the paid seats can label them");
  assert.equal(host.querySelector("li")?.getAttribute("data-volume"), "$12");
  assert.equal(host.querySelector("li")?.getAttribute("data-swaps"), "1");
  await act(() => socket.emit("home_rank", { ...wrongWindow, revision: 51 }));
  assert.deepEqual(shown(), ["TEST1", "TEST2", "TEST3"], "a gateway window change restores the HTTP list");
  assert.equal(disclosed(), second.coin_type, "the HTTP list restores its own disclosure");
  await act(() => socket.emit("home_rank", frame));
  assert.deepEqual(shown(), ["TEST2", "TEST3"], "the matching revision can restore the ranking");
  assert.equal(host.querySelector("ol")!.dataset.order, expectedOrder);
  assert.equal(disclosed(), expectedPaid);
});

test("filtered Trending keeps HTTP membership and total across a legacy rank replay", async (t) => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const flag = process.env.NEXT_PUBLIC_BLAST_HOME_RANK_STREAM_ENABLED;
  process.env.NEXT_PUBLIC_BLAST_HOME_RANK_STREAM_ENABLED = "true";
  const host = document.createElement("div");
  const root = createRoot(host);
  const live = installLiveSocket();
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    assert.ok(String(input).endsWith(LIVE_TICKET_PATH));
    return liveTicket();
  });
  t.after(async () => {
    await act(() => root.unmount());
    live.restore();
    if (flag === undefined) delete process.env.NEXT_PUBLIC_BLAST_HOME_RANK_STREAM_ENABLED;
    else process.env.NEXT_PUBLIC_BLAST_HOME_RANK_STREAM_ENABLED = flag;
  });
  const query: HomeQuery = { ...HOME_DEFAULT_QUERY, sort: "trending", presales: true, hideZeroTrades: true };
  const market = (id: string, count: number | null): HomeCoin => ({
    ...coin, coin_type: `0x${id.repeat(64)}::coin::COIN`, symbol: "TOKEN" + id,
    dex_swaps: { scope: "cetus_bluefin", count, market_checkpoint: 2, to_ms: 20 },
  });
  const paid = { ...market("1", 0), promoted_until_ms: 30 };
  const partial = market("2", null);
  const idle = market("3", 0);
  const page: HomeCoinsPage = { coins: [partial, paid], total: 2, page: 1, pages: 1, next_cursor: null, window: "24h",
    clock_ms: 20, as_of: { checkpoint: 2, timestamp_ms: 20, lag_ms: 0 } };
  const row = (base: HomeCoin): HomeRankRow => ({
    key: base.coin_type, coin_type: base.coin_type, symbol: base.symbol, name: base.name, lifecycle: base.lifecycle, venue: base.venue,
    icon_url: null, score: 0, volume_usd: null, volume_complete: false, volume_below_cent: false, volume_source: "dex_volume",
    activity_events: 0, participants: 0, trade_scope: base === partial ? null : "cetus_bluefin",
    trades: base === partial ? null : 0, traders: base === partial ? null : 0,
  });
  const frame: HomeRankSnapshot = { kind: "home_trending_24h", revision: 1, rows: [idle, paid, partial].map(row),
    total: 3, clock_ms: 22, dex_clock_ms: 22, presale_checkpoint: 2, market_checkpoint: 2 };
  const larger = { ...page, coins: [partial, market("1", 1)], total: 15, pages: 1 };
  const marked = projectHomeRank(larger, {
    ...frame, rows: [row(idle), { ...row(paid), promoted_until_ms: 30 }, row(partial)],
  }, "filtered");
  const slur = { ...idle, name: "Mysten Fags" };
  const clean = projectHomeRank(undefined, { ...frame, rows: [row(slur), { ...row(paid), promoted_until_ms: 30 }, row(partial)] }, "live");
  assert.deepEqual([clean?.coins.map(entry => entry.symbol), clean?.total, clean?.available], [["TOKEN2", "TOKEN1"], 2, 3], "a pushed slur is no row, first place stays earned, and the server still has three");
  const daily = projectHomeRank(larger, frame, "daily");
  assert.deepEqual(daily?.coins.map(entry => entry.symbol), ["TOKEN2", "TOKEN1"], "a volume frame preserves the daily gain order");
  assert.equal(daily?.coins[0]?.metrics?.key, partial.coin_type);
  assert.deepEqual(marked?.coins.map(entry => entry.symbol), ["TOKEN2", "TOKEN1"], "a legacy paid seat cannot move an organic row");
  assert.equal(marked?.total, 15);
  assert.equal(marked?.pages, 1, "the larger read owns its page count");
  function Rank({ answer }: { answer?: HomeCoinsPage }) {
    const { projection, retainedProjection } = useHomeRank(query, true, answer);
    const rank = projection ?? retainedProjection;
    return <output>{rank ? [rank.total, ...rank.coins.map(entry => entry.symbol)].join(",") : "HTTP"}</output>;
  }
  await act(() => root.render(<Rank />));
  const socket = await waitFor(() => live.sockets[0], "the 24h socket");
  const replay = (source: typeof socket) => {
    source.emit("hint", { type: "hello", home_rank: true, set: true, provenance: {
      network: "mainnet", deployment_fingerprint: null, checkpoint: 2, timestamp_ms: 22, observed_ms: 22, lag_ms: 0,
    } });
    const set = source.sets().at(-1);
    assert.ok(set);
    source.emit("set", { seq: set.seq, ok: true, held: set });
    source.emit("home_rank", frame);
  };
  await act(() => replay(socket));
  assert.equal(host.textContent, "HTTP", "rank-only rows cannot bypass the filtered read");
  await act(() => root.render(<Rank answer={page} />));
  assert.equal(host.textContent, "2,TOKEN2,TOKEN1", "the paid zero stays second, without trusting the legacy total or leader");
  await act(() => root.render(<Rank answer={{ ...page, coins: [partial, market("1", 1)] }} />));
  assert.equal(host.textContent, "2,TOKEN1,TOKEN2", "with no paid seats, a confirmed snapshot may reorder eligible rows");
  await act(() => socket.drop());
  await act(() => root.render(<Rank answer={{ ...page, coins: [partial], total: 1 }} />));
  assert.equal(host.textContent, "1,TOKEN2", "retained rank also follows the new HTTP page");
  const next = await waitFor(() => live.sockets[1], "the reconnected 24h socket");
  await act(() => replay(next));
  assert.equal(host.textContent, "1,TOKEN2", "an old snapshot cannot bring a removed placement back");
  await act(() => root.render(<Rank answer={{ ...page, clock_ms: 23 }} />));
  assert.equal(host.textContent, "HTTP", "a newer server order takes over");
});

test("the held Top 10 keeps its matching disclosures until release", async (t) => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { HomeStrip } = await import("../app-home/HomeRankings.tsx");
  const { settleQueries } = await import("#web/lib/query/test-client.ts");
  const client = new QueryClient();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => { await act(() => root.unmount()); host.remove(); client.clear(); });
  const now = Date.now();
  const alpha = { ...coin, launch_id: "0xa", symbol: "ALPHA" };
  const beta = { ...coin, launch_id: "0xb", symbol: "BETA", coin_type: "0x2::fixture::OTHER" };
  const page = (leader: HomeCoin, paid: HomeCoin): HomeCoinsPage => ({
    coins: [leader, { ...paid, promoted_until_ms: now + 60_000 }], total: 2, page: 1, pages: 1, next_cursor: null,
    window: "24h", clock_ms: now, as_of: { checkpoint: 1, timestamp_ms: now, lag_ms: 0 },
  });
  const key = trendingPageOptions("24h", "trending", HOME_PAGE_DEFAULT).queryKey;
  let current = page(alpha, beta);
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    await waiting;
    assert.doesNotMatch(String(input), /recent=buys/);
    return Response.json(current);
  });
  await act(() => root.render(<AppRouterContext value={router}><QueryProvider client={client}>
    <HomeStrip live trading={false} nowMs={now} />
  </QueryProvider></AppRouterContext>));
  const strip = host.querySelector('nav[aria-label="Top 10 trending coins"]')!;
  assert.equal(host.querySelector('nav[aria-label="Recent buys"]'), null);
  assert.equal(strip.previousElementSibling, null, "the strip starts with cards, without a controls row");
  const loading = strip.querySelector('[role="status"][aria-busy="true"]')!;
  assert.equal(loading.textContent, "");
  assert.equal(loading.getAttribute("aria-label"), "Loading Top 10");
  assert.equal(loading.querySelectorAll(':scope > [aria-hidden="true"]').length, 5);
  await act(() => strip.dispatchEvent(testEvent("pointerover", { pointerType: "mouse" })));
  await act(async () => {
    await client.cancelQueries({ queryKey: key });
    client.setQueryData(key, current);
    release();
    await settleQueries(client);
  });
  assert.equal(strip.contains(loading), false);
  const link = strip.querySelector("a")!;
  assert.equal(link.dispatchEvent(testEvent("mousedown")), false, "dragging should not focus the link");
  assert.equal(strip.querySelectorAll("a").length, 2, "one focus target per coin");
  const paidLine = () => strip.querySelector('button[aria-label^="Boosted"]')!.parentElement!.textContent!;
  assert.match(paidLine(), /#2.*BETA/);
  await act(async () => {
    current = page(beta, alpha);
    client.setQueryData(key, current);
    await settleQueries(client);
  });
  assert.match(paidLine(), /#2.*BETA/, "the held leader cannot inherit a live paid mark");
  await act(() => strip.dispatchEvent(testEvent("pointerout", { pointerType: "mouse", relatedTarget: host })));
  assert.match(paidLine(), /#2.*ALPHA/);
  await act(async () => {
    const cetus = { usd: "3300", usd_complete: true };
    const other: HomeCoin = { ...coin, coin_type: "0x3::fixture::EXTERNAL", symbol: "EXTERNAL",
      dex_volume: { ...cetus, venues: { cetus, bluefin: { usd: "0", usd_complete: true } } },
      dex_swaps: { scope: "cetus_bluefin", count: 42, market_checkpoint: 2, to_ms: 1 } };
    current = page(other, beta);
    client.setQueryData(key, current);
    await settleQueries(client);
  });
  assert.match(strip.textContent!, /#1.*EXTERNAL.*Vol \$3\.3K.*42 trades/);
  assert.doesNotMatch(strip.textContent!, /0 buyers| net/);
  assert.match(paidLine(), /#2.*BETA/, "the eligible pool ahead of a paid launch keeps its place");
});
