import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { CoinTradeListener, MarketStreamListener, MarketTrade } from "#web/components/launchpad/market-stream-hub.ts";
import { installTestDom, recordAnimations, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { coinScreenFixture } from "../../../../test/fixtures/social/bonding/coin-screen-fixtures.ts";
import { wireProvenance, curvePoolSummary, CURVE_POOL_KEY, VENUE_POOL_KEY } from "../../../../../../packages/core/test/fixtures/modules/launchpad-coin/fixtures.ts";
import type { CoinPage } from "@blast/core/modules/launchpad-coin/contracts.ts";
import type { SocialPriceHistory } from "@blast/core/web/contracts/prices.ts";
import type { OpensRead } from "#web/components/social/prices/use-coin-returns.ts";
import { quotePriceType } from "@blast/core/web/contracts/create.ts";

installTestDom();
const { CoinReturnStrip } = await import("#web/components/blast-ui/blocks/coin/CoinReturnStrip.tsx");
const { PriceCurrencySelect } = await import("#web/components/blast-ui/blocks/coin/PriceCurrencySelect.tsx");

function priceCurrency(container: HTMLElement) {
  const selector = () => container.querySelector<HTMLSelectElement>('select[aria-label="Price currency"]')!;
  return {
    selector,
    async choose(value: "usd" | "quote") {
      await act(async () => {
        selector().value = value;
        selector().dispatchEvent(new window.Event("change", { bubbles: true }));
      });
    },
  };
}

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { coinKey, MarketStreamHub } = await import("#web/components/launchpad/market-stream-hub.ts");
const { LiveScreen } = await import("#web/components/launchpad/coin/LiveScreen.tsx");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { priceQuery } = await import("#web/components/social/prices/price-client.ts");
const { coinOpensQuery } = await import("#web/components/social/prices/use-coin-returns.ts");
const { useCoinPriceCurrency } = await import("#web/components/launchpad/chart/CoinPriceCurrency.tsx");
const { setShellPref, useShellPrefs } = await import("#web/components/blast-ui/use-shell-prefs.ts");
const { JOIN_HOLD_MS } = await import("#web/components/launchpad/coin/live-coin.ts");
const { ChartLastTrade } = await import("#web/components/launchpad/chart/ChartLastTrade.tsx");
const { noteOwnTrade, publishChartPrice, useChartPrice } = await import("#web/components/launchpad/chart/chart-live-price.ts");
const { BondingCoinScreen } = await import("./BondingCoinScreen.tsx");
const { CoinPriceFigure } = await import("./CoinHeaderParts.tsx");
const { useCoinFlow, useListedFlowPlace } = await import("./coin-flow.ts");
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
  client.setQueryData(coinsByIdsQuery([coin.coinType], "24h", undefined, "row").queryKey, {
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
  const volume = () => [...container.querySelectorAll("dt")].find((label) => label.textContent === "24h volume")?.parentElement?.textContent;
  assert.equal(volume(), "24h volume$1K24h volume: $1K (trades with a price)", "this sum leaves out trades without a price");
  const checkpoint = fixture.venue.provenance.checkpoint! + 1;
  await act(async () => {
    for (const listener of listeners) {
      listener.state("live");
      listener.stats?.({ type: "coin_stats", coin: coin.coinType, pool_key: VENUE_POOL_KEY,
        checkpoint, timestamp_ms: Date.now(), cursor: `${checkpoint}:0:0:0`, provenance: {}, holders: 1204 });
    }
  });
  // Holders rides the desktop header beside the cap.
  await waitFor(() => container.querySelector("[data-header-facts]")?.textContent?.includes("1,204") ?? false, "the partial stats frame is applied", 5_000);
  assert.equal(volume(), "24h volume$1K24h volume: $1K (trades with a price)", "this sum leaves out trades without a price");
});

test("a launch nobody traded in a day shows no buys and sells from its own read, until a trade's message is newer", async (t) => {
  const fixture = coinScreenFixture("live");
  assert.ok(fixture.coin.state === "available");
  const coin = fixture.coin.data;
  const provenance = { ...fixture.coin.provenance, timestampMs: Date.now() };
  const page = { ...fixture, launchId: "quiet-day-launch", coin: { ...fixture.coin, provenance,
    data: { ...coin, stats: { ...coin.stats, day: { ...coin.stats.day, volumeQuote: 0n, volumeUsd: null, buys: 0, sells: 0, trades: 0 } } },
  } };
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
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
  container.dataset.blastUi = "";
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
  const spoken = () => container.querySelector("[data-coin-flow] [aria-label^='Last']")?.getAttribute("aria-label") ?? "";
  await waitFor(() => /as of \d\d:\d\d: bought \$0, sold \$0, Net \$0$/.test(spoken()), "the zeros of its own read");
  const checkpoint = provenance.checkpoint! + 1;
  const window = { buys: 1, sells: 0, trades: 1, volume_usd: "12.5", buy_usd: "12.5", sell_usd: "0", unpriced: 0, buyers: 1, sellers: 0, change_bps: null };
  await act(async () => {
    for (const listener of listeners) {
      listener.stats?.({ type: "coin_stats", coin: coin.coinType, pool_key: CURVE_POOL_KEY, checkpoint, timestamp_ms: Date.now(), cursor: `${checkpoint}:0:0:0`, provenance: {},
        lifecycle: "live", windows: { "5m": window, "1h": window, "6h": window, "24h": window } });
    }
  });
  await waitFor(() => /: bought \$12\.50, sold \$0, Net \+\$12\.50$/.test(spoken()), "the first trade's own message");
  const line = container.querySelector<HTMLElement>("[data-coin-flow] [aria-label^='Last']")!;
  await act(async () => line.click());
  await waitFor(() => /Dollars bought and sold over the 24 hours up to/.test(document.body.textContent ?? ""), "the day's note");
  assert.match(document.body.textContent!, /The bar compares dollars bought with dollars sold\.Net \+\$12\.50/);
  assert.doesNotMatch(document.body.textContent!, /wallets? bought/, "no count that Home's day lacks");
});

test("a listed coin's first answer decides the block's place for the next page, and a page without one decides nothing", async (t) => {
  const Flow = (known: Parameters<typeof useCoinFlow>[0]) => { useListedFlowPlace(useCoinFlow(known)); return null; };
  const visit = async (quiet: Parameters<typeof useCoinFlow>[0]["quiet"]) => {
    localStorage.removeItem("blast.coinFlow");
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(<Flow stats={null} quote="SUI" quiet={quiet} waiting />));
    await act(async () => root.unmount());
    return localStorage.getItem("blast.coinFlow");
  };
  t.after(() => setShellPref("coinFlow", false));
  assert.equal(await visit(null), null);
  assert.equal(await visit({ checkpoint: 1, atMs: Date.now() }), "true");
});

for (const late of [true, false]) {
  test(`numbers that come ${late ? "after the first answer" : "at once"} and go again give the block its place on the next page, and leave the open page as it is`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    localStorage.removeItem("blast.coinFlow");
    const Flow = (known: Parameters<typeof useCoinFlow>[0]) => { useListedFlowPlace(useCoinFlow(known)); return String(useShellPrefs().coinFlow); };
    // The page's own root carries the choice of the page on screen.
    const page = document.body.appendChild(document.createElement("div"));
    page.dataset.blastUi = "";
    const root = createRoot(page);
    t.after(() => {
      setShellPref("coinFlow", false);
      page.remove();
    });
    const remembered = () => localStorage.getItem("blast.coinFlow");
    const draw = (quiet: Parameters<typeof useCoinFlow>[0]["quiet"]) => act(async () => root.render(<Flow stats={null} quote="SUI" quiet={quiet} />));
    const hold = () => act(async () => t.mock.timers.tick(JOIN_HOLD_MS));
    await draw(null);
    if (late) {
      await hold();
      assert.equal(remembered(), "false", "no numbers in time");
    }
    await draw({ checkpoint: 1, atMs: Date.now() });
    assert.equal(remembered(), "true", "a reload or a closed tab opens with the place");
    await draw(null);
    if (!late) await hold();
    assert.equal(remembered(), "true", "they came during this visit");
    assert.equal(page.textContent, "false", "the page on screen keeps its own");
    await act(async () => root.unmount());
    assert.equal(remembered(), "true", "the next coin has the place too");
    assert.equal(page.hasAttribute("data-coin-flow-place"), true, "from its first paint");
  });
}

/** What a skeleton stands in for: the text it hides, in the size of the figure to come. */
const WAITING = "00.0K";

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
  const header = () => container.querySelector('[aria-label="Price chart"] [data-cap-price] strong')?.textContent;
  // The waiting row keeps the last price's space, unseen, so the page below it does not move.
  const held = () => container.querySelector('[aria-label="Price chart"] [data-cap-price] strong[aria-hidden="true"]')?.textContent;
  const values = () => [header(), container.querySelector("output")?.textContent];
  const timing = () => container.querySelector('[aria-label="Price chart"]')?.firstElementChild?.querySelector("[data-timing-state]");
  await render(checkpoint);
  assert.deepEqual(values(), [WAITING, "—"]);
  assert.equal(timing()?.getAttribute("data-timing-state"), "pending");
  await act(async () => publishChartPrice(CURVE_POOL_KEY, { price: null, provenance: curve.provenance }));
  assert.equal(timing()?.getAttribute("data-timing-state"), "settled");
  assert.equal(header(), "—", "a read that found no price has nothing on its way");
  assert.equal(timing()?.getAttribute("data-timing-as-of"), String(curve.provenance.timestampMs));
  await act(async () => publishChartPrice(CURVE_POOL_KEY, { price: null, provenance: curve.provenance, coveredByLive: true }));
  assert.equal(timing()?.getAttribute("data-timing-state"), "settled");
  assert.equal(timing()?.hasAttribute("data-timing-as-of"), false, "a live dash has no aging number");
  // A quiet pool's close can predate the page's read: it is still the price.
  await publish(checkpoint - 5, "1.25");
  const shown = header();
  assert.match(shown ?? "", /[1-9]/);
  assert.equal(values()[1], "1.25");
  assert.equal(held(), undefined);
  // A routine page refresh does not hide it.
  await render(checkpoint + 1);
  assert.equal(header(), shown);
  assert.equal(values()[1], "1.25");
  // The viewer's own trade does, until a close includes it.
  await act(async () => noteOwnTrade(page.launchId, checkpoint + 2));
  assert.deepEqual(values(), [WAITING, "—"]);
  assert.equal(held(), shown);
  assert.equal(timing()?.getAttribute("data-timing-state"), "pending");
  await act(async () => publishChartPrice(CURVE_POOL_KEY, { price: null, provenance: { ...curve.provenance, checkpoint: checkpoint + 1 } }));
  assert.equal(timing()?.getAttribute("data-timing-state"), "pending");
  await publish(checkpoint + 2, "1.5");
  assert.match(header() ?? "", /[1-9]/);
  assert.notEqual(header(), shown, "the header advances to the new close");
  assert.equal(values()[1], "1.5");
  assert.equal(held(), undefined);
});

/** A launch's page with its share card, and the market cap that card states. */
async function sharePage(t: TestContext, launchId: string) {
  const page = { ...coinScreenFixture("live"), launchId };
  assert.ok(page.curve.state === "available");
  const curve = page.curve;
  const container = document.body.appendChild(document.createElement("div"));
  container.dataset.blastUi = "";
  const root = createRoot(container);
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const quote = quotePriceType(curve.data.launch.quoteType);
  client.setQueryData<SocialPriceHistory | null>(priceQuery({ kind: "coin", id: quote, window: "1h" }).queryKey, () => ({
    presale_id: null, coin_type: quote, tier: "5m", from_ms: 0, points: [],
    price_usd: "2", price_as_of_ms: Date.now(), price_24h_usd: null,
    change_24h_bps: null, day_open_usd: null, day_open_ms: null,
  }));
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    publishChartPrice(CURVE_POOL_KEY, null);
    client.clear();
  });
  const slots = { activity: null, chart: <div>Chart fixture</div>, discovery: null, execution: null, holders: null, market: null, overview: null, theses: null };
  await act(async () => root.render(<QueryProvider client={client}><BondingCoinScreen page={page} details={null} slots={slots} /></QueryProvider>));
  const card = () => document.querySelector('[role="dialog"] svg[role="img"]')!;
  return {
    checkpoint: curve.provenance.checkpoint!,
    publish: (at: number, price: string) => act(async () => publishChartPrice(CURVE_POOL_KEY, {
      provenance: { ...curve.provenance, checkpoint: at }, poolKey: CURVE_POOL_KEY, cursor: null, price,
    })),
    trade: (at: number) => act(async () => noteOwnTrade(launchId, at)),
    share: () => act(async () => container.querySelector<HTMLButtonElement>('button[aria-label^="Share card"]')!.click()),
    close: () => act(async () => document.querySelector<HTMLButtonElement>('[role="dialog"] button[aria-label="Close"]')!.click()),
    cap: () => /Market cap ([^,]+)/.exec(card().getAttribute("aria-label")!)![1]!,
    /** Whether the card draws a cap or its dash, not the block that holds their place. */
    drawn: () => [...card().querySelectorAll("text")].some((text) => text.getAttribute("font-style") === "italic"),
  };
}

/** Holds the card's five-second wait until the returned call ends it. The page's own five-second clock ticks through the same timer, so every one held since ends. */
function holdCapWait(t: TestContext) {
  const later = globalThis.setTimeout;
  const held: (() => void)[] = [];
  t.mock.method(globalThis, "setTimeout", (run: () => void, ms?: number) => {
    if (ms !== 5_000) return later(run, ms);
    held.push(run);
    return later(() => {}, 0);
  });
  return () => act(async () => held.splice(0).forEach((run) => run()));
}

/** On 2026-12-23 a card opened right after a buy kept the market cap from before it. */
test("a share card opened right after the viewer's trade waits for the headline's price, and not for ever", async (t) => {
  const page = await sharePage(t, "own-trade-share-launch");
  await page.publish(page.checkpoint, "1.25");
  await page.share();
  const before = page.cap();
  assert.match(before, /[1-9]/);
  await page.close();

  await page.trade(page.checkpoint + 2);
  await page.share();
  assert.deepEqual([page.cap(), page.drawn()], ["—", false], "the card opens at once and holds the cap's place");
  await page.publish(page.checkpoint + 2, "2.5");
  const after = page.cap();
  assert.match(after, /[1-9]/);
  assert.notEqual(after, before);
  await page.publish(page.checkpoint + 3, "5");
  assert.equal(page.cap(), after, "the card then stands as it is");
  await page.trade(page.checkpoint + 5);
  assert.deepEqual([page.cap(), page.drawn()], ["—", false], "a trade that settles under the open card starts the wait again");
  await page.publish(page.checkpoint + 5, "7.5");
  assert.notEqual(page.cap(), "—");
  assert.notEqual(page.cap(), after);
  await page.close();

  await page.trade(page.checkpoint + 9);
  const waitOut = holdCapWait(t);
  await page.share();
  assert.equal(page.drawn(), false);
  await waitOut();
  assert.deepEqual([page.cap(), page.drawn()], ["—", true], "never the cap from before the trade");
});

test("a share card takes the page's own cap when the chart never brings a price", async (t) => {
  const page = await sharePage(t, "chartless-share-launch");
  const waitOut = holdCapWait(t);
  await page.share();
  assert.equal(page.drawn(), false);
  await waitOut();
  assert.equal(page.drawn(), true);
  assert.match(page.cap(), /[1-9]/);
});

test("curve progress advances and a delayed trade or page read cannot undo the buy", async (t) => {
  const page = coinScreenFixture("live");
  assert.ok(page.curve.state === "available");
  const read = page.curve;
  const checkpoint = read.provenance.checkpoint! + 1;
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const coinType = read.data.launch.coinType;
  client.setQueryData(coinsByIdsQuery([coinType], "24h", undefined, "row").queryKey, {
    coins: [{ ...fixtureMarket(), presale_id: null, coin_type: coinType }], missing: [], clock_ms: Date.now(), window: "24h",
    as_of: { checkpoint: checkpoint - 1, timestamp_ms: Date.now(), lag_ms: 0 }, pool_volumes: {},
  });
  const ask = { kind: "coin", id: quotePriceType(read.data.launch.quoteType), window: "1h" } as const;
  client.setQueryData<SocialPriceHistory | null>(priceQuery(ask).queryKey, () => ({
    presale_id: null, coin_type: ask.id, tier: "5m", from_ms: 0, points: [],
    price_usd: "2", price_as_of_ms: Date.now(), price_24h_usd: null,
    change_24h_bps: null, day_open_usd: null, day_open_ms: null,
  }));
  const original = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  Object.defineProperty(globalThis, "WebSocket", { value: class {}, configurable: true, writable: true });
  // The figures and the opening price each listen; every trade reaches both.
  const listeners = new Set<CoinTradeListener>();
  const listener: Pick<CoinTradeListener, "trade" | "live"> = {
    trade: (row) => listeners.forEach((each) => each.trade(row)),
    live: (on) => listeners.forEach((each) => each.live(on)),
  };
  t.mock.method(MarketStreamHub.prototype, "observe", (coin: string, subscriber: CoinTradeListener) => {
    assert.equal(coin, read.data.launch.coinType);
    listeners.add(subscriber);
    subscriber.live(true);
    return () => { listeners.delete(subscriber); };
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
  const slots = { activity: null, chart: <><ChartLastTrade placement="candle" showAge /><PriceCurrencySelect /><ChartCurrencyProbe /></>, discovery: null, execution: null, holders: null, market: null, overview: null, theses: null };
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
  const send = (position: number, data: unknown, poolKey = CURVE_POOL_KEY, quoteAmount = 1_000_000_000n, side: "buy" | "sell" = "buy") => act(async () => listener.trade({
    checkpoint, poolKey, summary: data, trade: { cursor: `${checkpoint}:0:${position}:0`, timestampMs: tradeTime, side, kind: side, price: "0.8", quoteAmount } as MarketTrade["trade"],
  }));
  const price = () => container.querySelector('[aria-label="Price chart"] [data-cap-price] strong')?.textContent;
  const figures = () => {
    const card = container.querySelector('[aria-label="Launch progress"]')!;
    // FDV by name, not the first `dd`: the facts row is the board's now, so which fact comes first is
    // a layout decision, and this test is about a figure not going backwards when a late read lands.
    const fdv = [...card.querySelectorAll("dt")].find((label) => label.textContent === "FDV");
    // Each figure by its own class, not by tag: the block's amount and percentage are both `b` now,
    // and its bar is a `role="progressbar"` span drawing an SVG rect rather than a `<progress>`.
    return [card.querySelector('[class*="bondLeft"] b')?.textContent, card.querySelector('[class*="bondPercent"]')?.textContent,
      card.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow"), price(), fdv?.nextElementSibling?.textContent];
  };
  await render({
    ...page,
    curve: { state: "unavailable", reason: "not_ready", provenance: read.provenance },
    fresh: { status: "unavailable", reason: "not_ready" },
  });
  assert.equal(listeners.size, 0);
  await render(page);
  const { selector, choose } = priceCurrency(container);
  const chartCurrency = () => container.querySelector('[aria-label="Chart currency"]')?.textContent?.trim();
  assert.equal(chartCurrency(), "USD 2");
  assert.equal(price(), WAITING);
  await choose("quote");
  assert.equal(chartCurrency(), "SUI");
  assert.equal(price(), WAITING);
  const beforeCap = () => [...container.querySelectorAll("dt")].find(label => label.textContent === "Before graduation")?.nextElementSibling?.textContent;
  const initialCap = beforeCap();
  assert.match(initialCap ?? "", /^\$/, "the desktop graduation estimate stays in USD in quote mode");
  const baseline = figures();
  const flag = () => container.querySelector('[data-chart-last-trade="candle"]');
  const tradeAge = () => flag()?.querySelector("time") ?? null;
  const tradeCue = () => flag()?.querySelector("[data-solid-activity]") ?? null;
  const status = () => flag()?.querySelector('[role="status"]')?.textContent;
  assert.ok(flag(), "the chart listens before the first event");
  assert.equal(container.querySelector("[data-coin-chart-header] [data-chart-last-trade]"), null);
  assert.equal(status(), "");
  assert.equal(tradeAge(), null);
  assert.equal(tradeCue(), null);
  assert.equal(container.querySelectorAll('select[aria-label="Price currency"]').length, 1);
  await send(9, summary);
  assert.equal(tradeCue()?.textContent, "Buy 1\u00a0SUI", "the first receipt is immediate");
  await send(10, after);
  await send(9, summary);
  await waitFor(() => figures()[1] === "50%", "a burst finishes on the newest valid summary", 1500);
  assert.deepEqual(figures(), ["1,500SUI left", "50%", "50", WAITING, "$2M"]);
  assert.match(beforeCap() ?? "", /^\$/);
  assert.notEqual(beforeCap(), initialCap, "the desktop estimate follows live reserves");
  const firstAge = tradeAge();
  assert.equal(container.querySelectorAll("[data-chart-last-trade]").length, 1, "the chart's flag is the page's only last trade");
  assert.equal(firstAge?.getAttribute("datetime"), tradeIso);
  assert.equal(container.querySelectorAll("[data-solid-activity]").length, 1);
  assert.equal(flag()?.firstElementChild?.textContent, "Last trade");
  assert.equal(tradeCue()?.textContent, "Buy 1\u00a0SUI");
  assert.equal(tradeCue()?.nextElementSibling, tradeAge());
  assert.equal(status(), "New buy");
  await send(9, summary);
  await send(10, summary);
  assert.equal(tradeAge(), firstAge);
  assert.deepEqual(figures(), ["1,500SUI left", "50%", "50", WAITING, "$2M"]);
  // Equal-size trades preserve the inline age element when figures stay the same.
  await send(11, after);
  assert.equal(tradeAge()?.getAttribute("datetime"), firstAge!.getAttribute("datetime"));
  assert.equal(tradeAge(), firstAge, "equal-size trades reuse the readout");
  const secondAge = tradeAge();
  const secondCue = tradeCue();
  await send(11, null);
  await send(12, summary, "another-pool");
  const otherId = "0x" + "aa".repeat(32);
  await send(13, { ...summary, pool_id: otherId, pool_key: `blast_curve:${otherId}` });
  await send(14, curvePoolSummary("migrated"));
  await render({ ...page, curve: { ...read, provenance: { ...read.provenance, checkpoint: null } } });
  assert.deepEqual(figures(), ["1,500SUI left", "50%", "50", WAITING, "$2M"]);
  await render({ ...page });
  assert.deepEqual(figures(), ["1,500SUI left", "50%", "50", WAITING, "$2M"]);
  await render({ ...page, curve: { ...read, provenance: { ...read.provenance, checkpoint } } });
  assert.deepEqual(figures(), baseline);
  assert.equal(beforeCap(), initialCap, "an authoritative read resets the estimate");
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
  await waitFor(() => figures()[1] === "50%", "live figures resume after catch-up", 1500);
  assert.equal(tradeAge()?.getAttribute("datetime"), tradeIso);
  assert.equal(tradeCue()?.textContent, "Buy 1\u00a0SUI");
  await render({ ...page, curve: { ...read, provenance: { ...read.provenance, checkpoint: checkpoint + 1 } } });
  assert.deepEqual(figures(), baseline, "a newer authoritative page takes over the figures");
  const whileDelayed = animations.all.length;
  await send(17, after);
  assert.equal(animations.all.length, whileDelayed, "late receipts behind the page stay quiet");
  await render({ ...page, curve: { ...read, provenance: { ...read.provenance, checkpoint: null } } });
  await send(17, summary);
  await waitFor(() => figures()[1] === baseline[1], "the valid receipt replaces the prior summary", 1500);
  assert.deepEqual(figures(), baseline, "a rejected stale receipt cannot consume the cursor of a later valid trade");
  await send(18, summary, CURVE_POOL_KEY, 500_000_000_000n);
  await waitFor(() => tradeCue()?.textContent === "Buy 500\u00a0SUI", "the trailing trade drives the cue", 1500);
  assert.equal(tradeCue()?.textContent, "Buy 500\u00a0SUI");
  assert.equal(tradeCue()?.getAttribute("data-large"), "true", "the current rate values a 500 SUI buy at $1,000");
  await act(async () => setShellPref("amountsHidden", true));
  assert.equal(tradeCue()?.textContent, "Buy 500\u00a0SUI", "a market trade is public");
  assert.deepEqual(figures(), baseline, "and so are the coin's own figures");
  assert.equal(tradeAge()?.getAttribute("datetime"), tradeIso);
  assert.equal(tradeAge()?.getAttribute("title"), tradeTitle, "hiding balances keeps the exact trade time inspectable");
  await act(async () => setShellPref("amountsHidden", false));
  // Same page, same checkpoint. The sell is newer even when the buy is delivered again.
  await send(19, after);
  await waitFor(() => figures()[2] === "50", "a buy advances the bonding bar", 1500);
  const sold = { ...after, inputs: { ...after.inputs, quote_reserve: "1200000000000" } };
  await send(20, sold, CURVE_POOL_KEY, 300_000_000_000n, "sell");
  await send(19, after);
  await waitFor(() => figures()[2] === "40", "a sell lowers bonding without a page read", 1500);
  assert.deepEqual(figures().slice(0, 3), ["1,800SUI left", "40%", "40"]);
  assert.equal(tradeCue()?.getAttribute("data-solid-activity"), "sell");
  const graduated = coinScreenFixture("migrated");
  const venueCheckpoint = graduated.venue?.provenance?.checkpoint;
  assert.ok(venueCheckpoint != null);
  await render(graduated);
  assert.ok(listeners.size > 0, "the graduated card follows the recorded venue");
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
  assert.deepEqual(headlines(), [WAITING, "$37.2K"]);
  await choose("usd");
  assert.equal(chartCurrency(), "USD 2");
  assert.equal(price(), WAITING);
  await choose("quote");
  const sellAge = tradeAge();
  assert.equal(sellAge?.getAttribute("datetime"), tradeIso);
  const sellCue = tradeCue();
  assert.equal(sellCue?.getAttribute("data-solid-activity"), "sell");
  await swap(21, "sell");
  assert.equal(tradeAge(), sellAge);
  assert.equal(tradeCue(), sellCue, "a second receipt for the same swap cannot flash twice");
  await swap(22, "buy", VENUE_POOL_KEY, checkpoint, "0.6", "38100");
  await swap(21, "sell");
  await waitFor(() => headlines()[1] === "$38.1K", "a late swap cannot displace the pending swap", 1500);
  assert.deepEqual(headlines(), [WAITING, "$38.1K"]);
  await swap(21, "sell");
  assert.deepEqual(headlines(), [WAITING, "$38.1K"], "a late swap in the same checkpoint cannot undo both figures");
  assert.equal(tradeAge()?.getAttribute("datetime"), tradeIso);
  assert.equal(tradeCue()?.getAttribute("data-solid-activity"), "buy");
  await swap(23, "buy", VENUE_POOL_KEY, checkpoint, "0.7", null);
  await act(async () => listener.live(false));
  assert.deepEqual(headlines(), [WAITING, undefined], "a missing USD rate cannot label an older cap as current");
  assert.ok(graduated.venue);
  await render({ ...graduated, venue: { ...graduated.venue, provenance: { ...graduated.venue.provenance!, checkpoint } } });
  assert.deepEqual(headlines(), baselineVenue, "the complete venue snapshot takes over once it catches up");
  await act(async () => listener.live(false));
  assert.equal(tradeAge()?.getAttribute("datetime"), tradeIso, "the latest venue trade stays readable across the disconnect");
  assert.equal(tradeCue()?.textContent, "BluefinBuy 1\u00a0SUI", "the latest venue trade stays readable across the disconnect");
  await choose("usd");
  await act(async () => {
    client.setQueryData(priceQuery(ask).queryKey, null);
  });
  await waitFor(() => selector().querySelector<HTMLOptionElement>('option[value="usd"]')!.disabled, "USD is unavailable when its rate disappears");
  assert.equal(selector().value, "quote");
  assert.equal(chartCurrency(), "SUI");
  assert.equal(price(), WAITING);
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
  const coin = read.data.launch.coinType;
  client.setQueryData(coinOpensQuery(coin).queryKey, { clockMs: Date.now(), asOf: { checkpoint: 0, timestamp_ms: Date.now(), lag_ms: 0 }, price: {
    presale_id: null, coin_type: coin, tier: "5m", from_ms: 0, points: [], price_usd: null, price_as_of_ms: 1,
    price_24h_usd: null, change_24h_bps: null, day_open_usd: null, day_open_ms: null,
    opens: { "1h": null, "6h": null, "24h": "0.001", "7d": "0.001", "30d": null },
  } });
  client.setQueryData(["coin-all-time-high", coin], { price: "1", usd: null, firstUsd: 0.0005 / 10 ** 6 });
  t.after(() => publishChartPrice(CURVE_POOL_KEY, null));
  const unknown = { ...page, coin: { ...page.coin, data: { ...page.coin.data, stats: { ...page.coin.data.stats, holders: null } } } };
  const slots = { activity: null, chart: <><ChartCurrencyProbe /><CoinReturnStrip active="all" onRange={() => {}} /></>, discovery: null, execution: null, holders: null, market: null, overview: null, theses: null };
  await act(async () => root.render(
    <AppRouterContext value={{ bfcacheId: "test", back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch: async () => {} }}>
      <QueryProvider client={client}>
        <LiveScreen enabled>
          <BondingCoinScreen page={unknown} details={null} slots={slots} expected={{ network: "mainnet", deployment: "fixture" }} />
        </LiveScreen>
      </QueryProvider>
    </AppRouterContext>,
  ));
  // The desktop header carries Holders; the progress card keeps the rest.
  const progress = () => (container.querySelector('[aria-label="Launch progress"]')?.textContent ?? "") + (container.querySelector("[data-header-facts]")?.textContent ?? "");
  const rate = () => container.querySelector('[aria-label="Chart currency"]')?.textContent?.trim();
  assert.ok(progress(), "the progress card is drawn");
  assert.match(progress(), /Holders00\.0K/, "a skeleton holds the count's place while Home's read is out, never a dash or 0");
  assert.equal(rate(), "USD 2", "the 60 s read stands in before the stream's first price");
  // A quiet coin's replayed frame sits at or before the page's read: its 24h move still shows, since the read has none.
  const quiet = read.provenance.checkpoint!;
  const row = () => container.querySelector('[data-return-window="24h"]')?.textContent ?? "";
  await act(async () => {
    for (const listener of listeners) {
      listener.state("live");
      listener.stats?.({ type: "coin_stats", coin: read.data.launch.coinType, pool_key: CURVE_POOL_KEY, checkpoint: quiet, timestamp_ms: Date.now(), cursor: `${quiet}:0:0:0`, provenance: {}, market: { change_24h_bps: "1250" } });
    }
  });
  await waitFor(() => /\+12\.5%/.test(row()), "the replayed frame's 24h move", 5_000);
  const checkpoint = read.provenance.checkpoint! + 5;
  const quoteKey = coinKey(quote);
  assert.ok(quoteKey);
  const close = (price: string, offset: number) => act(async () => publishChartPrice(CURVE_POOL_KEY, {
    provenance: { ...read.provenance, timestampMs: Date.now(), checkpoint: checkpoint + offset },
    poolKey: CURVE_POOL_KEY, price, cursor: null,
  }));
  const move = (range: string) => container.querySelector(`[data-return-window="${range}"]`)?.getAttribute("aria-label") ?? "";
  await close("1", 0);
  assert.match(move("7d"), /\+100(\.0+)?%/);
  assert.match(move("all"), /\+300(\.0+)?%/);
  await close("0.5", 1);
  assert.match(move("all"), /\+100(\.0+)?%/);
  await act(async () => {
    for (const listener of listeners) {
      listener.stats?.({ type: "coin_stats", coin: read.data.launch.coinType, pool_key: CURVE_POOL_KEY, checkpoint, timestamp_ms: Date.now(), cursor: `${checkpoint}:0:0:0`, provenance: {}, holders: 1_204, price: "0.5", quote_usd: { price: "342", expo: -2, publish_time: 1, age_ms: 0 },
        windows: { "1h": { change_bps: "310" }, "6h": { change_bps: "-720" } },
        volume_24h: { usd: "42000", usd_complete: true },
      });
      listener.state("live");
      listener.prices?.({ checkpoint, prices: [{ coin_type: quoteKey, usd_price: "3.42", as_of_ms: Date.now() }] });
    }
  });
  await waitFor(() => /Holders1,204/.test(progress()), "the stream's holder count", 5_000);
  assert.match(move("24h"), /1h \+3\.10%/);
  assert.match(move("24h"), /6h [−-]7\.20%/);
  assert.match(progress(), /24h volume\$42K/);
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
test("a quiet bonding coin shows Home's newer 24h move and holder count until the stream sends newer ones", async (t) => {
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
  const homeRead = (more: Partial<ReturnType<typeof fixtureMarket>> = {}, checkpoint = homeAt) => act(async () => void client.setQueryData(coinsByIdsQuery([coinType], "24h", undefined, "row").queryKey, {
    coins: [{
      ...fixtureMarket(), presale_id: null, coin_type: coinType, price_as_of_ms: homePriceAt, change_24h_bps: 800, holders: 1,
      // The day opened at $0.002 a coin (a pool price of 1 at $2 a SUI). That open is Home's until just after its price.
      live_inputs: { total_supply: null, circulating_supply: null, open_1h_usd: null, open_24h_usd: "0.002", open_24h_until_ms: homePriceAt + 2, baselines_until_ms: Date.now() + 300_000 }, ...more,
    }], missing: [], clock_ms: Date.now(), window: "24h",
    as_of: { checkpoint, timestamp_ms: Date.now(), lag_ms: 0 }, pool_volumes: {},
  }));
  await homeRead();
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
  // Its header left the move out whenever the page had a chart, while a listed coin's showed it (2026-12-23).
  const slots = { activity: null, chart: <CoinReturnStrip active="all" onRange={() => {}} />, discovery: null, execution: null, holders: null, market: null, overview: null, theses: null };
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
  const frame = (checkpoint: number, market: Record<string, unknown>, more?: Record<string, unknown>) => act(async () => {
    for (const listener of listeners) {
      listener.state("live");
      listener.stats?.({ type: "coin_stats", coin: coinType, pool_key: CURVE_POOL_KEY, checkpoint, timestamp_ms: Date.now(), cursor: `${checkpoint}:0:0:0`, provenance: {}, quote_usd: { price: "2", expo: 0, publish_time: 1, age_ms: 0 }, market, ...more });
    }
  });
  await waitFor(() => /\+8\.00%/.test(row()), "Home's 24h move", 5_000);
  // The figure and the warning about it are one count, whichever read is the newer.
  const text = () => container.textContent ?? "";
  assert.match(text(), /Holders1(?!\d)/);
  assert.match(text(), /Only 1/);
  // The slot of a move still to come holds a hidden sample.
  const move = () => /\S\d+(\.\d\d)?%/.exec(container.querySelector('[class*="priceChange"]:not([data-held])')?.textContent ?? "")?.[0];
  const tile = () => container.querySelector('[data-return-window="24h"]')!.textContent;
  // A price from before Home's is what the page shows, so the move is that price's: $0.00198 is under the open, whatever Home says of its own.
  const publish = (timestampMs: number, checkpoint: number, price = "1.1") => act(async () => publishChartPrice(CURVE_POOL_KEY, {
    provenance: { ...read.provenance, checkpoint, timestampMs }, poolKey: CURVE_POOL_KEY, cursor: null, price,
  }));
  await publish(homePriceAt - 1, homeAt, "0.99");
  await waitFor(() => /1\.00%/.test(move() ?? ""), "the move at an older price", 5_000);
  assert.equal(move(), "\u22121.00%");
  await publish(homePriceAt + 1, homeAt + 1);
  await waitFor(() => move() === "+10.00%", "Home's move at the live price", 5_000);
  // The stream has no trade a day back for a quiet coin: its frame carries no move, and Home's stands.
  await frame(homeAt + 1, { change_24h_bps: null });
  assert.equal(move(), "+10.00%");
  assert.match(text(), /Only 1/, "a frame that counted no holders hides no count");
  // A trade after that open's minute moves the price before Home is read again. The move follows it.
  await publish(homePriceAt + 2, homeAt + 1, "1.2");
  await waitFor(() => move() === "+20.00%", "the move at a price newer than Home's open", 5_000);
  // Without a newer read that open is too old in the end. Home's own move is of an older price, so none shows until it is read.
  await publish(homePriceAt + 2 + 120_000, homeAt + 1, "1.3");
  await waitFor(() => move() === undefined, "no move once Home's open is too old", 5_000);
  // So it is a day after a young coin's first price, from when another price opens its day.
  await publish(homePriceAt + 2, homeAt + 1, "1.4");
  await waitFor(() => move() === "+40.00%", "the move at a price the open still serves", 5_000);
  await homeRead({ price_usd: "0.0026", change_24h_bps: 900, change_24h_from_ms: homePriceAt + 1 - 24 * 3_600_000 });
  await waitFor(() => move() === undefined, "no move at a price from after a young coin's first day", 5_000);
  // A quiet coin's move stays with its price as time passes. That its first day ends meanwhile changes nothing for a price from within it.
  const quietAt = Date.now() - 300_000;
  const quiet = { price_usd: "0.0026", change_24h_bps: 700, price_as_of_ms: quietAt, change_24h_from_ms: quietAt + 10_000 - 24 * 3_600_000,
    live_inputs: { total_supply: null, circulating_supply: null, open_1h_usd: null, open_24h_usd: "0.002", open_24h_until_ms: quietAt + 2, baselines_until_ms: quietAt + 2 } };
  await homeRead(quiet);
  await publish(quietAt + 1, homeAt + 1, "0.5");
  await waitFor(() => move() === "−50.00%", "a quiet coin's move", 5_000);
  // That read serves two minutes. After that the day's open may be on the other side of the price: the slot waits, unseen.
  const query = client.getQueryCache().find({ queryKey: coinsByIdsQuery([coinType], "24h", undefined, "row").queryKey })!;
  await act(async () => query.setState({ dataUpdatedAt: Date.now() - 130_000 }));
  await waitFor(() => move() === undefined && container.querySelector('[class*="priceChange"]') !== null, "no move from a read of over two minutes ago", 5_000);
  // Once Home cannot be read, nothing says what the day opened at.
  await act(async () => query.setState({ status: "error", error: new Error("Home is down"), errorUpdatedAt: Date.now() }));
  await waitFor(() => container.querySelector('[class*="priceChange"]') === null, "no move once Home fails and its open is too old", 5_000);
  await homeRead(quiet);
  await frame(homeAt + 2, { change_24h_bps: "1250" }, { holders: 40, price: "0.5" });
  await waitFor(() => /Holders40/.test(text()), "the newer streamed count", 5_000);
  assert.doesNotMatch(text(), /Only 1/);
  // Reviewed at 68ae7b459: the header and its tile kept Home's older opening price (−50.00%) until Home's time was over.
  assert.deepEqual([move(), tile()], ["+12.50%", "1D+12.5%"], "the newer opening price leads from its first moment");
  // Reviewed at c0a4848b6: as sent, a frame's move is of the price before the next trade. From 0.5 at +12.5%, 0.4 is 10% down.
  await publish(Date.now(), homeAt + 4, "0.4");
  await waitFor(() => move() === "−10.00%", "the stream's move at the next trade's price", 5_000);
  await frame(homeAt + 4, { change_24h_bps: "1250" }, { price: "0.4" });
  await waitFor(() => move() === "+12.50%", "the stream's own, once it counts that trade", 5_000);
  assert.equal(tile(), "1D+12.5%", "the tile says the header's");
  await act(async () => publishChartPrice(CURVE_POOL_KEY, {
    provenance: { ...read.provenance, checkpoint: homeAt + 5, timestampMs: Date.now() }, poolKey: CURVE_POOL_KEY, cursor: null, price: "1.6", behindFence: true,
  }));
  assert.deepEqual([move(), tile()], ["+350%", "1D+350%"], "a price on screen that waits for proof too");
  // Two minutes after its frame the stream's move is too old, and so is the last thing Home said.
  await act(async () => {
    query.setState({ dataUpdatedAt: Date.now() - 130_000 });
    // The tiles' own read is older than that frame, and of a price at half its day's open.
    client.setQueryData(coinOpensQuery(coinType).queryKey, { clockMs: Date.now(), asOf: { checkpoint: homeAt, timestamp_ms: Date.now(), lag_ms: 0 }, price: {
      presale_id: null, coin_type: coinType, tier: "5m", from_ms: 0, points: [], price_usd: "0.001", price_as_of_ms: 1,
      price_24h_usd: null, change_24h_bps: null, day_open_usd: null, day_open_ms: null,
      opens: { "1h": "0.002", "6h": "0.002", "24h": "0.002", "7d": "0.002", "30d": "0.002" },
    } });
  });
  await act(async () => publishChartPrice(CURVE_POOL_KEY, {
    provenance: { ...read.provenance, checkpoint: homeAt + 7, timestampMs: Date.now() - 130_000 }, poolKey: CURVE_POOL_KEY, cursor: null, price: "0.4", behindFence: true,
  }));
  await frame(homeAt + 7, { change_24h_bps: "1250" }, { price: "0.4", timestamp_ms: Date.now() - 130_000 });
  await waitFor(() => move() === undefined, "no move from stats of over two minutes ago", 5_000);
  assert.equal(tile(), "1D+12.5%", "the tile keeps the newer frame's day while its own older read (−50%) serves");
  await act(async () => client.getQueryCache().find({ queryKey: coinOpensQuery(coinType).queryKey })!.setState({ dataUpdatedAt: Date.now() - 250_000 }));
  await frame(homeAt + 8, { change_24h_bps: "1250" }, { price: "0.4", timestamp_ms: Date.now() - 250_000 });
  await waitFor(() => tile() === "1D—", "no day once both are over four minutes old", 5_000);
  // Home answers, and still has no price for the coin: what it kept from before is no newer for that.
  const day = { ...quiet, change_24h_from_ms: Date.now() - 3_600_000, live_inputs: { ...quiet.live_inputs, open_24h_until_ms: Date.now() + 60_000 } };
  // An answer without the exact opening: the newer server's own move shows.
  const openless = { ...day.live_inputs, open_24h_usd: null };
  await homeRead(day, homeAt + 8);
  await waitFor(() => move() !== undefined, "Home's move again", 5_000);
  const kept = { ...day, retainedMarketAsOf: Date.now() - 130_000 };
  await homeRead(kept, homeAt + 8);
  await waitFor(() => container.querySelector('[class*="priceChange"]') === null, "no move from values kept for over two minutes", 5_000);
  // A page that came without this coin's price keeps the one before. Only what that one is newer than stays behind it.
  const without = (checkpoint: number, more: object = {}) => act(async () => void client.setQueryData(coinsByIdsQuery([coinType], "24h", undefined, "row").queryKey, (page) => page && {
    ...page, as_of: { checkpoint: homeAt + 20, timestamp_ms: Date.now(), lag_ms: 0 },
    coins: [{ ...page.coins[0]!, ...day, live_inputs: openless, retainedMarketAsOf: Date.now() - 60_000, retainedMarketCheckpoint: checkpoint, ...more }],
  }));
  await frame(homeAt + 9, { change_24h_bps: "2150" }, { price: "0.4" });
  await publish(Date.now(), homeAt + 9, "0.4");
  await without(homeAt + 8);
  await waitFor(() => move() === "+21.50%", "the stream's move, newer than the kept price", 5_000);
  await without(homeAt + 8, { live_inputs: { ...openless, price_checkpoint: homeAt + 9 } });
  assert.equal(move(), "+21.50%", "nor behind a market checkpoint that is not past the frame's");
  await without(homeAt + 8, { price_usd: "0.0008", live_inputs: { ...openless, price_checkpoint: homeAt + 10 } });
  assert.equal(move(), "+21.50%", "nor one that is: the day has the checkpoint of its own answer, never the price's");
  await without(homeAt + 10, { price_usd: "0.0008", live_inputs: { ...openless, price_checkpoint: homeAt + 10 } });
  await waitFor(() => move() === "+7.00%", "Home's own once its answer is the newer", 5_000);
  await without(homeAt + 10, { price_usd: "0.001", live_inputs: { ...openless, price_checkpoint: homeAt + 10 } });
  await waitFor(() => move() === "−14.40%", "taken from Home's price to the one on screen", 5_000);
  // The market's checkpoint can be past the page's.
  await homeRead({ price_usd: "0.00202", price_as_of_ms: homePriceAt, change_24h_bps: 100, live_inputs: { ...openless, price_checkpoint: homeAt + 11 } }, homeAt + 10);
  await frame(homeAt + 11, { change_24h_bps: "200" }, { price: "0.99" });
  await publish(Date.now(), homeAt + 11, "0.99");
  await waitFor(() => move() === "+2.00%", "the stream's move, of the same checkpoint as Home's price", 5_000);
  assert.equal(tile(), "1D+2.00%");
  // Reviewed at c0a4848b6: the next trade's price stood beside the move from before it.
  await publish(Date.now(), homeAt + 12, "0.5");
  await waitFor(() => move() === "−48.48%", "the stream's move at the next trade", 5_000);
  // Reviewed at 51ab8b09c: the price on screen fell with SUI alone, and the move beside it stood still.
  const second = Math.floor(Date.now() / 1_000);
  const rate = (usd_price: string, as_of_ms: number) => act(async () => {
    for (const listener of listeners) listener.prices?.({ checkpoint: homeAt + 12, prices: [{ coin_type: quotePriceType(read.data.launch.quoteType)!, usd_price, as_of_ms }] });
  });
  await homeRead(day, homeAt + 10);
  await rate("2.002", (second + 1) * 1_000);
  await publish(Date.now(), homeAt + 13, "0.5");
  await waitFor(() => move() === "−48.43%", "the stream's newer opening, over Home's exact one (−49.95%)", 5_000);
  await rate("1.001", (second + 2) * 1_000);
  await waitFor(() => move() === "−74.22%", "the move of the price in dollars", 5_000);
  // Reviewed at 61fb0238f: a price from before a young coin's day was measured from that day's later opening. The stream's day opened before it.
  await act(async () => publishChartPrice(CURVE_POOL_KEY, null));
  await act(async () => publishChartPrice(CURVE_POOL_KEY, {
    provenance: { ...read.provenance, checkpoint: homeAt + 10, timestampMs: day.change_24h_from_ms - 1 }, poolKey: CURVE_POOL_KEY, cursor: null, price: "0.4", behindFence: true,
  }));
  await waitFor(() => move() === "−79.37%", "the stream's at that price", 5_000);
  // Reviewed at 22b0ad39f: the curve's money came back from Home's older read once the coin graduated.
  const liquidity = () => container.querySelector('[data-header-facts] [data-market-fact="Liquidity"] dd')!.textContent;
  await homeRead({ pool_liquidity: undefined, curve_liquidity: { usd: "3727.91" } });
  await waitFor(() => liquidity().startsWith("$3.7K"), "Home's money in the curve", 5_000);
  await frame(homeAt + 32, {}, { price: "0.4995", lifecycle: "live", quote_decimals: "9", liquidity_quote: "2000000000000" });
  await waitFor(() => liquidity().startsWith("$4K"), "the stream's", 5_000);
  await frame(homeAt + 33, {}, { price: "0.4995", lifecycle: "migrated", quote_decimals: "9", liquidity_quote: "2000000000000" });
  await waitFor(() => !liquidity().includes("$"), "none once the coin has graduated", 5_000);
});

test("the market cap leads in USD whichever currency the price line shows", async (t) => {
  const fixture = coinScreenFixture("live");
  assert.ok(fixture.curve.state === "available");
  const { launch } = fixture.curve.data;
  // The indexer's count of the coins that can be owned. The page never works it out from the burns, which would leave 999,998,000.
  const economics = { ...launch.economics, supply: 750_000_000_000_000n };
  const curve = { ...fixture.curve, data: { ...fixture.curve.data, launch: { ...launch, economics } } };
  const page = { ...fixture, launchId: "market-cap-launch", curve };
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
  // The chart's high: $0.004 a coin.
  client.setQueryData(["coin-all-time-high", launch.coinType], { price: "2", usd: 4e-9, firstUsd: null });
  const slots = { activity: null, chart: <PriceCurrencySelect />, discovery: null, execution: null, holders: null, market: null, overview: null, theses: null };
  await act(async () => root.render(<QueryProvider client={client}><BondingCoinScreen page={page} details={null} slots={slots} /></QueryProvider>));
  // 1 quote atom per meme atom is 0.001 SUI a coin (6 and 9 decimals).
  await act(async () => publishChartPrice(CURVE_POOL_KEY, { provenance: curve.provenance, poolKey: CURVE_POOL_KEY, cursor: null, price: "1" }));
  const row = () => container.querySelector('[class*="marketPrice"]')!;
  const label = () => row().querySelector("span")?.textContent;
  const lead = () => row().querySelector("strong")?.textContent;
  const small = () => row().querySelector("[data-cap-price] strong")?.textContent;
  // $0.002 a coin, and the live supply. FDV counts all 1B.
  assert.equal(label(), "Market cap");
  assert.equal(lead(), "$1.5M");
  assert.equal(small(), "$0.002");
  assert.equal(container.querySelector('[data-market-fact="ATH"] dd')?.textContent, "$3M", "the high counts the same supply");
  const fdv = () => [...container.querySelectorAll("dt")].find(label => label.textContent === "FDV")?.nextElementSibling?.textContent;
  assert.equal(fdv(), "$2M", "the chart close also prices total supply");
  await priceCurrency(container).choose("quote");
  assert.equal(lead(), "$1.5M");
  assert.match(small()!, /^0\.001\s*SUI$/);
  await act(async () => publishChartPrice(CURVE_POOL_KEY, { provenance: curve.provenance, poolKey: CURVE_POOL_KEY, cursor: null, price: "1.5" }));
  assert.equal(lead(), "$2.25M");
  assert.equal(fdv(), "$3M", "FDV stays in dollars and follows the chart while the unit price is in SUI");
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
  assert.equal(lead(), "$2M", "an untraded curve leads with its opening market cap");
  // The activity stream saw a trade the chart has not priced yet: the opening no longer holds.
  await act(async () => subscribers.forEach((subscriber) => subscriber.trade({
    checkpoint: checkpoint + 1, poolKey: CURVE_POOL_KEY, summary: curvePoolSummary("live"),
    trade: { cursor: `${checkpoint + 1}:0:0:0`, timestampMs: Date.now(), side: "buy", kind: "buy", price: "2", quoteAmount: 1_000_000_000n } as MarketTrade["trade"],
  })));
  assert.equal(lead(), "—");
});

/** The tiles' own read of a day: $1 now and $2 before. */
const dayRead = (coinType: string): SocialPriceHistory => ({
  presale_id: null, coin_type: coinType, tier: "5m", from_ms: 0, points: [], price_usd: "1", price_as_of_ms: 1,
  price_24h_usd: "2", change_24h_bps: -5_000, day_open_usd: null, day_open_ms: null, opens: { "1h": "2", "6h": "2", "24h": "2", "7d": "2", "30d": "2" },
});

test("a bonding page keeps one day tile across pending, missing and streaming prices", async (t) => {
  const page = { ...coinScreenFixture("live"), launchId: "move-slot-launch" };
  assert.ok(page.curve.state === "available");
  const read = page.curve;
  const coinType = read.data.launch.coinType;
  const quote = quotePriceType(read.data.launch.quoteType);
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  // The rate read never answers unless the test sets it.
  t.mock.method(globalThis, "fetch", () => new Promise<Response>(() => {}));
  const homeRead = (coins: readonly ReturnType<typeof fixtureMarket>[]) => client.setQueryData(coinsByIdsQuery([coinType], "24h", undefined, "row").queryKey, {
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
  const slots = { activity: null, chart: <CoinReturnStrip active="all" onRange={() => {}} />, discovery: null, execution: null, holders: null, market: null, overview: null, theses: null };
  await act(async () => root.render(
    <AppRouterContext value={{ bfcacheId: "test", back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch: async () => {} }}>
      <QueryProvider client={client}>
        <LiveScreen enabled>
          <BondingCoinScreen page={page} details={null} slots={slots} expected={{ network: "mainnet", deployment: "fixture" }} />
        </LiveScreen>
      </QueryProvider>
    </AppRouterContext>,
  ));
  const footMove = () => container.querySelector("[data-return-window='24h']");
  assert.equal(container.querySelector("[data-chart-foot] [class*='priceChange']"), null);
  const lead = () => container.querySelector('[class*="marketPrice"] strong')?.textContent;
  const frame = (checkpoint: number, market: Record<string, unknown>, more: object = {}) => act(async () => {
    for (const listener of listeners) {
      listener.state("live");
      listener.stats?.({ type: "coin_stats", coin: coinType, pool_key: CURVE_POOL_KEY, checkpoint, timestamp_ms: Date.now(), cursor: `${checkpoint}:0:0:0`, provenance: {}, market, ...more });
    }
  });
  // The rate is still read: the cap is a skeleton, and Home's known move shows beside it.
  assert.equal(lead(), WAITING);
  await waitFor(() => /^1D\+8\.00%$/.test(footMove()?.textContent ?? ""), "Home's move while the rate is read", 5_000);
  assert.equal(footMove()?.getAttribute("data-held"), null);
  // The rate lands; a coin Home does not list has no move until the stream's first frame: its return waits.
  await act(async () => {
    client.setQueryData<SocialPriceHistory | null>(priceQuery({ kind: "coin", id: quote, window: "1h" }).queryKey, () => ({
      presale_id: null, coin_type: quote, tier: "5m", from_ms: 0, points: [],
      price_usd: "2", price_as_of_ms: Date.now(), price_24h_usd: null,
      change_24h_bps: null, day_open_usd: null, day_open_ms: null,
    }));
    homeRead([]);
  });
  await waitFor(() => footMove()?.textContent === "1D", "the held slot before the first frame", 5_000);
  // A frame and a read that know there is no day's move: a dash.
  const at = read.provenance.checkpoint! + 2;
  await frame(at, { change_24h_bps: null });
  assert.equal(footMove()?.textContent, "1D", "the opening prices are still read");
  await act(async () => { client.setQueryData(coinOpensQuery(coinType).queryKey, { clockMs: Date.now(), asOf: { checkpoint: 0, timestamp_ms: Date.now(), lag_ms: 0 }, price: null }); });
  await waitFor(() => footMove()?.textContent === "1D—", "keep the shortcut for a known-absent move", 5_000);
  await frame(at + 1, { change_24h_bps: "500" });
  await waitFor(() => /^1D\+5\.00%$/.test(footMove()?.textContent ?? ""), "the streamed move", 5_000);
  // Once the header's time is over, a frame whose price is only read again does not lead a read from after it.
  const old = Date.now() - 150_000;
  await frame(at + 2, { change_24h_bps: "500" }, { timestamp_ms: old, price: "500" });
  await act(async () => { client.setQueryData<OpensRead>(coinOpensQuery(coinType).queryKey, { clockMs: Date.now(), asOf: { checkpoint: at + 1, timestamp_ms: Date.now(), lag_ms: 0 }, price: dayRead(coinType) }); });
  assert.equal(footMove()?.textContent, "1D+5.00%", "an older read");
  await act(async () => { client.setQueryData<OpensRead>(coinOpensQuery(coinType).queryKey, { clockMs: Date.now(), asOf: { checkpoint: at + 3, timestamp_ms: Date.now(), lag_ms: 0 }, price: dayRead(coinType) }); });
  await waitFor(() => footMove()?.textContent === "1D−50%", "a newer read", 5_000);
  await act(async () => publishChartPrice(CURVE_POOL_KEY, { ...read, poolKey: CURVE_POOL_KEY, cursor: null, price: "500", behindFence: true, provenance: { ...read.provenance, checkpoint: at + 4, timestampMs: old } }));
  assert.equal(footMove()?.textContent, "1D−50%", "the frame's price, read again");
});

// This fails if the day's tile goes back to its own older read once the header's two minutes are over, or shows a move since launch as a day's.
for (const [kind, poolKey] of [["live", CURVE_POOL_KEY], ["migrated", VENUE_POOL_KEY]] as const) test(`Home's day stays on a ${kind} coin's tile for as long as the tiles' own older read serves`, async (t) => {
  const page = { ...coinScreenFixture(kind), launchId: `home-day-${kind}` };
  const coinType = page.coin.state === "available" ? page.coin.data.coinType : "";
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  t.mock.method(globalThis, "fetch", () => new Promise<Response>(() => {}));
  const homeKey = coinsByIdsQuery([coinType], "24h", undefined, "row").queryKey;
  const homeRead = (checkpoint: number, more: object = {}) => client.setQueryData(homeKey, {
    coins: [{ ...fixtureMarket(), presale_id: null, coin_type: coinType, change_24h_bps: 5_000, live_inputs: undefined, ...more }],
    missing: [], clock_ms: Date.now(), window: "24h", as_of: { checkpoint, timestamp_ms: Date.now(), lag_ms: 0 }, pool_volumes: {},
  });
  // The tiles' own read: $1 now and $2 a day ago.
  const opensKey = coinOpensQuery(coinType).queryKey;
  client.setQueryData(opensKey, { clockMs: Date.now(), asOf: { checkpoint: 100, timestamp_ms: Date.now(), lag_ms: 0 }, price: dayRead(coinType) });
  homeRead(101);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    publishChartPrice(poolKey, null);
    client.clear();
  });
  const slots = { activity: null, chart: <CoinReturnStrip active="all" onRange={() => {}} />, discovery: null, execution: null, holders: null, market: null, overview: null, theses: null };
  await act(async () => root.render(
    <AppRouterContext value={{ bfcacheId: "test", back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch: async () => {} }}>
      <QueryProvider client={client}><BondingCoinScreen page={page} details={null} slots={slots} expected={{ network: "mainnet", deployment: "fixture" }} /></QueryProvider>
    </AppRouterContext>,
  ));
  const tile = () => container.querySelector('[data-return-window="24h"]')?.textContent;
  const header = () => /\d%/.test(container.querySelector('[class*="priceChange"]:not([data-held])')?.textContent ?? "");
  const aged = (seconds: number) => act(async () => {
    for (const queryKey of [homeKey, opensKey]) client.getQueryCache().find({ queryKey })!.setState({ dataUpdatedAt: Date.now() - seconds * 1_000 });
  });
  await waitFor(() => tile() === "1D+50%", "Home's day", 5_000);
  for (const seconds of [150, 230]) {
    await aged(seconds);
    await waitFor(() => !header(), "no header move after two minutes", 5_000);
    assert.equal(tile(), "1D+50%", `${seconds} s after both reads`);
  }
  await aged(250);
  await waitFor(() => !/\d%/.test(tile() ?? ""), "no day after four minutes", 5_000);
  // A read of the tiles' own that is newer than Home's leads, once the header has none.
  await act(async () => void client.setQueryData<OpensRead>(opensKey, (read) => read && { ...read, asOf: { ...read.asOf, checkpoint: 102 } }));
  await aged(150);
  await waitFor(() => tile() === "1D−50%", "the newer read's day", 5_000);
  // Nor does a price that cannot be told in dollars, as its quote's rate is missing, make Home's move newer than that read.
  await act(async () => publishChartPrice(poolKey, {
    provenance: { source: "blast-infra", network: "mainnet", deployment: null, checkpoint: 120, timestampMs: Date.now(), observedAt: Date.now(), lagMs: 0 }, poolKey, cursor: null, price: "2",
  }));
  assert.equal(tile(), "1D−50%");
  // Nor does that read give way because it came without its opening prices: it has the price a day before it.
  await act(async () => void client.setQueryData<OpensRead>(opensKey, (read) => read && { ...read, price: read.price && { ...read.price, opens: undefined } }));
  await aged(150);
  assert.equal(tile(), "1D−50%");
  await act(async () => publishChartPrice(poolKey, null));
  // Home's price can be read after its page. The day it says is of the page all the same.
  await act(async () => void homeRead(101, { live_inputs: { total_supply: null, circulating_supply: null, open_1h_usd: null, open_24h_usd: null, price_checkpoint: 103 } }));
  await aged(150);
  await waitFor(() => !header(), "no header move after two minutes, with Home's newer price", 5_000);
  assert.equal(tile(), "1D−50%");
  // Home's move of a coin with a price for five hours is no day's, in time or after.
  await act(async () => void homeRead(103, { change_24h_from_ms: Date.now() - 5 * 3_600_000 }));
  await waitFor(() => tile() === "1D−50%" && header(), "a header's move since launch", 5_000);
  await aged(150);
  await waitFor(() => !header(), "no header move after two minutes", 5_000);
  assert.equal(tile(), "1D−50%");
});

test("a missed curve trade repairs reserves once without replaying a cue or refreshing the route", async t => {
  const page = coinScreenFixture("live");
  assert.ok(page.curve.state === "available");
  const { launch } = page.curve.data;
  const checkpoint = page.curve.provenance.checkpoint!;
  const proof = wireProvenance(Date.now());
  const expected = { network: "mainnet" as const, deployment: String(proof.deployment_fingerprint) };
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const listeners: MarketStreamListener[] = [];
  let observer!: CoinTradeListener;
  t.mock.method(MarketStreamHub.prototype, "observe", (_coin: string, value: CoinTradeListener) => {
    observer = value;
    value.live(true);
    return () => {};
  });
  t.mock.method(MarketStreamHub.prototype, "subscribe", ({ listener }: { listener: MarketStreamListener }) => {
    listeners.push(listener);
    listener.pool?.(CURVE_POOL_KEY, "live");
    return { state: () => "live", ready: () => true, stop: () => {} };
  });
  const original = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  Object.defineProperty(globalThis, "WebSocket", { value: class {}, configurable: true, writable: true });
  const requests: string[] = [];
  let response = Promise.withResolvers<Response>();
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    if (!String(input).includes("/pools/blast_curve/")) return new Promise<Response>(() => {});
    requests.push(String(input));
    return response.promise;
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
  const refresh = t.mock.fn();
  const slots = { activity: null, chart: <ChartLastTrade placement="candle" showAge />, discovery: null, execution: null, holders: null, market: null, overview: null, theses: null };
  await act(async () => root.render(
    <AppRouterContext value={{ bfcacheId: "test", back() {}, forward() {}, refresh, push() {}, replace() {}, prefetch: async () => {} }}>
      <QueryProvider client={client}><LiveScreen enabled>
        <BondingCoinScreen page={page} details={null} slots={slots} expected={expected} />
      </LiveScreen></QueryProvider>
    </AppRouterContext>,
  ));
  const progress = () => container.querySelector('[aria-label="Launch progress"]')?.textContent ?? "";
  const event = checkpoint + 2;
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const fence = (at: number) => listeners.forEach(listener => listener.fence?.(CURVE_POOL_KEY, event + 100, { lastEvent: at }));
  await act(async () => fence(checkpoint));
  const baseline = progress();
  await act(async () => {
    fence(event);
    fence(event);
    observer.trade({ poolKey: CURVE_POOL_KEY, checkpoint: event, summary: null, historical: true,
      trade: { cursor: `${event}:0:0:0`, kind: "buy", side: "buy" } as MarketTrade["trade"] });
  });
  const hidden = Object.getOwnPropertyDescriptor(document, "hidden");
  const show = (value: boolean) => {
    Object.defineProperty(document, "hidden", { configurable: true, value: !value });
    document.dispatchEvent(new window.Event("visibilitychange"));
  };
  t.after(() => {
    if (hidden) Object.defineProperty(document, "hidden", hidden);
    else Reflect.deleteProperty(document, "hidden");
  });
  await act(async () => show(false));
  await act(async () => { t.mock.timers.tick(1_000); });
  assert.equal(requests.length, 0, "no pool read while hidden");
  await act(async () => show(true));
  await act(async () => { t.mock.timers.tick(1_000); });
  assert.deepEqual(requests, [`/api/launchpad/market/pools/blast_curve/${launch.launchId}?at=${event}`]);
  assert.equal(progress(), baseline, "a hint cannot invent figures");
  const summary = curvePoolSummary("live");
  const pool = { ...summary, inputs: { ...summary.inputs as object, quote_reserve: "1500000000000" } };
  await act(async () => response.resolve(Response.json({ pool, provenance: { ...wireProvenance(Date.now()), network: expected.network, checkpoint: event } })));
  assert.match(progress(), /50%/);
  assert.match(progress(), /1,500SUI left/);
  assert.equal(container.querySelector("[data-solid-activity]"), null);
  assert.equal(refresh.mock.callCount(), 0);
  await act(async () => {
    for (const listener of listeners) listener.stats?.({ type: "coin_stats", coin: launch.coinType, pool_key: CURVE_POOL_KEY,
      checkpoint: event + 1, timestamp_ms: Date.now(), cursor: `${event + 1}:0:0:0`, provenance: {}, progress_bps: 5000 });
  });
  await act(async () => { t.mock.timers.tick(10_000); });
  assert.equal(requests.length, 1, "matching stats after the repair do not trigger another pool read");
  // Reviewed at 61fb0238f: a repair can be the first to say that the coin graduated, and the curve's dollars stayed until a refresh.
  await act(async () => void client.setQueryData(coinsByIdsQuery([launch.coinType], "24h", undefined, "row").queryKey, {
    coins: [{ ...fixtureMarket(), presale_id: null, coin_type: launch.coinType, pool_liquidity: undefined, curve_liquidity: { usd: "3727.91" } }], missing: [], clock_ms: Date.now(), window: "24h",
    as_of: { checkpoint, timestamp_ms: Date.now(), lag_ms: 0 }, pool_volumes: {},
  }));
  await act(async () => { t.mock.timers.tick(100); });
  const liquidity = () => container.querySelector('[data-header-facts] [data-market-fact="Liquidity"] dd')!.textContent;
  assert.match(liquidity(), /^\$3\.7K/);
  response = Promise.withResolvers();
  await act(async () => fence(event + 5));
  await act(async () => { t.mock.timers.tick(10_000); });
  assert.equal(requests.length, 2);
  await act(async () => response.resolve(Response.json({ pool: curvePoolSummary("migrated"), provenance: { ...wireProvenance(Date.now()), network: expected.network, checkpoint: event + 5 } })));
  assert.doesNotMatch(liquidity(), /\$/, "none once the coin has graduated");
  await act(async () => {
    for (const listener of listeners) listener.stats?.({ type: "coin_stats", coin: launch.coinType, pool_key: CURVE_POOL_KEY,
      checkpoint: event + 1, timestamp_ms: Date.now(), cursor: `${event + 1}:0:0:0`, provenance: {}, lifecycle: "migrated" });
  });
  assert.equal(refresh.mock.callCount(), 1, "the first live lifecycle already differs from the page");
});

test("covers that failed before hydration leave no broken image or link", async () => {
  const { CoinCover } = await import("./CoinPageParts.tsx");
  const { hydrateRoot } = await import("react-dom/client");
  const { renderToString } = await import("react-dom/server");
  const cover = { url: "https://example.com/broken.webp", width: 1200, height: 630 };
  const container = document.createElement("div");
  container.innerHTML = renderToString(<CoinCover cover={cover} />);
  const image = container.querySelector("img")!;
  Object.defineProperties(image, { complete: { value: true }, naturalWidth: { value: 0 } });
  const root = await act(async () => hydrateRoot(container, <CoinCover cover={cover} />));
  try {
    assert.equal(container.querySelector("a"), null);
    await act(async () => root.render(<CoinCover cover={{ ...cover, url: "https://example.com/new.webp" }} />));
    assert.equal(container.querySelector("img")?.src, "https://example.com/new.webp");
    await act(async () => { container.querySelector("img")!.dispatchEvent(new window.Event("error")); });
    assert.equal(container.querySelector("a"), null);
  } finally {
    await act(async () => root.unmount());
  }
});
