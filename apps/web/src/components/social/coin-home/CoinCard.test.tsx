import type { SolidCue } from "#web/components/launchpad/activity/SolidActivity.tsx";
import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient } from "@tanstack/react-query";
import { JSDOM } from "jsdom";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";

import { QueryProvider } from "#web/lib/query/provider.tsx";
import { HOME_DEFAULT_QUERY, HOME_PAGE_DEFAULT, type HomeCoinsPage, type HomeQuery, type HomeCoin, type HomeWindow } from "@blast/core/modules/social/contracts/home.ts";
import { CoinCard } from "./CoinCard";
import { homeBuyRoute, homeCoinKey, tradeCoinOf } from "./home-model";
import { CoinList, DiscoverList, type ListProps } from "./sources";
import { installTestDom, recordAnimations, testEvent, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { discoverQuery } from "./home-client";
import { isHomeRankQuery, projectHomeRank, useHomeRank, type HomeRankRow } from "./use-home-rank";
import { INDEXED_POOL_COINS, SUI_POOL_QUOTE } from "@blast/core/modules/social/portfolio/core-coins.ts";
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

test("streamed prices revalue the existing row's market cap without reordering it", async (t) => {
  const dom = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const client = new QueryClient();
  const host = dom.document.createElement("div");
  dom.document.body.append(host);
  const root = createRoot(host);
  const animations = recordAnimations();
  const live = installLiveSocket();
  const streams = live.sockets;
  t.mock.method(globalThis, "fetch", async () => liveTicket());
  t.after(async () => {
    await act(() => root.unmount());
    host.remove();
    client.clear();
    live.restore();
  });

  const type = (id: string) => `0x${id.repeat(64)}::coin::COIN`;
  // A million whole coins in circulation: market cap = price × 1M.
  const supply = { total_supply: "1000000000000000", circulating_supply: "1000000000000000", open_1h_usd: null, open_24h_usd: "3.9", baselines_until_ms: 1000 };
  const coins = [
    { ...coin, coin_type: type("1"), price_usd: "0.05", price_as_of_ms: 500, mobile_market: { market_cap_usd: "50000", change_1h_bps: null }, live_inputs: supply },
    { ...coin, coin_type: type("2"), price_usd: "0.01", price_as_of_ms: 500, mobile_market: { market_cap_usd: "10000", change_1h_bps: null }, live_inputs: supply },
  ];
  const noop = () => undefined;
  const props: ListProps = { source: "discover", window: "24h", nowMs: 1000, sort: "held", streamPrices: true,
    trading: false, page: 1, rows: 10, onPage: noop, onRows: noop };
  const renderRows = (checkpoint: number, shown: readonly HomeCoin[] = coins) => act(() => root.render(
    <AppRouterContext value={router}><QueryProvider client={client}>
      <CoinList coins={shown} props={props} checkpoint={checkpoint} />
    </QueryProvider></AppRouterContext>,
  ));
  await renderRows(10);
  assert.equal(host.querySelector(".hMcap")?.textContent, "MCap");
  assert.equal(host.querySelector('[aria-label="Refresh market prices"]'), null);
  const rows = [...host.querySelectorAll("[data-list-row]")];
  const mcap = (row = 1) => rows[row]?.querySelector('[data-slot="coin-mcap"]')?.textContent;
  await waitFor(() => streams.length === 1, "the market socket");
  const stream = streams[0]!;
  assert.deepEqual(stream.query.getAll("price_coin"), coins.map((row) => row.coin_type));
  const send = (checkpoint: number, price: string, asOf: number) => act(() => {
    stream.emit("prices", { checkpoint, prices: [
      { coin_type: type("2"), usd_price: price, as_of_ms: asOf },
    ] });
  });
  await send(11, "0.9", 500);
  assert.equal(mcap(), "$10K", "HTTP wins timestamp ties across different checkpoints");
  const stamped = (priceCheckpoint: number) => coins.map(row => ({ ...row, live_inputs: { ...supply, price_checkpoint: priceCheckpoint } }));
  await renderRows(10, stamped(11));
  assert.equal(mcap(), "$10K", "HTTP wins on the same market checkpoint");
  await renderRows(10, stamped(10));
  assert.equal(mcap(), "$900K", "a later committed market checkpoint corrects the same price timestamp");
  await renderRows(10);
  await send(11, "2", 600);
  const updatedRows = [...host.querySelectorAll("[data-list-row]")];
  assert.equal(updatedRows.length, rows.length);
  assert.ok(updatedRows.every((row, index) => row === rows[index]));
  assert.deepEqual([mcap(0), mcap()], ["$50K", "$2M"]);
  await send(11, "3", 550);
  assert.equal(mcap(), "$2M");
  await send(10, "3", 650);
  assert.equal(mcap(), "$2M");
  await renderRows(12);
  assert.equal(mcap(), "$10K");
  await send(12, "4", 700);
  assert.equal(mcap(), "$4M");
  assert.ok(animations.all.length > 0);
  const change = () => rows[1]?.querySelector<HTMLElement>('[data-slot="coin-change"]');
  assert.equal(change()?.textContent, "+2.56%");
  animations.finishAll();
  const before = animations.all.length;
  await send(12, "4.001", 800);
  assert.equal(mcap(), "$4M");
  assert.equal(change()?.textContent, "+2.59%");
  assert.equal(animations.all.slice(before).filter(animation => animation.target === change()).length, 0,
    "a price-only frame updates the figure quietly");
  assert.equal(host.querySelector("[data-solid-activity]"), null);
  assert.equal(streams.length, 1);
});

test("a row with no change figure still washes on its own trade, and on the first figure a trade brings", async (t) => {
  const dom = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const client = new QueryClient();
  const host = dom.document.createElement("div");
  dom.document.body.append(host);
  const root = createRoot(host);
  const animations = recordAnimations();
  t.after(async () => {
    await act(() => root.unmount());
    host.remove();
    client.clear();
  });
  const dash = { ...coin, price_usd: "0.05", price_as_of_ms: 500, mobile_market: { market_cap_usd: "50000", change_1h_bps: null } };
  const show = (value: HomeCoin, trade: { at: number; direction: 1 | -1 } | null) => act(() => root.render(
    <AppRouterContext value={router}><QueryProvider client={client}>
      <CoinCard coin={value} nowMs={1000} trade={trade} trading window="1h" />
    </QueryProvider></AppRouterContext>,
  ));
  const change = () => host.querySelector<HTMLElement>('[data-slot="coin-change"]');
  const cues = () => animations.all.filter(animation => animation.target === change());
  await show(dash, null);
  assert.equal(change()?.textContent, "—Price change unknown");
  await show(dash, { at: 600, direction: -1 });
  assert.equal(cues().length, 1, "a sell on a row without a figure washes its dash");
  assert.equal(change()?.style.getPropertyValue("--home-price-direction"), "var(--down-soft)");
  animations.finishAll();
  await show(dash, { at: 600, direction: -1 });
  assert.equal(cues().length, 1, "the same trade cues once");
  await show({ ...dash, mobile_market: { market_cap_usd: "60000", change_1h_bps: 2000 } }, { at: 700, direction: 1 });
  assert.equal(change()?.textContent, "+20%");
  assert.equal(cues().length, 1, "the first figure a trade brings washes too");
  assert.equal(change()?.style.getPropertyValue("--home-price-direction"), "var(--up-soft)");
});

function render(value: HomeCoin, loading = false, nowMs = 1, window: HomeWindow = "24h", solid?: SolidCue) {
  const client = new QueryClient();
  try {
    return new JSDOM(renderToStaticMarkup(<AppRouterContext value={router}><QueryProvider client={client}>
      <CoinCard coin={value} solid={solid} marketLoading={loading} window={window} nowMs={nowMs} trading />
    </QueryProvider></AppRouterContext>));
  } finally { client.clear(); }
}

test("Home distinguishes first-observation changes from full 24-hour changes and missing prices", () => {
  const launched = Date.UTC(2026, 10, 20, 12);
  const quoted = { ...coin, launched_ms: launched, price_usd: "1" };
  const young = render({ ...quoted, change_24h_bps: 1000, change_24h_from_ms: launched }, false, launched + 23 * 3_600_000);
  const mature = render(quoted, false, launched + 24 * 3_600_000);
  const flat = render({ ...quoted, change_24h_bps: 0 });
  const down = render({ ...quoted, change_24h_bps: -7739 });
  try {
    const change = young.window.document.querySelector(".change");
    assert.match(change?.getAttribute("title") ?? "", /first price on Nov 20, 12:00 UTC/);
    assert.match(change?.textContent ?? "", /\+10%$/);
    assert.equal(change?.querySelector('[aria-hidden="true"]')?.textContent?.trim(), "≤24h");
    assert.equal(mature.window.document.querySelector(".change")?.textContent, "—Price change unknown");
    assert.equal(flat.window.document.querySelector(".change")?.textContent, "0%");
    assert.equal(flat.window.document.querySelector(".change")?.getAttribute("title"), null);
    assert.equal(down.window.document.querySelector(".change")?.textContent, "−77.39%");
    assert.equal(change?.className, "num change up");
    assert.equal(flat.window.document.querySelector(".change")?.className, "num change");
    assert.equal(down.window.document.querySelector(".change")?.className, "num change down");
  } finally {
    young.window.close();
    mature.window.close();
    flat.window.close();
    down.window.close();
  }

  const unavailable = render({ ...coin, tradable: false });
  try {
    assert.equal(unavailable.window.document.querySelector('button[aria-label="Buy TEST"]'), null);
  } finally { unavailable.window.close(); }
});

test("the selected change window determines which percentage appears", () => {
  const quoted = { ...coin, price_usd: "1", change_24h_bps: -3200, mobile_market: { market_cap_usd: null, change_1h_bps: 1200 } };
  for (const [window, value, expected, tone] of [
    ["1h", quoted, "+12%", "num change up"],
    ["24h", quoted, "−32%", "num change down"],
    ["1h", { ...quoted, mobile_market: { ...quoted.mobile_market, change_1h_bps: null } }, "—Price change unknown", "num change"],
  ] as const) {
    const dom = render(value, false, 1, window);
    try {
      assert.equal(dom.window.document.querySelector(".change")?.textContent, expected);
      assert.equal(dom.window.document.querySelector(".change")?.className, tone);
    } finally {
      dom.window.close();
    }
  }
});

test("Home volume distinguishes partial USD, unknown USD and confirmed zero in the row", () => {
  const zero = { usd: "0", usd_complete: true };
  const unpriced = { usd: null, usd_complete: false };
  const cetus = { usd: "0.043878733", usd_complete: true };
  const trade = { quote_type: coin.quote.type, quote_symbol: coin.quote.symbol, quote_decimals: 9, atoms: "1234000000", usd: "1234.00", usd_complete: false };
  const tracked = { ...coin.activity, bought: [trade] };
  const followed = { ...tracked, scope: "followed" as const };
  for (const [volume, activity, text, label] of [
    [{ ...cetus, usd_complete: true, venues: { cetus, bluefin: zero } }, coin.activity, "<$1", "24h volume: <$1"],
    [{ ...cetus, usd_complete: false, venues: { cetus, bluefin: unpriced } }, coin.activity, "—", "24h volume: trades still being priced"],
    [{ ...zero, usd_complete: false, venues: { cetus: zero, bluefin: unpriced } }, coin.activity, "—", "24h volume: trades still being priced"],
    [{ ...unpriced, venues: { cetus: zero, bluefin: unpriced } }, coin.activity, "—", "24h volume unavailable"],
    [{ ...zero, venues: { cetus: zero, bluefin: zero } }, coin.activity, "$0", "24h volume: $0"],
    [undefined, coin.activity, "—", "24h volume unavailable"],
    [undefined, tracked, "$1.2K", "24h volume: $1.2K (priced tracked trades)"],
    [undefined, followed, "$1.2K", "24h volume: $1.2K (priced followed trades)"],
    [undefined, { ...followed, bought: [{ ...trade, usd_complete: true }] }, "$1.2K", "24h volume: $1.2K (followed trades)"],
    [undefined, { ...tracked, bought: [{ ...trade, usd: null }] }, "—", "24h volume unavailable"],
  ] satisfies readonly [HomeCoin["dex_volume"], HomeCoin["activity"], string, string][]) {
    const dom = render({ ...coin, dex_volume: volume, activity });
    try {
      const volumeCell = dom.window.document.querySelector(".vol");
      assert.equal(volumeCell?.querySelector('[aria-hidden="true"]')?.textContent, text);
      const spoken = volumeCell?.querySelector(".sr-only")?.textContent;
      assert.equal(spoken, label);
      assert.ok(spoken.split(/\s+/).length <= 6);
    } finally {
      dom.window.close();
    }
  }
});

test("an unknown market cap or holder count reads as a dash, a pending read shows a status, and zero stays visible", () => {
  for (const loading of [false, true]) {
    const dom = render(coin, loading);
    const { document } = dom.window;
    try {
      const mcap = document.querySelector(".mcap");
      assert.equal(mcap?.querySelector('[aria-label="Loading market cap"]') != null, loading);
      if (!loading) assert.equal(mcap?.textContent, "—Market cap unknown");
      assert.equal(document.querySelector(".holders")?.textContent, "—Holders unknown");
    } finally { dom.window.close(); }
  }
  const dom = render({ ...coin, holders: 0, mobile_market: { market_cap_usd: "0", change_1h_bps: null } }, true);
  try {
    const { document } = dom.window;
    assert.equal(document.querySelector(".mcap")?.textContent, "$0");
    assert.equal(document.querySelector(".holders")?.textContent, "0");
    assert.equal(document.querySelectorAll('[role="status"]').length, 0, "refreshing must not replace observed zero with a loader");
  } finally { dom.window.close(); }
});

// This fails if a sale's row shows dashes for a cap and holders it cannot have yet, instead of its raise and backers.
test("a sale shows its raise and backers in words until it lists, empty cells before it opens or once cancelled, and its venue only once listed", () => {
  const start = 10_000_000;
  const end = start + 86_400_000;
  const sale: HomeCoin = {
    ...coin, presale_id: "0xsale", lifecycle: "open", tradable: false, venue: "bluefin",
    quote: { type: "0xdba3::usdc::USDC", symbol: "USDC", decimals: 6 },
    sale: { start_ms: start, end_ms: end, raise_target: "20000000000", raised: "1241835120", participants: 14 },
  };
  const row = (value: HomeCoin, nowMs = start + 1) => {
    const dom = render(value, false, nowMs);
    try {
      const { document } = dom.window;
      const text = (selector: string) => document.querySelector(selector)?.textContent;
      return { raised: text(".mcap"), change: text(".change"), backers: text(".holders"), venue: document.querySelector(".coinVenue") !== null };
    } finally { dom.window.close(); }
  };
  const withSale = (fields: Partial<NonNullable<HomeCoin["sale"]>>, rest: Partial<HomeCoin> = {}): HomeCoin => ({ ...sale, ...rest, sale: { ...sale.sale!, ...fields } });
  const open = { raised: "1.2K raisedRaised 1.2K of 20K USDC", change: "", backers: "14 backers", venue: false };
  const empty = { raised: "", change: "", backers: "", venue: false };

  assert.deepEqual(row(sale), open);
  // Time up, and funded but not listed yet: the final raise and backers stay.
  assert.deepEqual(row(sale, end + 1), open);
  assert.deepEqual(row(withSale({}, { lifecycle: "funded" })), open);
  // Nothing raised yet, before it opens, and cancelled: empty cells, never dashes.
  assert.deepEqual(row(withSale({ raised: "0", participants: 0 })), empty);
  assert.deepEqual(row(sale, start - 1), empty);
  assert.deepEqual(row(withSale({}, { lifecycle: "cancelled" })), empty);
  // Rounded down, a decimal kept on a small raise, one backer, and no "of 0" without a target.
  assert.equal(row(withSale({ raised: "19999990000" })).raised, "19.9K raisedRaised 19.9K of 20K USDC");
  const sui = { type: "0x2::sui::SUI", symbol: "SUI", decimals: 9 };
  assert.deepEqual(row(withSale({ raised: "2500000000", raise_target: "0", participants: 1 }, { quote: sui })), { ...open, raised: "2.5 raisedRaised 2.5 SUI", backers: "1 backer" });
  // A quote without a logo names itself.
  assert.equal(row(withSale({}, { quote: { type: "0xb::bx::BX", symbol: "BX", decimals: 6 } })).raised, "1.2K BX raisedRaised 1.2K of 20K BX");
  // Once listed: the coin's own figures and its venue.
  const listed = row(withSale({}, { lifecycle: "migrated", holders: 30, mobile_market: { market_cap_usd: "50000.00", change_1h_bps: null } }));
  assert.deepEqual([listed.raised, listed.backers, listed.venue], ["$50K", "30", true]);
});

test("the age follows the name and the top 10's share sits under the holders, each only when known", () => {
  const now = Date.UTC(2026, 10, 25, 12);
  const known = render({ ...coin, holders: 412, launched_ms: now - 2 * 3_600_000, top_holders: { holders: [], share_bps: 3800 } }, false, now);
  try {
    const { document } = known.window;
    assert.equal(document.querySelector(".coinMeta")?.textContent, "A long fixture token name·Age 2h");
    assert.equal(document.querySelector(".holders")?.textContent, "412top 10 · 38%, top 10 hold 38%");
  } finally { known.window.close(); }
  const unknown = render({ ...coin, holders: 412 }, false, now);
  try {
    const { document } = unknown.window;
    assert.equal(document.querySelector(".coinMeta")?.textContent, "A long fixture token name");
    assert.equal(document.querySelector(".holders")?.textContent, "412");
  } finally { unknown.window.close(); }
  // A name that only repeats the ticker leaves the age alone; an unknown holder count keeps a known share under its dash.
  const bare = render({ ...coin, name: "test", launched_ms: now - 2 * 3_600_000, top_holders: { holders: [], share_bps: 3401 } }, false, now);
  try {
    const { document } = bare.window;
    assert.equal(document.querySelector(".coinMeta")?.textContent, "Age 2h");
    assert.equal(document.querySelector(".holders")?.textContent, "—Holders unknowntop 10 · 34%, top 10 hold 34%");
  } finally { bare.window.close(); }
});

test("the Status cell names where each coin is in its life", () => {
  const day = 86_400_000;
  const now = 10 * day;
  const status = (value: HomeCoin, nowMs = now) => {
    const dom = render(value, false, nowMs);
    try {
      const cell = dom.window.document.querySelector(".status");
      // The line as seen; a spoken label, when the line drops the bar's figure, follows it.
      const spoken = cell?.querySelector(".sr-only")?.textContent;
      return [cell?.textContent?.replace(spoken ?? "\u0000", ""), cell?.querySelector("progress")?.getAttribute("value") ?? null, ...(spoken ? [spoken] : [])];
    } finally { dom.window.close(); }
  };
  const curve = (lifecycle: NonNullable<HomeCoin["curve"]>["lifecycle"], progress_bps: number | null) => ({
    ...coin, launch_id: "0xlaunch", lifecycle: "open" as const, venue: "blast_curve", curve: { lifecycle, progress_bps, quote_remaining: "310000000000" },
  });
  assert.deepEqual(status(curve("live", 7250)), ["72% · 310 SUI to go", "72"]);
  assert.deepEqual(status({ ...curve("migrated", 10_000), lifecycle: "migrated", graduated_ms: now - 3 * day }), ["Graduated 3d ago", null]);
  assert.deepEqual(status({ ...coin, presale_id: "0xsale", launched_ms: now - 3 * day }), ["Listed", null]);
  // A coin with no Blast history: the venue alone, by name for assistive technology.
  assert.match(status(coin)[0] ?? "", /Cetus/);
  // The server sends `curve: null` for every coin that never had a curve.
  assert.match(status({ ...coin, curve: null })[0] ?? "", /Cetus/);

  // #588: a scheduled sale shows its opening time until the sale opens.
  const start = 10_000_000;
  const sale: HomeCoin = {
    ...coin, presale_id: "0xsale", lifecycle: "open", tradable: false,
    sale: { start_ms: start, end_ms: start + 3 * day, raise_target: "1000000000000", raised: "0", participants: 0 },
  };
  assert.deepEqual(status(sale, start - 39 * 60_000), ["Opens in 39m", null]);
  assert.deepEqual(status(sale, start), ["Live · ends in 3d", "0", "Live · ends in 3d · 0% filled"]);
  const before = render(sale, false, start);
  try {
    assert.equal(before.window.document.querySelector("a")?.getAttribute("href"), "/presale/0xsale");
  } finally { before.window.close(); }
});

test("a Home coin links directly to its page and offers Buy as a separate action", () => {
  const dom = render(coin);
  try {
    const { document } = dom.window;
    const link = document.querySelector("a");
    const buy = document.querySelector('button[aria-label="Buy TEST"]');
    assert.equal(link?.getAttribute("href"), "/coin/0x1%3A%3Afixture%3A%3ATEST");
    assert.equal(link?.getAttribute("aria-label"), `Open ${coin.name} (TEST)`);
    assert.equal(link?.contains(buy), false);
    assert.equal(buy?.getAttribute("aria-haspopup"), "dialog");
    assert.equal(document.querySelector('button[aria-expanded]'), null);
  } finally { dom.window.close(); }

  const unavailable = render({ ...coin, tradable: false });
  try {
    assert.equal(unavailable.window.document.querySelector('button[aria-label="Buy TEST"]'), null);
  } finally { unavailable.window.close(); }
});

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

test("a burst of confirmed Home trades updates every amount and starts at most two fills per second", async (t) => {
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const client = new QueryClient();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => { await act(() => root.unmount()); host.remove(); client.clear(); });
  const animations = recordAnimations();
  let now = 0;
  t.mock.method(performance, "now", () => now);
  t.mock.method(HTMLElement.prototype, "getBoundingClientRect", () => ({ top: 4, bottom: 26, left: 4, right: 80 }));
  const show = (checkpoint: number, fresh = true) => act(() => root.render(
    <AppRouterContext value={router}><QueryProvider client={client}>
      <CoinCard coin={coin} solid={{ cursor: `${checkpoint}:0:0:0`, kind: "buy", amount: `${checkpoint} SUI`, fresh }} nowMs={1000} trading window="1h" />
    </QueryProvider></AppRouterContext>,
  ));
  await show(1, false);
  for (let i = 2; i <= 11; i++) {
    now = (i - 2) * 100;
    await show(i);
    assert.match(host.querySelector("[data-solid-activity]")?.textContent ?? "", new RegExp(`\\+${i} SUI$`));
  }
  assert.equal(animations.all.filter(({ target }) => target.closest("[data-solid-activity]")).length, 2);
});

test("Solid retains one signed amount in the status cell and uses the actual trade venue", () => {
  const dom = render(coin, false, 1, "24h", { cursor: "1:0:0:0", kind: "sell", amount: "15 USDC", venue: "cetus", large: true, fresh: false });
  try {
    const pill = dom.window.document.querySelector('[data-solid-activity="sell"]');
    assert.equal(pill?.textContent, "CetusSell −15 USDC");
    assert.equal(pill?.closest('[role="cell"]')?.className, "status");
    assert.equal(pill?.querySelector("img")?.getAttribute("src"), "/blast-ui/dex/cetus.svg");
  } finally { dom.window.close(); }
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

test("Home applies full rank snapshots on its existing socket, holding order through interaction and quietly catching up", async t => {
  const dom = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { env } = process;
  const flag = env.NEXT_PUBLIC_BLAST_HOME_RANK_STREAM_ENABLED;
  env.NEXT_PUBLIC_BLAST_HOME_RANK_STREAM_ENABLED = "true";
  const client = new QueryClient();
  const host = dom.document.createElement("div");
  dom.document.body.append(host);
  const root = createRoot(host);
  const live = installLiveSocket();
  const animations = recordAnimations();
  let reads = 0;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    if (String(input).endsWith(LIVE_TICKET_PATH)) return liveTicket();
    reads++;
    return new Response(null, { status: 503 });
  });
  t.after(async () => {
    await act(() => root.unmount());
    host.remove();
    client.clear();
    live.restore();
    if (flag === undefined) delete env.NEXT_PUBLIC_BLAST_HOME_RANK_STREAM_ENABLED;
    else env.NEXT_PUBLIC_BLAST_HOME_RANK_STREAM_ENABLED = flag;
  });
  const type = (id: string) => `0x${id.repeat(64)}::coin::COIN`;
  const first = { ...coin, coin_type: type("1"), symbol: "FIRST", price_usd: "1", price_as_of_ms: 10,
    mobile_market: { market_cap_usd: "100", change_1h_bps: null },
    live_inputs: { total_supply: "100000000000", circulating_supply: "100000000000", price_checkpoint: 1, open_1h_usd: null, open_24h_usd: null, baselines_until_ms: 1000 } };
  const wal = INDEXED_POOL_COINS.find((poolCoin) => poolCoin.symbol === "WAL")!;
  const entrant = { ...coin, coin_type: wal.coinType, symbol: wal.symbol };
  const page: HomeCoinsPage = { coins: [first], page: 1, pages: 1, total: 1, next_cursor: null, window: "1h", clock_ms: 100, as_of: { checkpoint: 1, timestamp_ms: 10, lag_ms: 0 } };
  const query: HomeQuery = { ...HOME_DEFAULT_QUERY, sort: "trending", window: "1h", presales: true };
  const noop = () => {};
  const freshness = { name: "test", subscribe: () => noop };
  const props: ListProps = { source: "discover", sort: "trending", window: "1h", nowMs: 10, trading: true, streamPrices: true, page: 1, rows: 10, onPage: noop, onRows: noop };
  await act(() => root.render(<AppRouterContext value={router}><QueryProvider client={client}>
    <DiscoverList freshness={freshness} initial={page} props={props} query={query} />
  </QueryProvider></AppRouterContext>));
  const stream = await waitFor(() => live.sockets[0], "one shared market socket");
  const hello = { type: "hello", home_rank: true, set: true, trade_cues: true, provenance: { network: "mainnet", deployment_fingerprint: null, checkpoint: 1, timestamp_ms: 10, observed_ms: 10, lag_ms: 0 } };
  const join = (socket: typeof stream) => {
    socket.emit("hint", hello);
    socket.emit("hint", { type: "pong", presale_checkpoint: 1 });
    const set = socket.sets().at(-1);
    if (set) socket.emit("set", { seq: set.seq, ok: true, held: { ...set, home_rank: true } });
    else assert.fail("a supported gateway must receive the home_rank set");
  };
  const row = (base: HomeCoin, trades: number | null): HomeRankRow => ({
    key: base.coin_type, coin_type: base.coin_type, symbol: base.symbol, name: base.name, lifecycle: base.lifecycle, venue: base.venue,
    icon_url: null, score: 1, volume_usd: trades === null ? null : "12", volume_complete: trades !== null, volume_below_cent: false, volume_source: "dex_volume",
    activity_events: 7, participants: 3, trade_scope: trades === null ? null : "cetus_bluefin", trades, traders: trades === 0 ? 0 : null,
  });
  const snapshot = (revision: number, rows: HomeRankRow[]): HomeRankSnapshot => ({ kind: "home_trending_1h", revision, rows, total: rows.length, clock_ms: 20 + revision, dex_clock_ms: 20, presale_checkpoint: 2, market_checkpoint: 2 });
  const rows = () => Array.from(host.querySelectorAll<HTMLElement>("[data-list-row]")).map(r => r.dataset.listRow);
  const accessibleCount = () => host.querySelector('p[aria-live="off"]')?.textContent;
  const find = (key: string) => host.querySelector<HTMLElement>(`[data-list-row="${key}"]`)!;
  await act(() => {
    join(stream);
    stream.emit("prices", { checkpoint: 3, prices: [{ coin_type: first.coin_type, usd_price: "2", as_of_ms: 15 }] });
    stream.emit("home_rank", snapshot(1, [row(first, 0), row(entrant, null)]));
  });
  assert.deepEqual(rows(), [first.coin_type, entrant.coin_type], "a healthy snapshot can predate hydration HTTP on a quiet market");
  assert.match(accessibleCount()!, /2 coins/);
  assert.equal(find(first.coin_type).querySelector("[data-slot=coin-mcap]")?.textContent, "$200");
  assert.match(find(first.coin_type).textContent!, /(?:^|\D)0 trades in the last hour/);
  assert.doesNotMatch(find(entrant.coin_type).textContent!, /trades? in/, "an unknown count draws nothing");
  assert.equal(find(entrant.coin_type).querySelector("button"), null, "compact identity cannot grant a trade route");
  const list = host.querySelector("ol")!;
  const scroll = dom.document.documentElement;
  for (const element of Array.from(list.querySelectorAll<HTMLElement>("[data-list-row]"))) {
    element.getBoundingClientRect = () => {
      const top = 100 + 64 * rows().indexOf(element.dataset.listRow) - scroll.scrollTop;
      return new dom.window.DOMRect(0, top, 320, 64);
    };
  }
  const firstTop = find(first.coin_type).getBoundingClientRect().top;
  await act(() => list.dispatchEvent(testEvent("pointerover", { pointerType: "mouse" })));
  await act(() => stream.emit("home_rank", snapshot(3, [row(entrant, 2), row(first, 1)])));
  assert.equal(rows()[0], first.coin_type);
  assert.match(find(first.coin_type).textContent!, /1 trade\b/);
  await act(() => list.dispatchEvent(testEvent("pointerout", { pointerType: "mouse", relatedTarget: host })));
  assert.equal(rows()[0], entrant.coin_type);
  assert.equal(find(first.coin_type).getBoundingClientRect().top, firstTop, "release preserves the first surviving visible row offset");
  await act(() => {
    client.setQueryData(discoverQuery(query, true).queryKey, { ...page, clock_ms: 12 });
    stream.emit("home_rank", snapshot(2, [row(first, 0)]));
  });
  assert.equal(rows()[0], entrant.coin_type, "late HTTP and out-of-order frames cannot undo revision three");
  assert.equal(find(first.coin_type).querySelector("[data-slot=coin-mcap]")?.textContent, "$200");
  const newer = { ...first, price_usd: "3", price_as_of_ms: 40, mobile_market: { market_cap_usd: "300", change_1h_bps: null } };
  await act(() => { client.setQueryData(discoverQuery(query, true).queryKey, { ...page, coins: [newer], clock_ms: 200 }); });
  await waitFor(() => find(first.coin_type).querySelector("[data-slot=coin-mcap]")?.textContent === "$300", "newer HTTP valuation");
  assert.equal(rows()[0], entrant.coin_type, "healthy rank owns membership across later HTTP polls");
  assert.match(find(first.coin_type).textContent!, /1 trade\b/);
  assert.match(accessibleCount()!, /2 coins/);
  await act(() => stream.emit("home_rank_unavailable", {}));
  assert.deepEqual(rows(), [first.coin_type], "same-socket loss restores the last full HTTP page");
  assert.doesNotMatch(find(first.coin_type).textContent!, /trades? in/, "an unknown count draws nothing");
  assert.match(accessibleCount()!, /1 coin/);
  await act(() => stream.emit("home_rank", snapshot(2, [row(first, 9)])));
  assert.equal(host.querySelector('[data-rank-metrics="live"]'), null, "an older revision cannot reclaim authority after loss");
  const beforeRecovery = animations.all.length;
  await act(() => stream.emit("home_rank", snapshot(4, [row(entrant, 3), row(first, 2)])));
  assert.deepEqual(rows(), [entrant.coin_type, first.coin_type]);
  assert.match(find(entrant.coin_type).textContent!, /3 trades/);
  assert.equal(find(first.coin_type).querySelector("[data-slot=coin-mcap]")?.textContent, "$300");
  assert.match(accessibleCount()!, /2 coins/);
  assert.equal(animations.all.length, beforeRecovery, "same-socket recovery paints the new baseline without rank motion or trade effects");
  assert.equal(host.querySelector("[data-solid-activity]"), null);
  await act(() => stream.emit("status", { state: "recovering", pool_key: `cetus:0x${"3".repeat(64)}` }));
  assert.deepEqual(rows(), [entrant.coin_type, first.coin_type], "a pool refence leaves healthy rank alone");
  assert.match(find(entrant.coin_type).textContent!, /3 trades/);
  await act(() => stream.emit("status", { state: "recovering" }));
  assert.deepEqual(rows(), [first.coin_type], "loss of the relay's upstream restores HTTP on the same socket");
  assert.doesNotMatch(find(first.coin_type).textContent!, /trades? in/, "an unknown count draws nothing");
  await act(() => stream.emit("status", { state: "fresh" }));
  assert.equal(host.querySelector('[data-rank-metrics="live"]'), null, "healthy transport alone does not confirm rank");
  const beforeRebaseline = animations.all.length;
  await act(() => stream.emit("home_rank", snapshot(4, [row(entrant, 3), row(first, 2)])));
  assert.deepEqual(rows(), [entrant.coin_type, first.coin_type], "a confirmed replay of the same revision restores rank");
  assert.equal(animations.all.length, beforeRebaseline);
  assert.equal(host.querySelector("[data-solid-activity]"), null);
  assert.equal(live.sockets.length, 1);
  await act(() => stream.drop());
  const next = await waitFor(() => live.sockets[1], "the reconnected socket");
  await act(() => { join(next); next.emit("home_rank", snapshot(5, [row(first, null)])); });
  assert.deepEqual(rows(), [first.coin_type]);
  assert.equal(host.querySelector("[data-solid-activity]"), null);
  assert.equal(host.querySelector("span[role=status]")?.textContent, "");
  await act(() => next.emit("home_rank", snapshot(6, [row(entrant, 4), row(first, null)])));
  const demand = await waitFor(
    () => next.sets().findLast((set) => set.price_coins.includes(entrant.coin_type)),
    "the shared socket subscribes to the promoted pool coin",
  );
  await act(() => next.emit("set", { seq: demand.seq, ok: true, held: demand }));
  const cue = { coin_type: entrant.coin_type, cursor: "6:1:1:0", side: "sell", timestamp_ms: Date.now(), quote_atoms: "5148388348", usd: "12" };
  await act(() => {
    next.emit("trade_cue", { ...cue, quote_type: SUI_POOL_QUOTE.coinType, pool_key: "cetus:0x" + "b".repeat(64) });
    next.emit("trade_cue", { ...cue, pool_key: wal.poolKey });
    next.emit("prices", { checkpoint: 6, prices: [{ coin_type: entrant.coin_type, usd_price: "2", as_of_ms: 40 }] });
  });
  assert.equal(find(entrant.coin_type).querySelector("[data-solid-activity]"), null);
  await act(() => next.emit("trade_cue", { ...cue, pool_key: wal.poolKey, quote_type: SUI_POOL_QUOTE.coinType }));
  const solid = () => find(entrant.coin_type).querySelector("[data-solid-activity]")?.textContent;
  await waitFor(() => solid()?.includes("Sell"), "the promoted coin's verified swap", 3_000);
  const amount = solid();
  assert.match(amount!, /Sell −5\.14/);
  await act(() => {
    next.emit("home_rank", snapshot(7, [row(first, null), row(entrant, 5)]));
    next.emit("trade_cue", { ...cue, pool_key: wal.poolKey, quote_type: SUI_POOL_QUOTE.coinType, quote_atoms: "8000000000" });
  });
  assert.equal(solid(), amount, "the amount survives a reorder and a duplicate cannot replace it");
  const deep = INDEXED_POOL_COINS.find(({ symbol }) => symbol === "DEEP")!;
  const offPool = { ...cue, source: "coin_swap", pool_key: "bluefin:0x" + "b".repeat(64), usd: null };
  await act(() => next.emit("trade_cue", {
    ...offPool, cursor: "7:1:0:0", quote_type: deep.coinType, quote_atoms: "24900000",
  }));
  await waitFor(() => solid()?.replace(/\s+/g, " ").endsWith("Sell −24.9 DEEP"), "the off-pool swap shows its actual quote", 3_000);
  await act(() => next.emit("trade_cue", {
    ...offPool, cursor: "7:1:1:0", side: "buy", quote_type: `0x${"b".repeat(64)}::coin::QUOTE`,
  }));
  await waitFor(() => solid()?.endsWith("Buy"), "a verified swap with no known quote units shows its side", 3_000);
  const recentLaunch: HomeCoin = { ...coin, coin_type: type("3"), symbol: "LAUNCH", venue: "blast_curve", lifecycle: "open" };
  await act(() => next.emit("home_rank", snapshot(8, [row(recentLaunch, null), row(entrant, 5)])));
  const compactLaunch = find(recentLaunch.coin_type);
  assert.ok(compactLaunch, "the launch is visible as soon as the rank snapshot arrives");
  assert.equal(compactLaunch.querySelector("button"), null, "the compact row still has no trade route");
  await act(() => next.emit("hint", {
    type: "activity", activity_id: "8:1:0:0", kind: "trade_buy", coin_type: recentLaunch.coin_type,
    timestamp_ms: Date.now(), quote_type: SUI_POOL_QUOTE.coinType, quote_atoms: "3000000000", usd: "10", venue: "blast_curve",
  }));
  await waitFor(() => compactLaunch.querySelector("[data-solid-activity]")?.textContent?.includes("Buy"), "a newly ranked launch shows its confirmed buy before HTTP hydration", 3_000);
  assert.equal(reads, 0, "joining, receiving, reordering and reconnecting cause no per-rank HTTP read");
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
  let captured: number | undefined;
  Object.defineProperties(strip, {
    hasPointerCapture: { value: (id: number) => captured === id },
    setPointerCapture: { value: (id: number) => { captured = id; } },
  });
  const drag = (type: string, clientX: number) => link.dispatchEvent(testEvent(type, {
    pointerType: "mouse", pointerId: 7, isPrimary: true, clientX, button: 0, buttons: 1,
  }));
  drag("pointerdown", 100);
  drag("pointermove", 98);
  assert.equal(captured, undefined, "a small movement leaves the click with the link");
  drag("pointermove", 60);
  assert.equal(captured, 7);
  assert.equal(strip.scrollLeft, 40);
  assert.ok(strip.hasAttribute("data-dragging"));
  drag("pointercancel", 60);
  assert.equal(strip.hasAttribute("data-dragging"), false);
  const paidLine = () => strip.querySelector('button[aria-label="Paid"]')!.parentElement!.textContent!;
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
