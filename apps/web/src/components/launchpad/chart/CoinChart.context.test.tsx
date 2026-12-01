import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { installNoopCanvas, installTestDom, waitFor } from "#web/test/fixtures/social/test-dom.ts";
import { sameOriginFetch, testMarketRoutes } from "#web/test/fixtures/modules/launchpad-market/testing.ts";
import type { ChartSource } from "./chart-client.ts";

const dom = installTestDom();
installNoopCanvas(dom);
const { init } = await import("klinecharts");
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { ChartPeopleTrades } = await import("#web/components/charts/kline/chart-people-trades.ts");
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
function weeklyHistory(interval: string | null, scenario: "weekly" | "intermediate" | "emptyVenue"): number[] {
  const day = 24 * hour;
  const week = 7 * day;
  const monday = Date.UTC(1970, 0, 5);
  const weekStart = Math.floor((now - monday) / week) * week + monday;
  if (interval === "1w") return [weekStart - week, weekStart];
  if (interval === "1d") return scenario === "weekly"
    ? Array.from({ length: 8 }, (_, i) => weekStart - week + i * day)
    : [weekStart - week, weekStart - day, weekStart];
  assert.equal(interval, "4h");
  const recent = Array.from({ length: 9 }, (_, i) => weekStart + i * 4 * hour);
  return scenario === "emptyVenue" ? [weekStart - week, weekStart - day, ...recent] : recent;
}

const cases = [
  { title: "a narrow seeded coin chart applies a better interval without rewriting the URL", scenario: "fit", controls: { range: "24h", interval: "15m" }, candidate: "1h" },
  { title: "a manual interval wins over an in-flight automatic context read", scenario: "manual", controls: { range: "24h", interval: "15m" }, candidate: "1h" },
  { title: "a weekly seed reveals daily trades across both known weeks", scenario: "weekly", controls: { range: "all", interval: "1w" }, candidate: "1d" },
  { title: "a truncated four-hour detail page preserves the daily intermediate covering both weeks", scenario: "intermediate", controls: { range: "all", interval: "1w" }, candidate: "1d" },
  { title: "100 trades across two recent buckets open older history when it adds visible context", scenario: "tail", controls: { range: "24h", interval: "15m" }, candidate: "5m" },
  { title: "a settled phone width refits the desktop chart after a slight width rebound", scenario: "resize", controls: { range: "24h", interval: "15m" }, candidate: "1h" },
  { title: "panning while a resize candidate loads preserves the inspected chart", scenario: "pan", controls: { range: "24h", interval: "15m" }, candidate: "1h" },
  { title: "a width rebound after the first candidate starts schedules a replacement", scenario: "rebound", controls: { range: "24h", interval: "15m" }, candidate: "1h" },
  { title: "resizing during automatic All widening retries the same range", scenario: "resizeTail", controls: { range: "24h", interval: "15m" }, candidate: "5m" },
  { title: "two-finger price inspection protects the current chart", scenario: "pinch", controls: { range: "24h", interval: "15m" }, candidate: "1h" },
  { title: "single-finger vertical scrolling leaves the automatic fit eligible", scenario: "scroll", controls: { range: "24h", interval: "15m" }, candidate: "1h" },
  { title: "an empty migrated venue allows a sparse daily candidate to probe four-hour curve history", scenario: "emptyVenue", controls: { range: "all", interval: "1w" }, candidate: "1d" },
  { title: "a stationary touch crosshair protects the inspected candle during a pending fit", scenario: "hold", controls: { range: "24h", interval: "15m" }, candidate: "1h" },
  { title: "opening a trader marker preserves its card and focus across a delayed fit", scenario: "marker", controls: { range: "24h", interval: "15m" }, candidate: "1h" },
] as const;

async function openTraderCard(container: HTMLElement) {
  const marker = await waitFor(() => container.querySelector<HTMLElement>("[data-anonymous]"), "trader marker", 3_000);
  await act(async () => { marker.focus(); marker.click(); });
  const card = await waitFor(() => document.querySelector('[role="dialog"]'), "open trader card", 2_000);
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

for (const { title, scenario, controls, candidate } of cases) {
  test(title, async (t) => {
    t.mock.method(Date, "now", () => now);
    const tail = scenario === "tail" || scenario === "resizeTail";
    const resizing = scenario === "resize" || scenario === "pan" || scenario === "rebound";
    let width = resizing ? 1414 : 320;
    const observers = new Map<Element, () => void>();
    const OriginalObserver = globalThis.ResizeObserver;
    if (resizing || scenario === "resizeTail") globalThis.ResizeObserver = class {
      readonly callback: () => void;
      constructor(callback: ResizeObserverCallback) { this.callback = () => callback([], this); }
      observe(target: Element) { observers.set(target, this.callback); }
      unobserve(target: Element) { observers.delete(target); }
      disconnect() { for (const [target, callback] of observers) if (callback === this.callback) observers.delete(target); }
    };
    t.after(() => { globalThis.ResizeObserver = OriginalObserver; });
    t.mock.getter(dom.window.HTMLElement.prototype, "clientWidth", () => width);
    if (scenario === "hold" || scenario === "marker") {
      t.mock.getter(dom.window.HTMLElement.prototype, "offsetWidth", () => width);
      for (const name of ["clientHeight", "offsetHeight"] as const) t.mock.getter(dom.window.HTMLElement.prototype, name, () => 420);
    }
    window.history.replaceState(null, "", "/coin/test");
    const gate = Promise.withResolvers<void>();
    let requested = 0;
    let returned = false;
    let readDetail = false;
    const venueIntervals: string[] = [];
    const fetcher = sameOriginFetch(testMarketRoutes("https://infra.test", { apiKey: null, fetch: async input => {
      const url = new URL(String(input), window.location.origin);
      const provenance = { ...sample.provenance, timestamp_ms: now, observed_ms: now, lag_ms: 0 };
      if (url.pathname.endsWith("/status")) return Response.json({ provenance });
      assert.ok(url.pathname.endsWith("/candles"), url.pathname);
      const interval = url.searchParams.get("interval");
      if (interval === candidate) {
        requested += 1;
        await gate.promise;
        returned = true;
      }
      let times = Array.from({ length: 12 }, (_, i) => now - (24 - i * 2) * hour);
      if (scenario === "weekly" || scenario === "intermediate" || scenario === "emptyVenue") {
        times = weeklyHistory(interval, scenario);
        if (interval === "4h") readDetail = true;
      }
      if (tail) {
        const recent = [now - 23.75 * hour, now - 23.5 * hour];
        const older = Array.from({ length: interval === "15m" ? 4 : 12 }, (_, i) => now - 25 * hour + i * (interval === "15m" ? 15 : 5) * 60_000);
        times = [...older, ...recent];
      }
      const candles = times.map(bucket_start => ({
        ...sample.candles[0], open: sample.candles[0].close, interval, bucket_start,
        ...(tail && interval === "15m" ? { trades: 50, buys: 50 } : {}),
      }));
      const migration = scenario === "emptyVenue" ? { ...sample.migration, timestamp_ms: now } : null;
      const venue = migration && url.pathname.includes("/cetus/");
      if (venue) venueIntervals.push(interval!);
      return Response.json({ provenance, candles: venue ? [] : candles, interval, migration });
    } }));
    t.mock.method(globalThis, "fetch", fetcher);
    const seed = await readChartSnapshot(source, controls, browserMarketDependencies(null, fetcher), now);
    assert.equal(seed.pools[0]?.[1].section.state, "available");
    const container = document.body.appendChild(document.createElement("div"));
    container.setAttribute("data-blast-ui", "");
    const root = createRoot(container);
    t.after(async () => { gate.resolve(); await act(async () => root.unmount()); container.remove(); });
    await act(async () => root.render(<AppRouterContext value={{ push() {} } as never}>
      <ChartPeopleTrades value={scenario === "marker" ? [{ address: "0x1234", id: "marker", timestampMs: now - 2 * hour, side: "buy", usd: 20, labels: [] }] : null}>
        <CoinChart compact initialSnapshot={seed} initialControls={controls} livePreset source={source} coinType="0x1::test::TEST" />
      </ChartPeopleTrades>
    </AppRouterContext>));
    const intervals = () => container.querySelector('[aria-label="Candle interval"]')!;
    const selected = () => intervals()?.querySelector('[aria-pressed="true"]')?.textContent;
    if (resizing) {
      const resize = await waitFor(() => observers.get(container.firstElementChild!), "chart width observer");
      assert.equal(requested, 0);
      width = 320;
      resize();
      if (scenario === "resize") { width = 322; resize(); }
    }
    await waitFor(() => requested, "automatic candidate", 2_000);
    if (scenario === "rebound" || scenario === "resizeTail") {
      const firstRead = requested;
      width = 322;
      observers.get(container.firstElementChild!)!();
      await waitFor(() => requested > firstRead, "replacement read at the settled width", 2_000);
    }
    assert.equal(selected(), controls.interval, "entry history stays visible until candidate arrives");
    if (scenario === "manual") {
      const fiveMinutes = [...intervals().querySelectorAll("button")].find(button => button.textContent === "5m");
      assert.ok(fiveMinutes);
      await act(async () => fiveMinutes.click());
      assert.equal(selected(), "5m");
    }
    const checkCard = scenario === "marker" ? await openTraderCard(container) : null;
    await inspectPendingChart(container, scenario);
    await act(async () => { gate.resolve(); await waitFor(() => returned, "candidate response"); });
    await waitFor(() => selected() === (scenario === "manual" ? "5m" : scenario === "pan" || scenario === "pinch" || scenario === "hold" || scenario === "marker" ? "15m" : scenario === "emptyVenue" ? "4h" : candidate), "winning interval", 2_000);
    checkCard?.();
    if (scenario === "emptyVenue") assert.ok(["1w", "1d", "4h"].every(interval => venueIntervals.includes(interval)), "each snapshot checked the empty venue");
    if (scenario === "intermediate") assert.ok(readDetail, "the fetched four-hour page lost the earlier traded week");
    if (tail) assert.ok(container.querySelector('[aria-label="Chart range and interval: All · 5m"]'));
    assert.equal(new URLSearchParams(window.location.search).get("interval"), scenario === "manual" ? "5m" : null);
  });
}
