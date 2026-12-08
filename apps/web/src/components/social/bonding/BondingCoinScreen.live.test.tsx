import assert from "node:assert/strict";
import test from "node:test";
import type { CoinTradeListener, MarketStreamListener, MarketTrade } from "#web/components/launchpad/market-stream-hub.ts";
import { installTestDom, recordAnimations, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { coinScreenFixture } from "../../../../test/fixtures/social/bonding/coin-screen-fixtures.ts";
import { curvePoolSummary, CURVE_POOL_KEY, VENUE_POOL_KEY } from "../../../../../../packages/core/test/fixtures/modules/launchpad-coin/fixtures.ts";
import type { CoinPage } from "@blast/core/modules/launchpad-coin/contracts.ts";
import type { SocialPriceHistory } from "@blast/core/web/contracts/prices.ts";
import { quotePriceType } from "@blast/core/web/contracts/create.ts";
import { HIDDEN_AMOUNT } from "@blast/core/web/format.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { coinKey, MarketStreamHub } = await import("#web/components/launchpad/market-stream-hub.ts");
const { LiveScreen } = await import("#web/components/launchpad/coin/LiveScreen.tsx");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { priceQuery } = await import("#web/components/social/prices/price-client.ts");
const { useCoinPriceCurrency } = await import("#web/components/launchpad/chart/CoinPriceCurrency.tsx");
const { setShellPref } = await import("#web/components/blast-ui/use-shell-prefs.ts");
const { ChartLastTrade } = await import("#web/components/launchpad/chart/ChartLastTrade.tsx");
const { noteOwnTrade, openingCurvePrice, publishChartPrice, useChartPrice } = await import("#web/components/launchpad/chart/chart-live-price.ts");
const { StreamedPrice } = await import("#web/components/launchpad/coin/StreamedPrice.tsx");
const { BondingCoinScreen } = await import("./BondingCoinScreen.tsx");
const { CoinPriceFigure } = await import("./CoinPageParts.tsx");
const { coinsByIdsQuery } = await import("#web/components/social/coin-home/home-client.ts");
const { fixtureMarket } = await import("../../../../test/fixtures/presale-pages/market-fixtures.ts");

test("a new trade flashes a price change below display precision", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  const animations = recordAnimations();
  await act(async () => root.render(<CoinPriceFigure price="0.00012201" tradeId="1" />));
  assert.equal(container.textContent, "$0.000122");
  assert.equal(container.querySelector("button"), null);
  assert.equal(animations.all.length, 0);
  await act(async () => root.render(<CoinPriceFigure price="0.00012202" tradeId="2" />));
  assert.equal(container.textContent, "$0.000122");
  assert.equal(animations.all.length, 1);
});

function ChartCurrencyProbe() {
  const selection = useCoinPriceCurrency();
  return <output aria-label="Chart currency">{selection?.unit} {selection?.quoteUsd}</output>;
}

test("a graduated coin keeps its page volume through stats frames without volume", async (t) => {
  const fixture = coinScreenFixture("migrated");
  assert.ok(fixture.coin.state === "available" && fixture.venue?.state === "available");
  const coin = fixture.coin.data;
  const page = { ...fixture, launchId: "partial-volume-launch", coin: { ...fixture.coin,
    data: { ...coin, stats: { ...coin.stats, day: { ...coin.stats.day, volumeUsd: "1000" } } },
  } };
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  client.setQueryData(coinsByIdsQuery([coin.coinType], "24h", undefined, true).queryKey, {
    coins: [], missing: [coin.coinType], clock_ms: Date.now(), window: "24h",
    as_of: { checkpoint: 1, timestamp_ms: Date.now(), lag_ms: 0 }, pool_volumes: {},
  });
  t.mock.method(globalThis, "fetch", () => new Promise<Response>(() => {}));
  const original = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  Object.defineProperty(globalThis, "WebSocket", { value: class {}, configurable: true, writable: true });
  const listeners: MarketStreamListener[] = [];
  t.mock.method(MarketStreamHub.prototype, "observe", () => () => {});
  t.mock.method(MarketStreamHub.prototype, "subscribe", ({ listener }: { listener: MarketStreamListener }) => {
    listeners.push(listener);
    return { state: () => "live", ready: () => true, stop: () => {} };
  });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    if (original) Object.defineProperty(globalThis, "WebSocket", original);
    else Reflect.deleteProperty(globalThis, "WebSocket");
    client.clear();
  });
  const slots = { activity: null, chart: <div>Chart fixture</div>, discovery: null, execution: null, holders: null, market: null, overview: null, theses: null };
  await act(async () => root.render(<AppRouterContext value={{ bfcacheId: "test", back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch: async () => {} }}><QueryProvider client={client}><LiveScreen enabled>
    <BondingCoinScreen page={page} details={null} slots={slots} expected={{ network: "mainnet", deployment: "fixture" }} />
  </LiveScreen></QueryProvider></AppRouterContext>));
  const volume = () => [...container.querySelectorAll("dt")].find((label) => label.textContent === "Volume 24h")?.parentElement?.textContent;
  assert.equal(volume(), "Volume 24h$1K");
  const checkpoint = fixture.venue.provenance.checkpoint! + 1;
  await act(async () => {
    for (const listener of listeners) {
      listener.state("live");
      listener.stats?.({ type: "coin_stats", coin: coin.coinType, pool_key: VENUE_POOL_KEY,
        checkpoint, timestamp_ms: Date.now(), cursor: `${checkpoint}:0:0:0`, provenance: {}, holders: 1204 });
    }
  });
  await waitFor(() => container.querySelector('[aria-label="Market overview"]')?.textContent?.includes("1,204") ?? false, "the partial stats frame is applied", 5_000);
  assert.equal(volume(), "Volume 24h$1K");
});

test("both coin price consumers show the best known close at once, and after the viewer's trade only one that includes it", async (t) => {
  // Its own launch: the viewer's trades are kept for the tab's lifetime.
  const page = { ...coinScreenFixture("live"), launchId: "own-trade-launch" };
  assert.ok(page.curve.state === "available");
  const curve = page.curve;
  const checkpoint = curve.provenance.checkpoint!;
  const container = document.createElement("div");
  const root = createRoot(container);
  const client = createTestQueryClient();
  t.after(async () => {
    await act(async () => root.unmount());
    publishChartPrice(CURVE_POOL_KEY, null);
    client.clear();
  });

  function LastClose() {
    return <output>{useChartPrice(CURVE_POOL_KEY)?.price ?? "—"}</output>;
  }
  const slots = { activity: null, chart: <LastClose />, discovery: null, execution: null, holders: null, market: null, overview: null, theses: null };
  const render = (at: number) => act(async () => root.render(<QueryProvider client={client}>
    <BondingCoinScreen page={{ ...page, curve: { ...curve, provenance: { ...curve.provenance, checkpoint: at } } }} details={null} slots={slots} />
  </QueryProvider>));
  const publish = (at: number, price: string) => act(async () => publishChartPrice(CURVE_POOL_KEY, {
    provenance: { ...curve.provenance, checkpoint: at }, poolKey: CURVE_POOL_KEY, cursor: null, price,
  }));
  const header = () => container.querySelector('[aria-label="Price chart"]')?.firstElementChild?.querySelector("strong")?.textContent;
  // The waiting row keeps the last price's space, unseen, so the page below it does not move.
  const held = () => container.querySelector('[aria-label="Price chart"]')?.firstElementChild?.querySelector('strong[aria-hidden="true"]')?.textContent;
  const values = () => [header(), container.querySelector("output")?.textContent];
  const timing = () => container.querySelector('[aria-label="Price chart"]')?.firstElementChild?.querySelector("[data-timing-state]");
  await render(checkpoint);
  assert.deepEqual(values(), ["—", "—"]);
  assert.equal(timing()?.getAttribute("data-timing-state"), "pending");
  await act(async () => publishChartPrice(CURVE_POOL_KEY, { price: null, provenance: curve.provenance }));
  assert.equal(timing()?.getAttribute("data-timing-state"), "settled");
  assert.equal(timing()?.getAttribute("data-timing-as-of"), String(curve.provenance.timestampMs));
  await act(async () => publishChartPrice(CURVE_POOL_KEY, { price: null, provenance: curve.provenance, coveredByLive: true }));
  assert.equal(timing()?.getAttribute("data-timing-state"), "settled");
  assert.equal(timing()?.hasAttribute("data-timing-as-of"), false, "a live dash has no aging number");
  // A quiet pool's close can predate the page's read: it is still the price.
  await publish(checkpoint - 5, "1.25");
  const shown = header();
  assert.ok(shown && shown !== "—");
  assert.equal(values()[1], "1.25");
  assert.equal(held(), undefined);
  // A routine page refresh does not hide it.
  await render(checkpoint + 1);
  assert.equal(header(), shown);
  assert.equal(values()[1], "1.25");
  // The viewer's own trade does, until a close includes it.
  await act(async () => noteOwnTrade(page.launchId, checkpoint + 2));
  assert.deepEqual(values(), ["—", "—"]);
  assert.equal(held(), shown);
  assert.equal(timing()?.getAttribute("data-timing-state"), "pending");
  await act(async () => publishChartPrice(CURVE_POOL_KEY, { price: null, provenance: { ...curve.provenance, checkpoint: checkpoint + 1 } }));
  assert.equal(timing()?.getAttribute("data-timing-state"), "pending");
  await publish(checkpoint + 2, "1.5");
  assert.ok(header() && header() !== "—");
  assert.equal(values()[1], "1.5");
  assert.equal(held(), undefined);
});

test("curve progress advances and a delayed trade or page read cannot undo the buy", async (t) => {
  const page = coinScreenFixture("live");
  assert.ok(page.curve.state === "available");
  const read = page.curve;
  const checkpoint = read.provenance.checkpoint! + 1;
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const ask = { kind: "coin", id: quotePriceType(read.data.launch.quoteType), window: "1h" } as const;
  client.setQueryData<SocialPriceHistory | null>(priceQuery(ask).queryKey, () => ({
    presale_id: null, coin_type: ask.id, tier: "5m", from_ms: 0, points: [],
    price_usd: "2", price_as_of_ms: Date.now(), price_24h_usd: null,
    change_24h_bps: null, day_open_usd: null, day_open_ms: null,
  }));
  const original = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  Object.defineProperty(globalThis, "WebSocket", { value: class {}, configurable: true, writable: true });
  // Every observer of the coin hears each frame, as on the real hub.
  const subscribers = new Set<CoinTradeListener>();
  const listener: CoinTradeListener = {
    live: (...args) => { for (const subscriber of subscribers) subscriber.live(...args); },
    trade: (frame) => { for (const subscriber of subscribers) subscriber.trade(frame); },
  };
  let observing = false;
  t.mock.method(MarketStreamHub.prototype, "observe", (coin: string, subscriber: CoinTradeListener) => {
    assert.equal(coin, read.data.launch.coinType);
    observing = true;
    subscribers.add(subscriber);
    subscriber.live(true);
    return () => {
      subscribers.delete(subscriber);
      observing = subscribers.size > 0;
    };
  });
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    if (original) Object.defineProperty(globalThis, "WebSocket", original);
    else Reflect.deleteProperty(globalThis, "WebSocket");
    client.clear();
  });
  const slots = { activity: null, chart: <><ChartLastTrade /><ChartCurrencyProbe /></>, discovery: null, execution: null, holders: null, market: null, overview: null, theses: null };
  const render = (data: CoinPage) => act(async () => root.render(
    <QueryProvider client={client}>
      <BondingCoinScreen page={data} details={null} slots={slots} />
    </QueryProvider>,
  ));
  const tradeTime = Date.now();
  const tradeIso = new Date(tradeTime).toISOString();
  const tradeTitle = tradeIso.slice(0, 19).replace("T", " ") + " UTC";
  const summary = curvePoolSummary("live");
  const after = { ...summary, price: "1", market_cap: "5000000000000", inputs: { ...summary.inputs as object, quote_reserve: "1500000000000" } };
  const send = (position: number, data: unknown, poolKey = CURVE_POOL_KEY, quoteAmount = 1_000_000_000n) => act(async () => listener.trade({
    checkpoint, poolKey, summary: data, trade: { cursor: `${checkpoint}:0:${position}:0`, timestampMs: tradeTime, side: "buy", kind: "buy", price: "0.8", quoteAmount } as MarketTrade["trade"],
  }));
  const price = () => container.querySelector('[aria-label="Price chart"]')?.firstElementChild?.querySelector("strong")?.textContent;
  const figures = () => {
    const card = container.querySelector('[aria-label="Launch progress"]')!;
    return [card.querySelector("b")?.textContent, card.querySelector("strong")?.textContent,
      card.querySelector("progress")?.value, price(), card.querySelector("dd")?.textContent];
  };
  await render({
    ...page,
    curve: { state: "unavailable", reason: "not_ready", provenance: read.provenance },
    fresh: { status: "unavailable", reason: "not_ready" },
  });
  assert.equal(observing, false);
  await render(page);
  const findCurrency = (unit: string) => [...container.querySelectorAll<HTMLButtonElement>('[aria-label="Price currency"] button')].find((button) => button.textContent === unit)!;
  const chartCurrency = () => container.querySelector('[aria-label="Chart currency"]')?.textContent?.trim();
  assert.equal(chartCurrency(), "USD 2");
  assert.equal(price(), "—");
  await act(async () => findCurrency("SUI").click());
  assert.equal(chartCurrency(), "SUI");
  assert.equal(price(), "—");
  const baseline = figures();
  const headline = () => container.querySelector('[data-chart-last-trade="headline"]');
  const tradeAge = () => headline()?.querySelector("time") ?? null;
  const tradeCue = () => headline()?.querySelector("[data-solid-activity]") ?? null;
  const status = () => headline()?.querySelector('[role="status"]')?.textContent;
  assert.ok(headline(), "the price header reserves space before the first event");
  assert.equal(status(), "");
  assert.equal(tradeAge(), null);
  assert.equal(tradeCue(), null);
  assert.equal(container.querySelectorAll('[role="group"][aria-label="Price currency"]').length, 1);
  await send(9, summary);
  await send(10, after);
  assert.deepEqual(figures(), ["1,500SUI", "50%", 50, "—", "$2M"]);
  const firstAge = tradeAge();
  assert.equal(container.querySelector('[aria-label="Price chart"] [data-chart-last-trade]:not([data-chart-last-trade="headline"])'), null);
  assert.equal(firstAge?.getAttribute("datetime"), tradeIso);
  assert.equal(container.querySelectorAll("[data-solid-activity]").length, 1);
  assert.equal(tradeCue()?.textContent, "Buy +1\u00a0SUI");
  assert.equal(status(), "New buy");
  await send(9, summary);
  await send(10, summary);
  assert.equal(tradeAge(), firstAge);
  assert.deepEqual(figures(), ["1,500SUI", "50%", 50, "—", "$2M"]);
  // Equal-size trades preserve the inline age element when figures stay the same.
  await send(11, after);
  assert.equal(tradeAge()?.getAttribute("datetime"), firstAge!.getAttribute("datetime"));
  assert.equal(tradeAge(), firstAge, "equal-size trades reuse the headline readout");
  const secondAge = tradeAge();
  const secondCue = tradeCue();
  await send(11, null);
  await send(12, summary, "another-pool");
  const otherId = "0x" + "aa".repeat(32);
  await send(13, { ...summary, pool_id: otherId, pool_key: `blast_curve:${otherId}` });
  await send(14, curvePoolSummary("migrated"));
  await render({ ...page, curve: { ...read, provenance: { ...read.provenance, checkpoint: null } } });
  assert.deepEqual(figures(), ["1,500SUI", "50%", 50, "—", "$2M"]);
  await render({ ...page });
  assert.deepEqual(figures(), ["1,500SUI", "50%", 50, "—", "$2M"]);
  await render({ ...page, curve: { ...read, provenance: { ...read.provenance, checkpoint } } });
  assert.deepEqual(figures(), baseline);
  assert.equal(tradeAge(), secondAge, "confirming history preserves the observed buy");
  await act(async () => listener.live(false));
  assert.equal(tradeAge(), secondAge, "a disconnected stream keeps the last trade readable");
  assert.ok(container.querySelector("[data-chart-last-trade] time"), "the observed trade time survives a disconnect");
  assert.equal(tradeCue(), secondCue);
  await render(page);
  assert.notDeepEqual(figures(), baseline);
  const animations = recordAnimations();
  await send(15, summary);
  assert.deepEqual(figures(), baseline, "catch-up updates the summary");
  assert.equal(tradeAge()?.getAttribute("datetime"), tradeIso);
  assert.equal(animations.all.length, 0, "catch-up can change the figures without cueing any of them");
  await act(async () => listener.live(true));
  await send(16, after);
  assert.equal(tradeAge()?.getAttribute("datetime"), tradeIso);
  assert.equal(tradeCue()?.textContent, "Buy +1\u00a0SUI");
  await render({ ...page, curve: { ...read, provenance: { ...read.provenance, checkpoint: checkpoint + 1 } } });
  assert.deepEqual(figures(), baseline, "a newer authoritative page takes over the figures");
  const whileDelayed = animations.all.length;
  await send(17, after);
  assert.equal(animations.all.length, whileDelayed, "late receipts behind the page stay quiet");
  await render({ ...page, curve: { ...read, provenance: { ...read.provenance, checkpoint: null } } });
  await send(17, summary);
  assert.deepEqual(figures(), baseline, "a rejected stale receipt cannot consume the cursor of a later valid trade");
  await send(18, summary, CURVE_POOL_KEY, 500_000_000_000n);
  assert.equal(tradeCue()?.textContent, "Buy +500\u00a0SUI");
  assert.equal(tradeCue()?.getAttribute("data-large"), "true", "the current rate values a 500 SUI buy at $1,000");
  await act(async () => setShellPref("amountsHidden", true));
  assert.equal(tradeCue()?.textContent, `Buy ${HIDDEN_AMOUNT}`);
  assert.equal(tradeCue()?.hasAttribute("title"), false);
  assert.equal(tradeAge()?.getAttribute("datetime"), tradeIso);
  assert.equal(tradeAge()?.getAttribute("title"), tradeTitle, "hiding amounts keeps the exact trade time inspectable");
  await act(async () => setShellPref("amountsHidden", false));
  const graduated = coinScreenFixture("migrated");
  const venueCheckpoint = graduated.venue?.provenance?.checkpoint;
  assert.ok(venueCheckpoint != null);
  await render(graduated);
  assert.equal(observing, true, "the graduated card follows the recorded venue");
  assert.equal(tradeAge(), null);
  await send(17, after);
  assert.equal(tradeAge(), null, "the old curve cannot cue a graduated market");
  const headlines = () => {
    const card = container.querySelector('[aria-label="Market overview"]')!;
    const fdvLabel = Array.from(card.querySelectorAll("dt")).find((label) => label.textContent === "FDV");
    return [price(), fdvLabel?.nextElementSibling?.textContent];
  };
  const baselineVenue = headlines();
  const swap = (position: number, side: "buy" | "sell", poolKey: string = VENUE_POOL_KEY, at = checkpoint, price = "0.5", fdvUsd: string | null = "37200") => act(async () => listener.trade({
    poolKey, checkpoint: at, summary: null,
    trade: { cursor: `${at}:0:${position}:0`, timestampMs: tradeTime, kind: "swap", side, price, fdvUsd, trader: "0x1", quoteAmount: 1_000_000_000n } as MarketTrade["trade"],
  }));
  await swap(19, "sell", VENUE_POOL_KEY, venueCheckpoint);
  assert.equal(tradeAge(), null, "a swap already covered by the initial venue snapshot stays quiet");
  await swap(20, "sell", "cetus:0x" + "12".repeat(32));
  assert.equal(tradeAge(), null, "an unrelated venue trade stays silent");
  await swap(21, "sell");
  assert.deepEqual(headlines(), ["—", "$37.2K"]);
  await act(async () => findCurrency("USD").click());
  assert.equal(chartCurrency(), "USD 2");
  assert.equal(price(), "—");
  await act(async () => findCurrency("SUI").click());
  const sellAge = tradeAge();
  assert.equal(sellAge?.getAttribute("datetime"), tradeIso);
  const sellCue = tradeCue();
  assert.equal(sellCue?.getAttribute("data-solid-activity"), "sell");
  await swap(21, "sell");
  assert.equal(tradeAge(), sellAge);
  assert.equal(tradeCue(), sellCue, "a second receipt for the same swap cannot flash twice");
  await swap(22, "buy", VENUE_POOL_KEY, checkpoint, "0.6", "38100");
  assert.deepEqual(headlines(), ["—", "$38.1K"]);
  await swap(21, "sell");
  assert.deepEqual(headlines(), ["—", "$38.1K"], "a late swap in the same checkpoint cannot undo both figures");
  assert.equal(tradeAge()?.getAttribute("datetime"), tradeIso);
  assert.equal(tradeCue()?.getAttribute("data-solid-activity"), "buy");
  await swap(23, "buy", VENUE_POOL_KEY, checkpoint, "0.7", null);
  assert.deepEqual(headlines(), ["—", undefined], "a missing USD rate cannot label an older cap as current");
  assert.ok(graduated.venue);
  await render({ ...graduated, venue: { ...graduated.venue, provenance: { ...graduated.venue.provenance!, checkpoint } } });
  assert.deepEqual(headlines(), baselineVenue, "the complete venue snapshot takes over once it catches up");
  await act(async () => listener.live(false));
  assert.equal(tradeAge()?.getAttribute("datetime"), tradeIso, "the latest venue trade stays readable across the disconnect");
  assert.equal(tradeCue()?.textContent, "BluefinBuy +1\u00a0SUI", "the latest venue trade stays readable across the disconnect");
  await act(async () => findCurrency("USD").click());
  await act(async () => {
    client.setQueryData(priceQuery(ask).queryKey, null);
  });
  await waitFor(() => findCurrency("USD").disabled, "USD is unavailable when its rate disappears");
  assert.equal(findCurrency("SUI").getAttribute("aria-pressed"), "true");
  assert.equal(chartCurrency(), "SUI");
  assert.equal(price(), "—");
});

// This fails if Holders keeps the page read's count while the stream moves it, shows an unknown count as 0, or the
// dollar rate waits on its 60 s read after the stream sends the quote coin's price.
test("a bonding coin's holders and dollar rate follow the stream, and an unknown holder count shows no figure", async (t) => {
  const page = coinScreenFixture("live");
  assert.ok(page.curve.state === "available" && page.coin.state === "available");
  const read = page.curve;
  const quote = quotePriceType(read.data.launch.quoteType);
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  client.setQueryData<SocialPriceHistory | null>(priceQuery({ kind: "coin", id: quote, window: "1h" }).queryKey, () => ({
    presale_id: null, coin_type: quote, tier: "5m", from_ms: 0, points: [],
    price_usd: "2", price_as_of_ms: Date.now(), price_24h_usd: null,
    change_24h_bps: null, day_open_usd: null, day_open_ms: null,
  }));
  const original = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  Object.defineProperty(globalThis, "WebSocket", { value: class {}, configurable: true, writable: true });
  const listeners: MarketStreamListener[] = [];
  t.mock.method(MarketStreamHub.prototype, "observe", () => () => {});
  t.mock.method(MarketStreamHub.prototype, "subscribe", ({ listener }: { listener: MarketStreamListener }) => {
    listeners.push(listener);
    return { state: () => "live", ready: () => true, stop: () => {} };
  });
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    if (original) Object.defineProperty(globalThis, "WebSocket", original);
    else Reflect.deleteProperty(globalThis, "WebSocket");
    client.clear();
  });
  const unknown = { ...page, coin: { ...page.coin, data: { ...page.coin.data, stats: { ...page.coin.data.stats, holders: null } } } };
  const slots = { activity: null, chart: <ChartCurrencyProbe />, discovery: null, execution: null, holders: null, market: null, overview: null, theses: null };
  await act(async () => root.render(
    <AppRouterContext value={{ bfcacheId: "test", back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch: async () => {} }}>
      <QueryProvider client={client}>
        <LiveScreen enabled>
          <BondingCoinScreen page={unknown} details={null} slots={slots} expected={{ network: "mainnet", deployment: "fixture" }} />
        </LiveScreen>
      </QueryProvider>
    </AppRouterContext>,
  ));
  const progress = () => container.querySelector('[aria-label="Launch progress"]')?.textContent ?? "";
  const rate = () => container.querySelector('[aria-label="Chart currency"]')?.textContent?.trim();
  assert.ok(progress(), "the progress card is drawn");
  assert.doesNotMatch(progress(), /Holders/, "an unknown count is no figure, never 0");
  assert.equal(rate(), "USD 2", "the 60 s read stands in before the stream's first price");
  // A quiet coin's replayed frame sits at or before the page's read: its 24h move still shows, since the read has none.
  const quiet = read.provenance.checkpoint!;
  const row = () => container.querySelector('[class*="marketPrice"]')?.textContent ?? "";
  await act(async () => {
    for (const listener of listeners) {
      listener.state("live");
      listener.stats?.({ type: "coin_stats", coin: read.data.launch.coinType, pool_key: CURVE_POOL_KEY, checkpoint: quiet, timestamp_ms: Date.now(), cursor: `${quiet}:0:0:0`, provenance: {}, market: { change_24h_bps: "1250" } });
    }
  });
  await waitFor(() => /\+12\.50%/.test(row()), "the replayed frame's 24h move", 5_000);
  const checkpoint = read.provenance.checkpoint! + 5;
  const quoteKey = coinKey(quote);
  assert.ok(quoteKey);
  await act(async () => {
    for (const listener of listeners) {
      listener.stats?.({ type: "coin_stats", coin: read.data.launch.coinType, pool_key: CURVE_POOL_KEY, checkpoint, timestamp_ms: Date.now(), cursor: `${checkpoint}:0:0:0`, provenance: {}, holders: 1_204 });
      listener.state("live");
      listener.prices?.({ checkpoint, prices: [{ coin_type: quoteKey, usd_price: "3.42", as_of_ms: Date.now() }] });
    }
  });
  await waitFor(() => /Holders1,204/.test(progress()), "the stream's holder count", 5_000);
  await waitFor(() => rate() === "USD 3.42", "the stream's quote price", 5_000);
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  await act(async () => {
    for (const listener of listeners) listener.pool?.(CURVE_POOL_KEY, "reconnecting");
    t.mock.timers.tick(12_000);
  });
  assert.doesNotMatch(container.textContent ?? "", /reconnecting/i);
  assert.match(progress(), /Holders1,204/);
  assert.equal(rate(), "USD 3.42");
  t.mock.timers.reset();
});

// This fails if a quiet curve coin's page shows no 24h move while Home has one, if that move ignores the live price,
// or if Home's move outlasts a newer streamed one.
test("a quiet bonding coin shows Home's 24h move at the live price until the stream sends a newer one", async (t) => {
  const page = coinScreenFixture("live");
  assert.ok(page.curve.state === "available");
  const read = page.curve;
  const quote = quotePriceType(read.data.launch.quoteType);
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  client.setQueryData<SocialPriceHistory | null>(priceQuery({ kind: "coin", id: quote, window: "1h" }).queryKey, () => ({
    presale_id: null, coin_type: quote, tier: "5m", from_ms: 0, points: [],
    price_usd: "2", price_as_of_ms: Date.now(), price_24h_usd: null,
    change_24h_bps: null, day_open_usd: null, day_open_ms: null,
  }));
  const coinType = read.data.launch.coinType;
  const homePriceAt = Date.now();
  const homeAt = read.provenance.checkpoint! + 1;
  client.setQueryData(coinsByIdsQuery([coinType], "24h", undefined, true).queryKey, {
    coins: [{
      ...fixtureMarket(), presale_id: null, coin_type: coinType, price_as_of_ms: homePriceAt, change_24h_bps: 800,
      // The day opened at $0.002 a coin (a pool price of 1 at $2 a SUI); the open holds for five minutes.
      live_inputs: { total_supply: null, circulating_supply: null, open_1h_usd: null, open_24h_usd: "0.002", baselines_until_ms: Date.now() + 300_000 },
    }], missing: [], clock_ms: Date.now(), window: "24h",
    as_of: { checkpoint: homeAt, timestamp_ms: Date.now(), lag_ms: 0 }, pool_volumes: {},
  });
  const original = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  Object.defineProperty(globalThis, "WebSocket", { value: class {}, configurable: true, writable: true });
  const listeners: MarketStreamListener[] = [];
  t.mock.method(MarketStreamHub.prototype, "observe", () => () => {});
  t.mock.method(MarketStreamHub.prototype, "subscribe", ({ listener }: { listener: MarketStreamListener }) => {
    listeners.push(listener);
    return { state: () => "live", ready: () => true, stop: () => {} };
  });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    if (original) Object.defineProperty(globalThis, "WebSocket", original);
    else Reflect.deleteProperty(globalThis, "WebSocket");
    publishChartPrice(CURVE_POOL_KEY, null);
    client.clear();
  });
  const slots = { activity: null, chart: null, discovery: null, execution: null, holders: null, market: null, overview: null, theses: null };
  await act(async () => root.render(
    <AppRouterContext value={{ bfcacheId: "test", back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch: async () => {} }}>
      <QueryProvider client={client}>
        <LiveScreen enabled>
          <BondingCoinScreen page={page} details={null} slots={slots} expected={{ network: "mainnet", deployment: "fixture" }} />
        </LiveScreen>
      </QueryProvider>
    </AppRouterContext>,
  ));
  const row = () => container.querySelector('[class*="marketPrice"]')?.textContent ?? "";
  const frame = (checkpoint: number, market: Record<string, unknown>) => act(async () => {
    for (const listener of listeners) {
      listener.state("live");
      listener.stats?.({ type: "coin_stats", coin: coinType, pool_key: CURVE_POOL_KEY, checkpoint, timestamp_ms: Date.now(), cursor: `${checkpoint}:0:0:0`, provenance: {}, market });
    }
  });
  await waitFor(() => /\+8\.00%/.test(row()), "Home's 24h move", 5_000);
  // A chart seed older than Home cannot revalue its move. A newer $0.0022 observation can.
  const publish = (timestampMs: number, checkpoint: number) => act(async () => publishChartPrice(CURVE_POOL_KEY, {
    provenance: { ...read.provenance, checkpoint, timestampMs }, poolKey: CURVE_POOL_KEY, cursor: null, price: "1.1",
  }));
  await publish(homePriceAt - 1, homeAt);
  assert.match(row(), /\+8\.00%/);
  await publish(homePriceAt + 1, homeAt + 1);
  await waitFor(() => /\+10\.00%/.test(row()), "Home's move at the live price", 5_000);
  // The stream has no trade a day back for a quiet coin: its frame carries no move, and Home's stands.
  await frame(homeAt + 1, { change_24h_bps: null });
  assert.match(row(), /\+10\.00%/);
  await frame(homeAt + 2, { change_24h_bps: "1250" });
  await waitFor(() => /\+12\.50%/.test(row()), "the newer streamed move", 5_000);
});

test("an untraded curve leads with its opening market cap until the chart receives a trade", async (t) => {
  const fixture = coinScreenFixture("live");
  assert.ok(fixture.curve.state === "available");
  const { data } = fixture.curve;
  const curve = { ...fixture.curve, data: {
    ...data,
    launch: { ...data.launch, economics: { ...data.launch.economics, price: "1" } },
    stats: { ...data.stats, all: { ...data.stats.all, trades: 0 } },
  } };
  const page = { ...fixture, curve, launchId: "market-cap-launch" };
  // The coin stats price reads the same opening.
  const stats = <span data-stats-price><StreamedPrice poolKey={CURVE_POOL_KEY} expected={null} checkpoint={curve.provenance.checkpoint} opening={openingCurvePrice(page)} memeDecimals={6} quoteDecimals={9} quoteSymbol="SUI" /></span>;
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const ask = { kind: "coin", id: quotePriceType(curve.data.launch.quoteType), window: "1h" } as const;
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    publishChartPrice(CURVE_POOL_KEY, null);
    container.remove();
    client.clear();
  });
  client.setQueryData<SocialPriceHistory | null>(priceQuery(ask).queryKey, () => ({
    presale_id: null, coin_type: ask.id, tier: "5m", from_ms: 0, points: [],
    price_usd: "2", price_as_of_ms: Date.now(), price_24h_usd: null,
    change_24h_bps: null, day_open_usd: null, day_open_ms: null,
  }));
  const slots = { activity: null, chart: stats, discovery: null, execution: null, holders: null, market: null, overview: null, theses: null };
  await act(async () => root.render(<QueryProvider client={client}><BondingCoinScreen page={page} details={null} slots={slots} /></QueryProvider>));
  // 1 quote atom per meme atom is 0.001 SUI a coin (6 and 9 decimals).
  await act(async () => publishChartPrice(CURVE_POOL_KEY, { provenance: curve.provenance, price: null, coveredByLive: true }));
  const row = () => container.querySelector('[class*="marketPrice"]')!;
  const label = () => row().querySelector("span")?.textContent;
  const lead = () => row().querySelector("strong")?.textContent;
  const small = () => row().querySelector("[data-cap-price]")?.textContent;
  // $0.002 a coin times 999,998,000 coins live (the supply less the pending burn).
  assert.equal(label(), "Market cap");
  assert.match(container.querySelector("[data-stats-price]")!.textContent!, /^0\.001\s*SUI$/);
  assert.equal(lead(), "$2M");
  assert.equal(small(), "Price $0.002");
  const sui = [...container.querySelectorAll<HTMLButtonElement>('[aria-label="Price currency"] button')].find((button) => button.textContent === "SUI")!;
  await act(async () => sui.click());
  assert.equal(lead(), "$2M");
  assert.match(small()!, /^Price 0\.001\s*SUI$/);
  await act(async () => publishChartPrice(CURVE_POOL_KEY, { provenance: { ...curve.provenance, checkpoint: curve.provenance.checkpoint! + 1 }, poolKey: CURVE_POOL_KEY, cursor: `${curve.provenance.checkpoint! + 1}:0:0:0`, price: "2" }));
  assert.match(container.querySelector("[data-stats-price]")!.textContent!, /^0\.002\s*SUI$/);
  assert.equal(lead(), "$4M");
  assert.match(small()!, /^Price 0\.002\s*SUI$/);
  // Once the curve has traded, its opening price no longer stands in for an empty read.
  const traded = { ...page, curve: { ...curve, data: { ...curve.data, stats: { ...curve.data.stats, all: { ...curve.data.stats.all, trades: 1 } } } } };
  await act(async () => root.render(<QueryProvider client={client}><BondingCoinScreen page={traded} details={null} slots={slots} /></QueryProvider>));
  await act(async () => publishChartPrice(CURVE_POOL_KEY, { provenance: curve.provenance, price: null, coveredByLive: true }));
  assert.equal(lead(), "—");
});

test("the coin stats price takes an opening only from the expected deployment", async (t) => {
  const { curve } = coinScreenFixture("live");
  assert.ok(curve.state === "available");
  const provenance = { ...curve.provenance, network: "mainnet" as const, deployment: "a".repeat(64) };
  const opening = (deployment: string) => ({ price: "1", poolKey: CURVE_POOL_KEY, cursor: null, quiet: true as const, provenance: { ...provenance, deployment } });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    publishChartPrice(CURVE_POOL_KEY, null);
    container.remove();
  });
  const expected = { network: "mainnet" as const, deployment: provenance.deployment };
  const shown = (deployment: string) => <StreamedPrice poolKey={CURVE_POOL_KEY} expected={expected} checkpoint={provenance.checkpoint} opening={opening(deployment)} memeDecimals={6} quoteDecimals={9} quoteSymbol="SUI" />;
  await act(async () => root.render(<>{shown(provenance.deployment)}</>));
  await act(async () => publishChartPrice(CURVE_POOL_KEY, { provenance, price: null, coveredByLive: true }));
  assert.match(container.textContent!, /^0\.001\s*SUI$/);
  await act(async () => root.render(<>{shown("b".repeat(64))}</>));
  assert.equal(container.textContent, "—");
});

test("a streamed trade newer than the page ends the opening market cap before the chart has one", async (t) => {
  const fixture = coinScreenFixture("live");
  assert.ok(fixture.curve.state === "available");
  const { data } = fixture.curve;
  const curve = { ...fixture.curve, data: {
    ...data,
    launch: { ...data.launch, economics: { ...data.launch.economics, price: "1" } },
    stats: { ...data.stats, all: { ...data.stats.all, trades: 0 } },
  } };
  const page = { ...fixture, curve, launchId: "opening-tick-launch" };
  const checkpoint = curve.provenance.checkpoint!;
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const original = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  Object.defineProperty(globalThis, "WebSocket", { value: class {}, configurable: true, writable: true });
  const subscribers = new Set<CoinTradeListener>();
  t.mock.method(MarketStreamHub.prototype, "observe", (_coin: string, subscriber: CoinTradeListener) => {
    subscribers.add(subscriber);
    subscriber.live(true);
    return () => subscribers.delete(subscriber);
  });
  const container = document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    publishChartPrice(CURVE_POOL_KEY, null);
    container.remove();
    if (original) Object.defineProperty(globalThis, "WebSocket", original);
    else Reflect.deleteProperty(globalThis, "WebSocket");
    client.clear();
  });
  const ask = { kind: "coin", id: quotePriceType(curve.data.launch.quoteType), window: "1h" } as const;
  client.setQueryData<SocialPriceHistory | null>(priceQuery(ask).queryKey, () => ({
    presale_id: null, coin_type: ask.id, tier: "5m", from_ms: 0, points: [],
    price_usd: "2", price_as_of_ms: Date.now(), price_24h_usd: null,
    change_24h_bps: null, day_open_usd: null, day_open_ms: null,
  }));
  const slots = { activity: null, chart: null, discovery: null, execution: null, holders: null, market: null, overview: null, theses: null };
  await act(async () => root.render(<QueryProvider client={client}><BondingCoinScreen page={page} details={null} slots={slots} /></QueryProvider>));
  await act(async () => publishChartPrice(CURVE_POOL_KEY, { provenance: curve.provenance, price: null, coveredByLive: true }));
  const lead = () => container.querySelector('[class*="marketPrice"]')!.querySelector("strong")?.textContent;
  assert.equal(lead(), "$2M");
  // The activity stream saw a trade the chart has not priced yet: the opening no longer holds.
  await act(async () => subscribers.forEach((subscriber) => subscriber.trade({
    checkpoint: checkpoint + 1, poolKey: CURVE_POOL_KEY, summary: curvePoolSummary("live"),
    trade: { cursor: `${checkpoint + 1}:0:0:0`, timestampMs: Date.now(), side: "buy", kind: "buy", price: "2", quoteAmount: 1_000_000_000n } as MarketTrade["trade"],
  })));
  assert.equal(lead(), "—");
});

test("a bonding page shows the day move once in its header and keeps space only while it is pending", async (t) => {
  const page = { ...coinScreenFixture("live"), launchId: "move-slot-launch" };
  assert.ok(page.curve.state === "available");
  const read = page.curve;
  const coinType = read.data.launch.coinType;
  const quote = quotePriceType(read.data.launch.quoteType);
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  // The rate read never answers unless the test sets it.
  t.mock.method(globalThis, "fetch", () => new Promise<Response>(() => {}));
  const homeRead = (coins: readonly ReturnType<typeof fixtureMarket>[]) => client.setQueryData(coinsByIdsQuery([coinType], "24h", undefined, true).queryKey, {
    coins, missing: [], clock_ms: Date.now(), window: "24h",
    as_of: { checkpoint: read.provenance.checkpoint! + 1, timestamp_ms: Date.now(), lag_ms: 0 }, pool_volumes: {},
  });
  // Home has read this coin's day move.
  homeRead([{ ...fixtureMarket(), presale_id: null, coin_type: coinType, change_24h_bps: 800, live_inputs: undefined }]);
  const original = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  Object.defineProperty(globalThis, "WebSocket", { value: class {}, configurable: true, writable: true });
  const listeners: MarketStreamListener[] = [];
  t.mock.method(MarketStreamHub.prototype, "observe", () => () => {});
  t.mock.method(MarketStreamHub.prototype, "subscribe", ({ listener }: { listener: MarketStreamListener }) => {
    listeners.push(listener);
    return { state: () => "live", ready: () => true, stop: () => {} };
  });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    if (original) Object.defineProperty(globalThis, "WebSocket", original);
    else Reflect.deleteProperty(globalThis, "WebSocket");
    publishChartPrice(CURVE_POOL_KEY, null);
    client.clear();
  });
  const slots = { activity: null, chart: <div>Chart fixture</div>, discovery: null, execution: null, holders: null, market: null, overview: null, theses: null };
  await act(async () => root.render(
    <AppRouterContext value={{ bfcacheId: "test", back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch: async () => {} }}>
      <QueryProvider client={client}>
        <LiveScreen enabled>
          <BondingCoinScreen page={page} details={null} slots={slots} expected={{ network: "mainnet", deployment: "fixture" }} />
        </LiveScreen>
      </QueryProvider>
    </AppRouterContext>,
  ));
  const footMove = () => container.querySelector("[data-coin-chart-header] [class*='priceChange']");
  assert.equal(container.querySelector("[data-chart-foot] [class*='priceChange']"), null);
  const lead = () => container.querySelector('[class*="marketPrice"] strong')?.textContent;
  const frame = (checkpoint: number, market: Record<string, unknown>) => act(async () => {
    for (const listener of listeners) {
      listener.state("live");
      listener.stats?.({ type: "coin_stats", coin: coinType, pool_key: CURVE_POOL_KEY, checkpoint, timestamp_ms: Date.now(), cursor: `${checkpoint}:0:0:0`, provenance: {}, market });
    }
  });
  // The rate is still read: the cap is a dash, and Home's known move shows beside it.
  assert.equal(lead(), "—");
  await waitFor(() => /^\+8\.00% 24h$/.test(footMove()?.textContent ?? ""), "Home's move while the rate is read", 5_000);
  assert.equal(footMove()?.getAttribute("data-held"), null);
  // The rate lands; a coin Home does not list has no move until the stream's first frame: its slot waits unseen.
  await act(async () => {
    client.setQueryData<SocialPriceHistory | null>(priceQuery({ kind: "coin", id: quote, window: "1h" }).queryKey, () => ({
      presale_id: null, coin_type: quote, tier: "5m", from_ms: 0, points: [],
      price_usd: "2", price_as_of_ms: Date.now(), price_24h_usd: null,
      change_24h_bps: null, day_open_usd: null, day_open_ms: null,
    }));
    homeRead([]);
  });
  await waitFor(() => footMove()?.getAttribute("data-held") === "true", "the held slot before the first frame", 5_000);
  // A frame that knows there is no day's move: the slot goes, nothing holds space for it.
  const at = read.provenance.checkpoint! + 2;
  await frame(at, { change_24h_bps: null });
  await waitFor(() => footMove() === null, "no slot for a known-absent move", 5_000);
  await frame(at + 1, { change_24h_bps: "500" });
  await waitFor(() => /^\+5\.00% 24h$/.test(footMove()?.textContent ?? ""), "the streamed move", 5_000);
});
