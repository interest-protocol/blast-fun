import assert from "node:assert/strict";
import test from "node:test";
import { ChartPeopleTrades } from "#web/components/charts/kline/chart-people-trades.ts";
import type { PersonTrade } from "#web/components/charts/kline/people-bubbles.ts";
import { TRADER_PROFILES_QUERY } from "#web/components/launchpad/activity/trader-profiles.ts";
import type { KeyLevel } from "#web/components/charts/kline/key-levels.ts";
import type { DrawnSeries } from "#web/components/launchpad/chart/chart-geometry.ts";
import { createTestQueryClient, withQueryClient } from "#web/lib/query/test-client.ts";
import type { AxisRange, YAxis } from "klinecharts";
import { installNoopCanvas, installTestDom, waitFor } from "../../../test/fixtures/social/test-dom.ts";
import { proofThread } from "../../../test/fixtures/workspace/redesign-fixtures.ts";
import { FIXTURE_NOW, fixtureDetail } from "../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";

const dom = installTestDom();
installNoopCanvas(dom);
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { init } = await import("klinecharts");
const { default: KLineCoinChart } = await import("#web/components/charts/kline/KLineCoinChart.tsx");
const { SaleTradeFeed } = await import("./SaleTrades.tsx");
const { ChartCoin, OwnTradeHistory, ShowFollowedTrades } = await import("#web/components/charts/kline/chart-coin.ts");
const { MinTrade } = await import("#web/components/charts/kline/marker-filter.ts");
const { KeyLevels } = await import("#web/components/charts/kline/key-levels.ts");
const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
const { SocialAccountContext } = await import("#web/components/social/use-social-account.ts");

test("a graduated presale chart shows public profiles and wallets from its trade feed", async (t) => {
  const { document, window } = dom;
  t.mock.method(Date, "now", () => FIXTURE_NOW);
  t.mock.getter(window.HTMLElement.prototype, "clientWidth", () => 840);
  t.mock.getter(window.HTMLElement.prototype, "clientHeight", () => 420);
  t.mock.getter(window.HTMLElement.prototype, "offsetWidth", () => 840);
  t.mock.getter(window.HTMLElement.prototype, "offsetHeight", () => 420);
  const sale = fixtureDetail("kstl").presale;
  const thread = proofThread("KSTL");
  const buyer = thread.participants[0]!;
  const seller = thread.participants[1]!;
  // An hour apart, so each face has its own column: the one face of room over a candle holds each.
  const buyAt = FIXTURE_NOW - 3_599_000;
  const sellAt = FIXTURE_NOW - 299_000;
  const participants = [
    { ...buyer, events: [{ ...buyer.events![0]!, occurred_at_ms: buyAt }] },
    { ...seller, events: [{ ...seller.events![0]!, occurred_at_ms: sellAt }] },
  ];
  let tradeReads = 0;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    if (new URL(String(input), window.location.origin).pathname === "/api/social/home/activity") {
      tradeReads += 1;
      return Response.json({ ...thread, participants, presale_id: sale.presale_id, clock_ms: FIXTURE_NOW });
    }
    return Response.json({}, { status: 404 });
  });
  const candle = { open: "1", high: "2", low: "1", close: "1", volumeQuote: 10n, volumeMeme: 10n, volumeUsd: null, buys: 1, sells: 1, trades: 2 };
  const sources: DrawnSeries[] = [{ source: "venue", page: {
    poolKey: `cetus:0x${"f".repeat(64)}`, venue: "cetus", source: "venue", interval: "5m", migration: null,
    candles: Array.from({ length: 12 }, (_, bar) => ({ ...candle, bucketStart: FIXTURE_NOW - 3_600_000 + bar * 300_000 })),
  } }];
  const client = createTestQueryClient();
  const wallet = seller.actor;
  assert.equal(wallet.type, "address");
  client.setQueryData([TRADER_PROFILES_QUERY, "another chart", true], {
    [`${wallet.address}:${sellAt}`]: { callsign: "oldprofile", avatarUrl: null },
  });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  const profileMarker = () => container.querySelector('a[aria-label$=" · @maralin"][href="/@maralin"]');
  const walletMarker = () => container.querySelector(`a[aria-label$=" · ${wallet.short}"]`);
  const show = (traders: boolean) => act(async () => root.render(withQueryClient(client, <SaleTradeFeed sale={sale}>
    <MinTrade value={{ value: 0, set() {} }}>
      <KLineCoinChart sources={sources} interval="5m" memeDecimals={9} quoteDecimals={6} quoteUsd="1" quoteSymbol={sale.quote_symbol} latestAvailable label={sale.symbol} traders={traders} />
    </MinTrade>
  </SaleTradeFeed>)));
  await show(true);
  await waitFor(() => profileMarker() && walletMarker(), "the presale trader markers", 2_000);
  await show(false);
  assert.equal(profileMarker(), null);
  assert.equal(walletMarker(), null);
  await show(true);
  await waitFor(() => profileMarker() && walletMarker(), "the restored trader markers", 2_000);
  assert.equal(tradeReads, 1);
});

test("no candle moves when trader markers appear, leave or are switched off", async (t) => {
  const { document, window } = dom;
  t.mock.method(Date, "now", () => FIXTURE_NOW);
  t.mock.getter(window.HTMLElement.prototype, "clientWidth", () => 840);
  t.mock.getter(window.HTMLElement.prototype, "clientHeight", () => 420);
  t.mock.getter(window.HTMLElement.prototype, "offsetWidth", () => 840);
  t.mock.getter(window.HTMLElement.prototype, "offsetHeight", () => 420);
  const start = FIXTURE_NOW - 3_600_000;
  const at = start + 300_000;
  const sources: DrawnSeries[] = [{ source: "venue", page: {
    poolKey: `cetus:0x${"f".repeat(64)}`, venue: "cetus", source: "venue", interval: "5m", migration: null,
    candles: Array.from({ length: 12 }, (_, bar) => ({
      bucketStart: start + bar * 300_000, open: "1", high: "2", low: "1", close: "1.93", volumeQuote: 10n, volumeMeme: 10n, volumeUsd: null, buys: 1, sells: 0, trades: 1,
    })),
  } }];
  const trader = `0x${"a".repeat(64)}`;
  const swap: PersonTrade = { id: "swap", timestampMs: at + 1_000, address: trader, side: "buy", usd: 125, labels: [] };
  const client = createTestQueryClient();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  const show = (traders: boolean, trades: readonly PersonTrade[]) => act(async () => root.render(withQueryClient(client,
    <ChartPeopleTrades value={trades}>
      <KLineCoinChart sources={sources} interval="5m" memeDecimals={9} quoteDecimals={9} quoteUsd="1" quoteSymbol="SUI" latestAvailable label="Price" traders={traders} />
    </ChartPeopleTrades>,
  )));
  await show(false, []);
  const host = container.querySelector<HTMLElement>("[data-kline-plot]");
  assert.ok(host && host.hasAttribute("k-line-chart-id"));
  const chart = init(host);
  assert.ok(chart);
  const high = () => {
    const point = [chart.convertToPixel({ value: 2 }, { paneId: "candle_pane" })].flat()[0];
    assert.ok(point?.y !== undefined && Number.isFinite(point.y));
    return point.y;
  };
  const plain = high();
  await show(true, [{ ...swap, timestampMs: start - 1_000 }]);
  assert.equal(high(), plain, "switching traders on");
  await show(true, [swap]);
  await waitFor(() => container.querySelector("[data-side=buy][aria-label]"), "the matching trade marker", 2_000);
  assert.equal(high(), plain, "a marker arriving");
  await show(false, [swap]);
  assert.equal(high(), plain, "switching traders off");
  await show(true, [swap]);
  // Simulate the library's Y-axis mouse drag and reset without browser pointer geometry.
  const priceAxis = chart.getYAxes({ paneId: "candle_pane" })[0] as YAxis & {
    setRange: (range: AxisRange) => void;
    setAutoCalcTickFlag: (enabled: boolean) => void;
  };
  const manual = { from: 0, to: 10, range: 10, realFrom: 0, realTo: 10, realRange: 10, displayFrom: 0, displayTo: 10, displayRange: 10 };
  priceAxis.setRange(manual);
  chart.resize();
  await show(true, []);
  assert.deepEqual(priceAxis.getRange(), manual, "a trader disappearing preserves the manually scaled range");
  priceAxis.setAutoCalcTickFlag(true);
  chart.resize();
  await act(async () => {});
  assert.equal(high(), plain, "the candle returns to its place once the axis scales itself again");
});

test("a buy on the newest candle leaves the name of the entry level readable", async (t) => {
  const { document, window } = dom;
  for (const [side, size] of [["clientWidth", 840], ["offsetWidth", 840], ["clientHeight", 420], ["offsetHeight", 420]] as const) {
    t.mock.getter(window.HTMLElement.prototype, side, () => size);
  }
  // Enough candles to fill the plot, so the newest one stands under the names at its right edge.
  const count = 24;
  const start = FIXTURE_NOW - count * 300_000;
  const sources: DrawnSeries[] = [{ source: "venue", page: {
    poolKey: `cetus:0x${"f".repeat(64)}`, venue: "cetus", source: "venue", interval: "5m", migration: null,
    candles: Array.from({ length: count }, (_, bar) => ({
      bucketStart: start + bar * 300_000, open: "1", high: "2", low: "1", close: "1", volumeQuote: 10n, volumeMeme: 10n, volumeUsd: null, buys: 1, sells: 0, trades: 1,
    })),
  } }];
  const trades: readonly PersonTrade[] = [{ id: "newest", timestampMs: start + (count - 1) * 300_000 + 1_000, address: `0x${"a".repeat(64)}`, side: "buy", usd: 125, labels: [] }];
  const client = createTestQueryClient();
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  const show = (levels: readonly KeyLevel[], latest: boolean) => act(async () => root.render(withQueryClient(client,
    <KeyLevels value={levels}><ChartPeopleTrades value={trades}>
      <KLineCoinChart sources={sources} interval="5m" memeDecimals={9} quoteDecimals={9} quoteUsd="1" quoteSymbol="SUI" latestAvailable={latest} label="Price" traders />
    </ChartPeopleTrades></KeyLevels>,
  )));
  const top = () => Number.parseFloat(container.querySelector<HTMLElement>("[data-side=buy][aria-label]")?.style.top ?? "");
  await show([], false);
  await waitFor(() => top() > 0, "the buy's marker", 2_000);
  // The level is the candle's low, so its 16px name starts right where the buy's marker sits.
  const chart = init(container.querySelector<HTMLElement>("[data-kline-plot]")!)!;
  const nameBottom = [chart.convertToPixel({ value: 1 }, { paneId: "candle_pane" })].flat()[0]!.y! + 8;
  assert.ok(top() < nameBottom, "with no level, the marker sits beside its candle");
  const entry: readonly KeyLevel[] = [{ id: "entry", price: "1" }];
  await show(entry, false);
  await waitFor(() => top() >= nameBottom, "the marker past the name", 2_000);
  // The current price's tag takes that row and moves the name under it, where the marker stood.
  await show(entry, true);
  await waitFor(() => top() + 20 <= nameBottom || top() >= nameBottom + 19, "the marker off the name's new row", 2_000);
});

test("with other traders off, the viewer's own $1 buy is marked by name and stays after it leaves the feed", async (t) => {
  const { document, window } = dom;
  for (const [side, size] of [["clientWidth", 840], ["offsetWidth", 840], ["clientHeight", 420], ["offsetHeight", 420]] as const) {
    t.mock.getter(window.HTMLElement.prototype, side, () => size);
  }
  // The history read hangs while the feed moves on, then the server refuses it.
  let refuse = () => {};
  const refused = new Promise<void>(resolve => { refuse = resolve; });
  const read = t.mock.method(globalThis, "fetch", () => refused.then(() => Response.json({ error: { code: "not_found", message: "Not found" } }, { status: 404 })));
  const start = FIXTURE_NOW - 3_600_000;
  const sources: DrawnSeries[] = [{ source: "venue", page: {
    poolKey: `cetus:0x${"f".repeat(64)}`, venue: "cetus", source: "venue", interval: "5m", migration: null,
    candles: Array.from({ length: 12 }, (_, bar) => ({
      bucketStart: start + bar * 300_000, open: "1", high: "2", low: "1", close: "1.5", volumeQuote: 10n, volumeMeme: 10n, volumeUsd: null, buys: 1, sells: 0, trades: 1,
    })),
  } }];
  const wallet = `0x${"a".repeat(64)}`;
  const mine: PersonTrade = { id: "9:0:0:0", timestampMs: start + 301_000, address: null, profile: { callsign: "maralin", avatarUrl: null }, side: "buy", usd: 1, labels: [] };
  const other: PersonTrade = { ...mine, id: "10:0:0:0", timestampMs: start + 1_501_000, profile: { callsign: "kai", avatarUrl: null } };
  const account = { callsign: "maralin", avatar_url: null, wallets: [{ address: wallet }] } as never;
  const client = createTestQueryClient();
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  const show = (trades: readonly PersonTrade[], recorded = true) => act(async () => root.render(withQueryClient(client,
    <OwnTradeHistory value={recorded}><SocialViewerProvider signedIn sessionIdentity="did:maralin" callsign="maralin" getAccessToken={async () => "token"}>
      <SocialAccountContext value={{ status: "ready", account, refresh() {} }}><ChartCoin value="0x2::sui::SUI"><ChartPeopleTrades value={trades}>
        <KLineCoinChart sources={sources} interval="5m" memeDecimals={9} quoteDecimals={9} quoteUsd="1" quoteSymbol="SUI" latestAvailable label="Price" traders={false} />
      </ChartPeopleTrades></ChartCoin></SocialAccountContext>
    </SocialViewerProvider></OwnTradeHistory>,
  )));
  const markers = () => container.querySelectorAll("[data-side=buy][aria-label]").length;
  // The live row carries the wallet; the feed's next read carries the name in its place.
  await show([{ ...mine, address: wallet, profile: undefined }, other], false);
  await waitFor(() => markers() === 1, "only the viewer's marker", 2_000);
  assert.equal(read.mock.callCount(), 0, "a listed coin has no history to ask for");
  await show([mine, other]);
  assert.equal(markers(), 1, "the named row");
  await show([other]);
  assert.equal(markers(), 1, "off the feed, with the history read still open");
  assert.ok(read.mock.callCount() > 0);
  refuse();
  await waitFor(() => client.isFetching() === 0, "the history read to settle", 5_000);
  assert.equal(markers(), 1, "and once it is refused");
});

test("with other traders off, a followed person's trade is marked by the name a presale's feed gives it", async (t) => {
  const { document, window } = dom;
  for (const [side, size] of [["clientWidth", 840], ["offsetWidth", 840], ["clientHeight", 420], ["offsetHeight", 420]] as const) {
    t.mock.getter(window.HTMLElement.prototype, side, () => size);
  }
  const asked: string[][] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), window.location.origin).pathname;
    if (path === "/api/social/me/following/wallets") return Response.json({ wallets: [`0x${"a".repeat(64)}`] });
    if (path !== "/api/social/viewer-state") return Response.json({}, { status: 404 });
    asked.push(JSON.parse(String(init?.body)).callsigns);
    return Response.json({ reactions: {}, follows: { accounts: { kai: true }, presales: {} }, backers: {}, follows_you: {} });
  });
  const start = FIXTURE_NOW - 3_600_000;
  const sources: DrawnSeries[] = [{ source: "venue", page: {
    poolKey: `cetus:0x${"f".repeat(64)}`, venue: "cetus", source: "venue", interval: "5m", migration: null,
    candles: Array.from({ length: 12 }, (_, bar) => ({
      bucketStart: start + bar * 300_000, open: "1", high: "2", low: "1", close: "1.5", volumeQuote: 10n, volumeMeme: 10n, volumeUsd: null, buys: 1, sells: 0, trades: 1,
    })),
  } }];
  const named = (callsign: string, bar: number): PersonTrade => ({ id: `${bar}:0:0:0`, timestampMs: start + bar * 300_000 + 1_000, address: null, profile: { callsign, avatarUrl: null }, side: "buy", usd: 120, labels: [] });
  const trades = [named("kai", 5), named("rho", 1)];
  const account = { account_id: "me", callsign: "maralin", avatar_url: null, wallets: [] } as never;
  const token = async () => "token";
  const client = createTestQueryClient();
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  const show = (following: boolean) => act(async () => root.render(withQueryClient(client,
    <SocialViewerProvider signedIn sessionIdentity="did:maralin" callsign="maralin" getAccessToken={token}>
      <SocialAccountContext value={{ status: "ready", account, refresh() {} }}>
        <ShowFollowedTrades value={following}><ChartPeopleTrades value={trades}>
          <KLineCoinChart sources={sources} interval="5m" memeDecimals={9} quoteDecimals={9} quoteUsd="1" quoteSymbol="SUI" latestAvailable label="Price" traders={false} />
        </ChartPeopleTrades></ShowFollowedTrades>
      </SocialAccountContext>
    </SocialViewerProvider>,
  )));
  const markers = () => [...container.querySelectorAll("[data-side=buy][aria-label]")].map(marker => marker.getAttribute("aria-label"));
  await show(false);
  await waitFor(() => client.isFetching() === 0 || null, "the followed wallets", 2_000);
  assert.deepEqual(asked, [], "nothing is asked while the layer is off");
  await show(true);
  await waitFor(() => markers().length === 1 || null, "the followed person's marker", 3_000);
  assert.match(markers()[0] ?? "", /kai/);
  assert.deepEqual(asked, [["kai", "rho"]]);
});

test("the grouped trader marker opens wallet actions and public profiles", async (t) => {
  const { document, window } = dom;
  t.mock.getter(window.HTMLElement.prototype, "clientWidth", () => 840);
  t.mock.getter(window.HTMLElement.prototype, "clientHeight", () => 420);
  t.mock.getter(window.HTMLElement.prototype, "offsetWidth", () => 840);
  t.mock.getter(window.HTMLElement.prototype, "offsetHeight", () => 420);
  const start = FIXTURE_NOW - 3_600_000;
  const at = start + 300_000;
  const address = `0x${"f1".repeat(32)}`;
  const trade = { timestampMs: at, side: "buy", usd: 120, labels: [] } satisfies Omit<PersonTrade, "id" | "address" | "profile">;
  const trades: PersonTrade[] = [
    { ...trade, id: "profile", address: null, profile: { callsign: "maralin", avatarUrl: null } },
    { ...trade, id: "wallet", address },
    ...["a", "b", "c", "d", "e", "1", "2", "3"].map((digit, index) => ({ ...trade, id: digit, address: `0x${digit.repeat(64)}`, timestampMs: at + index + 1 })),
  ];
  const sources: DrawnSeries[] = [{ source: "venue", page: {
    poolKey: `cetus:0x${"f".repeat(64)}`, venue: "cetus", source: "venue", interval: "5m", migration: null,
    candles: Array.from({ length: 12 }, (_, bar) => ({
      bucketStart: start + bar * 300_000, open: "1", high: "2", low: "1", close: "1.93", volumeQuote: 10n, volumeMeme: 10n, volumeUsd: null, buys: 1, sells: 0, trades: 1,
    })),
  } }];
  const client = createTestQueryClient();
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });

  const show = (currentTrades: readonly PersonTrade[]) => act(async () => root.render(withQueryClient(client, (
    <ChartPeopleTrades value={currentTrades}>
      <KLineCoinChart sources={sources} interval="5m" memeDecimals={9} quoteDecimals={9} quoteUsd="1" quoteSymbol="SUI" latestAvailable label="Price" traders />
    </ChartPeopleTrades>
  ))));
  await show(trades);
  const group = await waitFor(() => container.querySelector<HTMLElement>('[data-traders="10"]'), "the grouped trader marker", 2_000);
  assert.ok(group);
  await act(async () => group.click());
  const list = await waitFor(() => document.querySelector('ul[aria-label="Traders"]'), "the trader list", 2_000);
  assert.ok(list);
  const profile = list.querySelector('a[href="/@maralin"]')?.closest("li");
  assert.ok(profile);
  assert.equal(profile.querySelector('button[aria-label*="Copy wallet address"]'), null);
  const wallet = list.querySelector(`a[href="https://suiscan.xyz/mainnet/account/${address}"]`)?.closest("li");
  assert.ok(wallet);
  const copy = wallet.querySelector<HTMLButtonElement>('button[aria-label*="Copy wallet address"]');
  assert.ok(copy);
  const recent = `0x${"ef".repeat(32)}`;
  const refreshedTrades: PersonTrade[] = [...trades, { ...trade, id: "recent", address: recent, timestampMs: at + 1 }];
  const wallets = () => [...list.querySelectorAll("a[target=_blank]")].map((link) => link.getAttribute("href"));
  const initialWallets = wallets();
  const initialLabel = group.getAttribute("aria-label");
  assert.match(initialLabel ?? "", /^Buy · 10 traders · 10 trades · \$1\.2K total · .+ · led by 0x/);
  assert.equal(list.querySelectorAll("time[datetime]").length, 10);
  copy.focus();
  await show(trades.slice(0, -1));
  await waitFor(() => group.getAttribute("aria-label")?.startsWith("Buy · 9 traders"), "the live group count", 2_000);
  assert.deepEqual(wallets(), initialWallets, "the open wallet list stays stable when the marker shrinks");
  assert.equal(document.activeElement, copy);
  assert.match(list.closest('[role="dialog"]')?.textContent ?? "", /10 traders · 10 trades/);

  await show(refreshedTrades);
  assert.deepEqual(wallets(), initialWallets);
  assert.equal(document.activeElement, copy);
  const clipboard = Object.getOwnPropertyDescriptor(window.navigator, "clipboard");
  const copies: string[] = [];
  const writeText = async (value: string) => { copies.push(value); };
  Object.defineProperty(window.navigator, "clipboard", { configurable: true, value: { writeText } });
  t.after(() => {
    if (clipboard) Object.defineProperty(window.navigator, "clipboard", clipboard);
    else Reflect.deleteProperty(window.navigator, "clipboard");
  });
  await act(async () => copy.click());
  assert.deepEqual(copies, [address]);
  assert.equal(copy.getAttribute("aria-label"), "Copied");
  const dialog = list.closest('[role="dialog"]');
  assert.ok(dialog);
  assert.doesNotMatch(dialog.textContent ?? "", /Coin trades across all venues/);

  // The mark takes a new trade in on its next frame; the card lists whom the mark holds when it opens.
  await waitFor(() => group.getAttribute("aria-label")?.startsWith("Buy · 11 traders"), "the new trader in the mark", 2_000);
  await act(async () => group.click());
  await waitFor(() => !document.querySelector('ul[aria-label="Traders"]'), "the trader list to close", 2_000);
  await act(async () => group.click());
  await waitFor(() => document.querySelector(`ul[aria-label="Traders"] a[href="https://suiscan.xyz/mainnet/account/${recent}"]`), "the refreshed trader list", 2_000);

  // Few traders with many trades fill the card too, and only a list that takes focus scrolls with the keys.
  const busy = trades.slice(1, 5).flatMap((one) => [0, 1, 2].map((again) => ({ ...one, id: `${one.id}:${again}`, timestampMs: one.timestampMs + again * 10 })));
  await act(async () => group.click());
  await show(busy);
  const few = await waitFor(() => container.querySelector<HTMLElement>('[data-traders="4"]'), "a marker of four traders", 2_000);
  await act(async () => few!.click());
  const lines = await waitFor(() => document.querySelector<HTMLElement>('ul[aria-label="Traders"]'), "their list", 2_000);
  assert.deepEqual([lines!.querySelectorAll("time[datetime]").length, lines!.tabIndex], [12, 0]);
});
