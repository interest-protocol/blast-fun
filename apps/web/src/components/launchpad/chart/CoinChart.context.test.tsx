import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { installNoopCanvas, installTestDom, waitFor } from "#web/test/fixtures/social/test-dom.ts";
import { sameOriginFetch, testMarketRoutes } from "#web/test/fixtures/modules/launchpad-market/testing.ts";
import type { ChartSnapshot, ChartSource } from "./chart-client.ts";

const dom = installTestDom();
installNoopCanvas(dom);
const { init } = await import("klinecharts");
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { ChartPeopleTrades } = await import("#web/components/charts/kline/chart-people-trades.ts");
const { WalletTradesProvider, usePublishWalletSellReturns } = await import("../activity/wallet-trades.tsx");
const { readChartSnapshot } = await import("./chart-client.ts");
const { CoinChart } = await import("./CoinChart.tsx");
const { browserMarketDependencies } = await import("../blast-infra-browser.ts");

const sample = JSON.parse(readFileSync(new URL("../../../../../../packages/core/test/fixtures/modules/launchpad-contract/fixtures/v1-pool-candles-curve.json", import.meta.url), "utf8"));
const source: ChartSource = {
  curvePoolKey: sample.migration.curve_pool_key, venuePoolKey: null, migration: null, expected: null,
  memeDecimals: 9, quoteDecimals: 9, quoteSymbol: "SUI", symbol: "TEST",
};
const hour = 3_600_000;
const now = Math.floor(sample.provenance.timestamp_ms / hour) * hour;
const cases = [
  { title: "expired cached history is inspectable but never claims a latest price during refresh", scenario: "expiredSeed" },
  { title: "a stale seed can widen after a fresh recovery", scenario: "staleSeed" },
  { title: "a quiet inherited range reveals older activity without rewriting the URL", scenario: "fit" },
  { title: "a manual interval wins over an in-flight range widening", scenario: "manual" },
  { title: "many trades in two recent buckets reveal earlier candles", scenario: "tail" },
  { title: "a checked server overview fits the viewport without repeating its detail request", scenario: "checked" },
  { title: "rotation does not start another interval read", scenario: "resize" },
  { title: "panning while a wider range loads preserves the inspected chart", scenario: "pan" },
  { title: "two-finger inspection protects the current chart", scenario: "pinch" },
  { title: "vertical page scrolling permits the wider history", scenario: "scroll" },
  { title: "an empty migrated venue preserves sparse curve activity", scenario: "emptyVenue" },
  { title: "a stationary crosshair protects the inspected candle", scenario: "hold" },
  { title: "a crowded candle keeps individual sell returns on the overflow card", scenario: "crowded" },
  { title: "opening a trader marker preserves its card and focus", scenario: "marker" },
] as const;

function markerTrades(scenario: typeof cases[number]["scenario"]) {
  if (scenario !== "marker" && scenario !== "crowded") return null;
  return Array.from({ length: scenario === "crowded" ? 22 : 1 }, (_, index) => ({
    address: "0x" + (1234 + index), id: `15:0:${index + 1}:0`, timestampMs: now - hour / 2 + index, side: "sell" as const, usd: 120, labels: [],
  }));
}

function MarkerReturns() {
  usePublishWalletSellReturns({ "15:0:1:0": { costAtoms: "100", proceedsAtoms: "300" } });
  return null;
}

async function openTraderCard(container: HTMLElement, crowded: boolean) {
  const trigger = container.querySelector<HTMLButtonElement>('[data-compact-chart] button[aria-label="Overlays, all venues"]');
  assert.ok(trigger);
  await act(async () => trigger.click());
  const toggle = await waitFor(() => document.querySelector<HTMLElement>('[role="switch"][aria-label="All traders"]'), "trader bubbles");
  if (toggle?.getAttribute("aria-checked") === "false") await act(async () => toggle.click());
  await act(async () => trigger.click());
  await waitFor(() => !document.querySelector('[role="dialog"]') || null, "trader controls closed");
  const marker = await waitFor(() => container.querySelector<HTMLElement>(crowded ? '[data-traders="22"]' : "[data-anonymous]"), "trader marker", 3_000);
  await act(async () => { marker.focus(); marker.click(); });
  const card = await waitFor(() => document.querySelector('[role="dialog"]'), "open trader card", 2_000);
  assert.equal(card.querySelector('[data-result="gain"]')?.textContent, "Return on tokens sold 3×");
  const focus = document.activeElement;
  assert.ok(focus === marker || card.contains(focus), "focus belongs to the marker or its card");
  return () => {
    assert.equal(document.querySelector('[role="dialog"]'), card);
    assert.equal(document.activeElement, focus);
  };
}

async function inspectPendingChart(container: HTMLElement, scenario: typeof cases[number]["scenario"]) {
  if (scenario === "pinch" || scenario === "scroll") {
    const plot = await waitFor(() => container.querySelector("[data-kline-plot]"), "interactive chart");
    const fingers = [{ clientX: 80, clientY: 40, target: plot }];
    if (scenario === "pinch") fingers.push({ clientX: 80, clientY: 110, target: plot });
    const touch = (type: string) => Object.assign(new Event(type, { bubbles: true, cancelable: true }), { touches: fingers, targetTouches: fingers, changedTouches: fingers });
    await act(async () => {
      plot.dispatchEvent(touch("touchstart"));
      fingers[0]!.clientY -= 20;
      plot.dispatchEvent(touch("touchmove"));
    });
  }
  if (scenario === "hold") {
    const plot = await waitFor(() => container.querySelector<HTMLElement>("[data-kline-plot]"), "interactive chart");
    const chart = init(plot)!;
    const target = chart.getDom("candle_pane", "main")!;
    const finger = { clientX: 80, clientY: 40, pageX: 80, pageY: 40, identifier: 1, target };
    let crosshair = false;
    chart.subscribeAction("onCrosshairChange", () => { crosshair = true; });
    target.dispatchEvent(Object.assign(new Event("touchstart", { bubbles: true }), { touches: [finger], targetTouches: [finger], changedTouches: [finger] }));
    await waitFor(() => crosshair, "library long-press crosshair", 2_000);
  }
  if (scenario === "pan") {
    const plot = await waitFor(() => container.querySelector("[data-kline-plot]"), "interactive chart");
    await act(async () => {
      plot.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch", clientX: 120, clientY: 40 }));
      plot.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "touch", clientX: 80, clientY: 41 }));
      plot.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "touch" }));
    });
  }
}

function openingSnapshot(t: TestContext, seed: ChartSnapshot, scenario: string): ChartSnapshot {
  if (scenario === "checked") return { ...seed, densityChecked: true };
  if (scenario === "expiredSeed") {
    // Keep mount and chart-library startup time out of the opening warning deadline.
    t.mock.timers.enable({ apis: ["setTimeout"] });
    seed = { ...seed, pools: seed.pools.map(([pool, read]) => [pool, { ...read, section: read.section.state === "available"
        ? { ...read.section, provenance: { ...read.section.provenance, timestampMs: now - hour } } : read.section }] as const) };
  }
  if (scenario === "staleSeed") seed = { ...seed, pools: seed.pools.map(([pool, read]) => [pool, { ...read, section: read.section.state === "available" ? { ...read.section, state: "stale", reason: "delayed" } : read.section }] as const) };
  return seed;
}

for (const { title, scenario } of cases) {
  const checked = scenario === "checked";
  const controls = { range: checked ? "all" : "24h", interval: "5m" } as const;
  const candidate = checked ? "1m" : "15m";
  const resizing = scenario === "resize";
  const initialWidth = resizing ? 1414 : 320;
  test(title, async (t) => {
    t.mock.method(Date, "now", () => now);
    const tail = scenario === "tail";
    let width = initialWidth;
    const observers = new Map<Element, () => void>();
    const OriginalObserver = globalThis.ResizeObserver;
    if (resizing) globalThis.ResizeObserver = class {
      readonly callback: () => void;
      constructor(callback: ResizeObserverCallback) { this.callback = () => callback([], this); }
      observe(target: Element) { observers.set(target, this.callback); }
      unobserve(target: Element) { observers.delete(target); }
      disconnect() { for (const [target, callback] of observers) if (callback === this.callback) observers.delete(target); }
    };
    t.after(() => { globalThis.ResizeObserver = OriginalObserver; });
    t.mock.getter(dom.window.HTMLElement.prototype, "clientWidth", () => width);
    const people = markerTrades(scenario);
    const marker = people !== null;
    if (scenario === "hold" || scenario === "expiredSeed" || marker) {
      t.mock.getter(dom.window.HTMLElement.prototype, "offsetWidth", () => width);
      for (const name of ["clientHeight", "offsetHeight"] as const) t.mock.getter(dom.window.HTMLElement.prototype, name, () => 420);
    }
    window.history.replaceState(null, "", "/coin/test");
    // A choice pressed in one case is a saved preference in the next.
    t.after(() => window.localStorage.clear());
    const gate = Promise.withResolvers<void>();
    let refreshing = false;
    let requested = 0;
    let returned = false;
    const venueIntervals: string[] = [];
    const fetcher = sameOriginFetch(testMarketRoutes("https://infra.test", { apiKey: null, fetch: async input => {
      const url = new URL(String(input), window.location.origin);
      const provenance = { ...sample.provenance, timestamp_ms: now, observed_ms: now, lag_ms: 0 };
      if (url.pathname.endsWith("/status")) return Response.json({ provenance });
      // The chart's lifetime-high read (daily candles) is its own request; these tests count history reads.
      if (url.searchParams.get("interval") === "1d") return Response.json({ provenance, candles: [], interval: "1d", migration: null });
      // So is the chart's Whale and Smart Money trade tape.
      if (url.pathname.endsWith("/trades")) return Response.json({ provenance, trades: [] });
      assert.ok(url.pathname.endsWith("/candles"), url.pathname);
      const interval = url.searchParams.get("interval");
      if (scenario === "expiredSeed" && refreshing) {
        requested++;
        await gate.promise;
        return new Response(null, { status: 503 });
      }
      if (scenario === "manual" && interval === "1m") await gate.promise;
      if (interval === candidate) {
        requested += 1;
        await gate.promise;
        returned = true;
      }
      const recent = [now - hour, now - hour / 2];
      const older = Array.from({ length: 12 }, (_, i) => now - (30 - i / 4) * hour);
      const times = [...older, ...recent];
      const candles = times.map(bucket_start => ({
        ...sample.candles[0], open: sample.candles[0].close, interval, bucket_start,
        ...(tail && interval === "5m" ? { trades: 50, buys: 50 } : {}),
      }));
      const migration = scenario === "emptyVenue" ? { ...sample.migration, timestamp_ms: now } : null;
      const venue = migration && url.pathname.includes("/cetus/");
      if (venue) venueIntervals.push(interval!);
      return Response.json({ provenance, candles: venue ? [] : candles, interval, migration });
    } }));
    t.mock.method(globalThis, "fetch", fetcher);
    let seed = await readChartSnapshot(source, controls, browserMarketDependencies(null, fetcher), now);
    assert.equal(seed.pools[0]?.[1].section.state, "available");
    refreshing = scenario === "expiredSeed";
    seed = openingSnapshot(t, seed, scenario);
    const container = document.body.appendChild(document.createElement("div"));
    container.setAttribute("data-blast-ui", "");
    const root = createRoot(container);
    t.after(async () => { gate.resolve(); await act(async () => root.unmount()); container.remove(); });
    await act(async () => root.render(<AppRouterContext value={{ push() {} } as never}>
      <WalletTradesProvider deployer={null}>
        {marker && <MarkerReturns />}
        <ChartPeopleTrades value={people}>
          <CoinChart compact initialSnapshot={seed} initialControls={controls} livePreset source={source} coinType="0x1::test::TEST" />
        </ChartPeopleTrades>
      </WalletTradesProvider>
    </AppRouterContext>));
    const intervals = () => container.querySelector('[aria-label="Candle interval"]')!;
    const selected = () => intervals()?.querySelector('[role="radio"][aria-checked="true"]')?.textContent;
    if (checked) {
      await waitFor(() => container.querySelector("[data-kline-plot]"), "opening chart");
      assert.equal(selected(), "5m");
      assert.equal(requested, 0);
      return;
    }
    if (scenario === "expiredSeed") {
      assert.ok(container.querySelector('[data-plot-status][aria-busy="true"]'));
      assert.doesNotMatch(container.textContent ?? "", /Reconnecting/);
      const plot = await waitFor(() => container.querySelector<HTMLElement>("[data-kline-plot]"), "inspectable history");
      assert.equal(requested, 1);
      assert.equal(container.querySelector("[data-latest-bar]"), null);
      await act(async () => { gate.resolve(); await new Promise(resolve => setImmediate(resolve)); });
      await waitFor(() => /Reconnecting/.test(container.textContent ?? ""), "the refresh returned 503");
      assert.equal(container.querySelector('[data-plot-status][aria-busy="true"]'), null);
      assert.equal(container.querySelector("[data-latest-bar]"), null);
      await act(async () => plot.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })));
      await waitFor(() => container.querySelector("[data-kline-readout]"), "historical inspection");
      return;
    }
    if (scenario === "staleSeed") {
      assert.doesNotMatch(container.textContent ?? "", /Try again|Last update/);
      await waitFor(() => requested > 0, "delayed history recovers without a click", 2_000);
    }
    await waitFor(() => requested, "automatic wider range", 2_000);
    if (resizing) {
      const before = requested;
      width = 320;
      for (const callback of observers.values()) callback();
      await act(async () => {});
      assert.equal(requested, before, "rotation reuses the selected interval");
    }
    assert.equal(selected(), controls.interval, "entry history stays visible until candidate arrives");
    if (scenario === "manual") {
      const fiveMinutes = [...intervals().querySelectorAll("button")].find(button => button.textContent === "1m");
      assert.ok(fiveMinutes);
      const plot = container.querySelector("[data-kline-plot]");
      assert.ok(plot);
      await act(async () => fiveMinutes.click());
      assert.equal(container.querySelector("[data-kline-plot]"), plot);
      assert.ok(container.querySelector('[data-interval-pending] svg[aria-hidden="true"]'));
      assert.equal(container.querySelector("[data-interval-pending]")?.textContent, "Showing 5m. Loading 1m.");
      assert.equal(container.querySelector("[data-interval-pending] > .sr-only")?.textContent, "Showing 5m. Loading 1m.", "only the ring is drawn");
      assert.equal(selected(), "1m");
    }
    const checkCard = marker ? await openTraderCard(container, scenario === "crowded") : null;
    await inspectPendingChart(container, scenario);
    await act(async () => { gate.resolve(); await waitFor(() => returned, "candidate response"); });
    await waitFor(() => selected() === (scenario === "manual" ? "1m" : scenario === "pan" || scenario === "pinch" || scenario === "hold" || marker ? "5m" : candidate), "winning interval", 2_000);
    await waitFor(() => !container.querySelector("[data-interval-pending]"), "new bars");
    checkCard?.();
    if (scenario === "emptyVenue") assert.ok(["5m", "15m"].every(interval => venueIntervals.includes(interval)), "each snapshot checked the empty venue");
    if (tail) assert.ok(container.querySelector('[aria-label="Chart range and interval: All · 15m"]'));
    assert.equal(new URLSearchParams(window.location.search).get("interval"), scenario === "manual" ? "1m" : null);
  });
}

for (const stage of ["bonding", "graduated", "preSwap", "firstSwap", "retry"] as const) {
  test(`an explicit quiet hour shows real prior ${stage} candles without changing the selected range`, async t => {
    t.mock.method(Date, "now", () => now);
    const { CoinPageRanges } = await import("../../charts/kline/chart-coin.ts");
    const width = stage === "bonding" ? 320 : 960;
    for (const name of ["clientWidth", "offsetWidth"] as const) t.mock.getter(dom.window.HTMLElement.prototype, name, () => width);
    for (const name of ["clientHeight", "offsetHeight"] as const) t.mock.getter(dom.window.HTMLElement.prototype, name, () => 420);
    window.history.replaceState(null, "", "/coin/test?range=1h&interval=1m");
    const controls = { range: "1h", interval: "1m" } as const;
    const migrated = stage !== "bonding";
    const venuePoolKey = migrated ? sample.migration.venue_pool_key : null;
    const timestampMs = now - (stage === "graduated" ? 8 : 2) * hour;
    const migration = migrated ? { cursor: sample.migration.cursor, timestampMs, curvePoolKey: source.curvePoolKey, venuePoolKey } : null;
    const route = { ...source, venuePoolKey, migration };
    const times = [now - 5 * hour, now - 4 * hour, now - 3 * hour];
    const pools: string[] = [];
    const fetcher = sameOriginFetch(testMarketRoutes("https://infra.test", { apiKey: null, fetch: async input => {
      const url = new URL(String(input), window.location.origin);
      const provenance = { ...sample.provenance, timestamp_ms: now, observed_ms: now, lag_ms: 0 };
      if (url.pathname.endsWith("/status")) return Response.json({ provenance });
      // The chart's lifetime-high read (daily candles) is its own request; these tests count history reads.
      if (url.searchParams.get("interval") === "1d") return Response.json({ provenance, candles: [], interval: "1d", migration: null });
      // So is the chart's Whale and Smart Money trade tape.
      if (url.pathname.endsWith("/trades")) return Response.json({ provenance, trades: [] });
      const venue = url.pathname.includes("/cetus/");
      pools.push(venue ? "venue" : "curve");
      if (stage === "retry" && !venue && pools.length === 2) return new Response(null, { status: 503 });
      const venueTimes = stage === "firstSwap" ? [now - 60_000] : [];
      const candles = (venue && stage !== "graduated" ? venueTimes : times).map(bucket_start => ({
        ...sample.candles[0], open: sample.candles[0].close, interval: "1m", bucket_start,
      }));
      return Response.json({ provenance, candles, interval: "1m", migration: migrated ? { ...sample.migration, timestamp_ms: timestampMs } : null });
    } }));
    t.mock.method(globalThis, "fetch", fetcher);
    const seed = await readChartSnapshot(route, controls, browserMarketDependencies(null, fetcher), now);
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    t.after(async () => { await act(async () => root.unmount()); container.remove(); });
    await act(async () => root.render(<AppRouterContext value={{ push() {} } as never}>
      <CoinPageRanges value={{}}><ChartPeopleTrades value={[]}>
        <CoinChart compact initialSnapshot={seed} initialControls={controls} livePreset source={route} coinType="0x1::test::TEST" />
      </ChartPeopleTrades></CoinPageRanges>
    </AppRouterContext>));
    const plot = await waitFor(() => container.querySelector<HTMLElement>("[data-kline-plot]"), "quiet plot", 2_000);
    const chart = init(plot)!;
    const expected = stage === "firstSwap" ? [...times, now - 60_000] : times;
    await waitFor(() => chart.getDataList().length === expected.length, "real bars", 2_500);
    assert.deepEqual(chart.getDataList().map(bar => bar.timestamp), expected);
    const expectedPools = stage === "bonding" ? ["curve"] : stage === "graduated" ? ["venue"] : ["venue", "curve"];
    if (stage === "retry") expectedPools.push("curve");
    assert.deepEqual(pools, expectedPools);
    assert.equal(container.querySelector('[data-return-window][aria-pressed="true"]'), null, "an older one-hour link never highlights an unrelated preset");
    assert.match(plot.getAttribute("aria-label")!, /Last hour/);
    assert.match(plot.getAttribute("aria-label")!, /Includes earlier candles/, "a screen reader still hears what the range holds");
    assert.doesNotMatch(container.textContent!, /earlier candles|Last candle/);
    assert.doesNotMatch(container.textContent!, /Quiet in this range|Show all trades/);
    await act(async () => plot.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })));
    await waitFor(() => container.querySelector("[data-kline-readout]"), "inspect old volume");
  });
}

const reaches = [
  { title: "one read on the way to the toolbar answers every candle size, drawn at the press", quiet: true },
  { title: "on a coin with more trades than a page, reaching for shorter candles reads them once and longer ones need none", quiet: false },
];
for (const { title, quiet } of reaches) test(title, async t => {
  t.mock.method(Date, "now", () => now);
  const width = 1414;
  for (const name of ["clientWidth", "offsetWidth"] as const) t.mock.getter(dom.window.HTMLElement.prototype, name, () => width);
  window.history.replaceState(null, "", "/coin/test?range=all&interval=15m");
  const controls = { range: "all", interval: "15m" } as const;
  const asked: string[] = [];
  const fetcher = sameOriginFetch(testMarketRoutes("https://infra.test", { apiKey: null, fetch: async input => {
    const url = new URL(String(input), window.location.origin);
    const provenance = { ...sample.provenance, timestamp_ms: now, observed_ms: now, lag_ms: 0 };
    if (url.pathname.endsWith("/status")) return Response.json({ provenance });
    const interval = url.searchParams.get("interval")!;
    if (interval) asked.push(interval);
    // A busy coin's 24 candles spread over eight months, each with more trades than a page of short candles holds.
    const spacing = quiet ? 1 : 240;
    const candles = Array.from({ length: 24 }, (_, i) => ({
      ...sample.candles[0], open: sample.candles[0].close, interval, bucket_start: Math.floor((now - (24 - i) * spacing * hour) / (24 * hour)) * 24 * hour + (quiet ? i * hour : 0),
      ...(quiet ? {} : { trades: 5_000, buys: 5_000, sells: 0 }),
    }));
    return Response.json({ provenance, candles: interval === "1d" ? [] : candles, interval, migration: null });
  } }));
  let answered = 0;
  t.mock.method(globalThis, "fetch", async (...request: Parameters<typeof fetcher>) => {
    const answer = await fetcher(...request);
    // Counted once its reader has the candles.
    return new Proxy(answer, { get(target, key) {
      const value = Reflect.get(target, key);
      if (typeof value !== "function") return value;
      if (key !== "json" && key !== "text") return value.bind(target);
      return async () => { const body = await value.call(target); answered++; return body; };
    } });
  });
  const seed = await readChartSnapshot(source, controls, browserMarketDependencies(null, fetcher), now);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(<AppRouterContext value={{ push() {} } as never}>
    <ChartPeopleTrades value={[]}>
      <CoinChart compact initialSnapshot={{ ...seed, densityChecked: true }} initialControls={controls} livePreset source={source} coinType="0x1::test::TEST" />
    </ChartPeopleTrades>
  </AppRouterContext>));
  await waitFor(() => container.querySelector("[data-kline-plot]"), "opening chart", 2_000);
  const reads = (interval: string) => asked.filter(one => one === interval).length;
  const button = (label: string) => [...container.querySelectorAll<HTMLButtonElement>('[aria-label="Candle interval"] button')].find(one => one.textContent === label)!;
  const shown = () => container.querySelector('[aria-label="Candle interval"] [aria-checked="true"]')?.textContent;
  const read = quiet ? "1m" : "5m";
  const plot = container.querySelector("[data-kline-plot]")!;
  await act(async () => plot.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" })));
  assert.equal(reads("1m") + reads("1h") + reads("5m"), 0, "nothing is read before the trader reaches for a candle size");
  const before = answered;
  await act(async () => button("5m").dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" })));
  await waitFor(() => reads(read) === 1, "the read starts before the press", 1_000);
  await waitFor(() => answered > before, "its candles", 1_000);
  for (const label of ["5m", "1h", "4h"]) {
    await act(async () => {
      button(label).dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }));
      button(label).click();
    });
    // The first press on the busy coin takes the read of its own size; every other one draws in the press itself.
    if (label === "5m" && !quiet) await waitFor(() => !container.querySelector("[data-interval-pending]"), "the 5m candles", 2_000);
    assert.equal(shown(), label);
    assert.equal(container.querySelector("[data-interval-pending]"), null, `${label} waits for nothing`);
    assert.ok(container.querySelector("[data-kline-plot]"), `${label} is drawn`);
  }
  assert.deepEqual(asked.filter(one => one !== "1d" && one !== "15m"), [read], "one read for all of them");
});
