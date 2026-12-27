import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { DrawnSeries } from "#web/components/launchpad/chart/chart-geometry.ts";
import { installNoopCanvas, installTestDom, waitFor } from "#web/test/fixtures/social/test-dom.ts";
import { chartTimestamp } from "./tradingview-model.ts";
import type { ChartHandle, ChartSeries } from "./TradingViewChart.tsx";

const dom = installTestDom();
installNoopCanvas(dom, text => text.length * 8);
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { init } = await import("klinecharts");
const { default: KLineCoinChart } = await import("./kline/KLineCoinChart.tsx");
const { TradingViewChart } = await import("./TradingViewChart.tsx");

const pane = { paneId: "candle_pane" };
const frames = async () => {
  for (let i = 0; i < 3; i++) await new Promise(done => window.requestAnimationFrame(done));
};
function mount(t: TestContext) {
  for (const key of ["clientWidth", "offsetWidth"] as const) t.mock.getter(dom.window.HTMLElement.prototype, key, () => 609);
  for (const key of ["clientHeight", "offsetHeight"] as const) t.mock.getter(dom.window.HTMLElement.prototype, key, () => 260);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  return { container, root };
}

async function candles(t: TestContext, peak = false, size = 80) {
  const { CoinPageRanges } = await import("./kline/chart-coin.ts");
  const { ChartTouchInspection, useChartInspection } = await import("./kline/chart-inspection.ts");
  let inspected: ReturnType<typeof useChartInspection>["inspectedRef"];
  function Page({ children }: { children: React.ReactNode }) {
    const { gestures, inspectTouch, inspectedRef } = useChartInspection();
    inspected = inspectedRef;
    return <div {...gestures}><ChartTouchInspection value={inspectTouch}>{children}</ChartTouchInspection></div>;
  }
  const { ChartMarketCapSupply } = await import("../launchpad/chart/chart-market-cap.ts");
  const { container, root } = mount(t);
  const show = async (count: number, corrected = false, volumeUsd?: string) => {
    const sources: DrawnSeries[] = [{ source: "venue", page: {
      poolKey: "cetus:0x1", source: "venue", venue: "cetus", interval: "15m", migration: null,
      candles: Array.from({ length: count }, (_, i) => ({
        bucketStart: 1_795_000_500_000 + i * 900_000, open: "1010", close: "1050", low: "1000",
        high: peak && i === 4 ? "5800" : corrected && i === 9 ? "1065" : "1060", volumeQuote: 1_000_000_000n, volumeUsd, trades: 1,
      })),
    } }];
    await act(async () => root.render(<Page><CoinPageRanges value={{}}><ChartMarketCapSupply value={{ atoms: 1n, decimals: 0 }}>
      <KLineCoinChart sources={sources} interval="15m" memeDecimals={9} quoteDecimals={9} quoteUsd="1" marketCap
        quoteSymbol="SUI" latestAvailable label="test" traders={false} />
    </ChartMarketCapSupply></CoinPageRanges></Page>));
    await act(frames);
  };
  await show(size);
  const host = container.querySelector<HTMLElement>("[data-kline-plot]")!;
  const chart = init(host)!;
  const plot = chart.getDom("candle_pane", "main")!;
  const axis = chart.getDom("candle_pane", "yAxis")!;
  const point = () => chart.convertToPixel({ dataIndex: Math.floor(size * .75), value: 1050 }, pane) as { x: number; y: number };
  return { chart, plot, axis, point, show, host, inspected: () => inspected.current };
}

function mouse(node: HTMLElement, type: string, clientX: number, clientY: number) {
  node.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, buttons: type === "mouseup" ? 0 : 1 }));
}
async function drag(node: HTMLElement, dx: number, dy: number, x = 200, y = 100) {
  await act(async () => {
    mouse(node, "mousedown", x, y);
    mouse(node, "mousemove", x + dx, y + dy);
    mouse(node, "mouseup", x + dx, y + dy);
    await frames();
  });
}

test("vertical wheel reaches the page, sideways pans by pixels, modified wheel zooms at the pointer", async t => {
  const { chart, plot, point, inspected } = await candles(t);
  mouse(chart.getDom()!, "mouseenter", 200, 80);
  const wheel = async (init: WheelEventInit) => {
    const event = new dom.window.WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: point().x, ...init });
    await act(async () => { plot.dispatchEvent(event); });
    return event.defaultPrevented;
  };
  const space = () => chart.getBarSpace().bar;
  const start = space(), before = point();
  assert.equal(await wheel({ deltaY: 120, deltaX: 4 }), false, "page owns vertical scroll");
  assert.equal(space(), start);
  assert.equal(inspected(), false, "scrolling the page leaves automatic history selection alone");
  assert.deepEqual(point(), before);
  assert.equal(await wheel({ deltaX: -2, deltaMode: 1 }), true);
  assert.equal(point().x, before.x + 32);
  assert.equal(inspected(), true);
  const x = point().x;
  assert.equal(await wheel({ ctrlKey: true, deltaY: -10 }), true);
  assert.ok(Math.abs(space() / start - Math.exp(.02)) < .0001);
  assert.equal(await wheel({ metaKey: true, deltaY: -90 }), true);
  assert.ok(Math.abs(space() / start - Math.exp(.2)) < .0001);
  assert.ok(Math.abs(point().x - x) <= 1);
});

test("a narrow computer still accepts a mouse, but a touch double tap does not reset it", async t => {
  const media = window.matchMedia;
  t.mock.method(window, "matchMedia", (query: string) => ({ ...media(query), matches: query.includes("760px") || query.includes("pointer: fine") }));
  const { plot, chart } = await candles(t);
  const range = () => chart.getYAxes(pane)[0]!.getRange();
  const start = range();
  const height = chart.getSize("candle_pane", "main")!.height;
  await drag(plot, 0, 20);
  const placed = range();
  assert.ok(Math.abs((placed.to - start.to) * height / start.range - 20) < .001);
  await act(async () => {
    plot.dispatchEvent(Object.assign(new Event("pointerdown", { bubbles: true }), { pointerType: "touch" }));
    mouse(plot, "dblclick", 200, 80);
    await frames();
  });
  assert.deepEqual(range(), placed);
});

test("the readout follows a stationary pointer on pan and the keyboard can still step", async t => {
  const { chart, plot, host, point } = await candles(t);
  const x = point().x;
  const time = () => host.parentElement?.querySelector("time")?.dateTime;
  const at = (index: number) => new Date(chart.getDataList()[index]!.timestamp).toISOString();
  await act(async () => {
    mouse(chart.getDom()!, "mouseenter", x, 90);
    mouse(plot, "mousemove", x, 90);
  });
  assert.equal(time(), at(60));
  const pan = () => act(async () => {
    plot.dispatchEvent(new dom.window.WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: x, deltaX: -10 * chart.getBarSpace().bar }));
  });
  await pan();
  assert.equal(time(), at(50));
  await act(async () => { mouse(plot, "dblclick", x, 90); await frames(); });
  assert.equal(time(), at(60), "the pointer reads the restored bar");
  await pan();
  assert.equal(time(), at(50));
  await act(async () => { host.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowLeft" })); });
  assert.equal(time(), at(49));
  const latest = host.parentElement?.querySelector<HTMLButtonElement>('[aria-label="Back to the newest bar"]');
  assert.ok(latest);
  dom.window.reducedMotion = true;
  t.after(() => { dom.window.reducedMotion = false; });
  await act(async () => latest.click());
  assert.equal(point().x, x);
});

test("desktop Safari pinches use successive scales and double click resets a time-only zoom", async t => {
  Object.defineProperty(window, "GestureEvent", { configurable: true, value: Event });
  Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, value: 0 });
  t.after(() => { Reflect.deleteProperty(window, "GestureEvent"); Reflect.deleteProperty(navigator, "maxTouchPoints"); });
  const { chart, plot, point, inspected } = await candles(t);
  const start = point(), space = chart.getBarSpace().bar;
  await act(async () => {
    for (const scale of [1, 1.1, 1.3]) {
      const event = Object.assign(new Event(scale === 1 ? "gesturestart" : "gesturechange", { bubbles: true, cancelable: true }), { scale, clientX: start.x });
      plot.dispatchEvent(event);
      assert.equal(event.defaultPrevented, true);
    }
  });
  assert.equal(inspected(), true);
  assert.ok(Math.abs(chart.getBarSpace().bar / space - 1.3) < .001);
  assert.ok(Math.abs(point().x - start.x) <= 1);
  await act(async () => { mouse(plot, "dblclick", 200, 80); await frames(); });
  assert.equal(chart.getBarSpace().bar, space);
  assert.deepEqual(point(), start);
});

test("a click stays put, sideways keeps auto fit, diagonal moves both axes and survives a reload and a new bar", async t => {
  const { chart, plot, point, show, host } = await candles(t);
  const start = point();
  assert.ok(chart.getVisibleRange().realFrom <= 0);
  await drag(plot, 1, 2);
  assert.deepEqual(point(), start);
  await drag(plot, 35, 3);
  assert.deepEqual(point(), { x: start.x + 35, y: start.y });
  assert.equal(host.parentElement?.querySelector('[aria-label="Reset chart view"]'), null);
  await drag(plot, 15, 24);
  assert.deepEqual(point(), { x: start.x + 50, y: start.y + 24 });
  assert.ok(host.parentElement?.querySelector('[aria-label="Reset chart view"]'));
  const placed = point();
  await show(80, true);
  assert.deepEqual(point(), placed);
  await show(81, true);
  assert.deepEqual(point(), placed);
});

test("a vertical drag with the newest bar visible keeps its timestamp through a new trade", async t => {
  const { plot, point, show } = await candles(t);
  await drag(plot, 0, 20);
  const placed = point();
  await show(81);
  assert.deepEqual(point(), placed);
});

test("price-axis drag holds the grabbed price, double click on the plot restores both scales and position", async t => {
  const { chart, plot, axis, point } = await candles(t);
  const start = point(), space = chart.getBarSpace().bar;
  const span = () => chart.getYAxes(pane)[0]!.getRange().range;
  const before = span();
  await drag(axis, 0, -30, chart.getSize("candle_pane", "main")!.width + 10, start.y);
  assert.ok(span() < before);
  assert.ok(Math.abs(point().y - start.y) <= 1, "grabbed price stays put");
  await act(async () => { chart.zoomAtCoordinate(2, { x: 300, y: 0 }); chart.scrollByDistance(50); });
  await act(async () => { mouse(plot, "dblclick", 300, 100); await frames(); });
  assert.equal(chart.getBarSpace().bar, space);
  assert.equal(span(), before);
  assert.deepEqual(point(), start);
});

for (const phone of [true, false]) test(phone ? "phones keep the full first view" : "young coins keep every bar in view", async t => {
  if (phone) {
    const media = window.matchMedia;
    t.mock.method(window, "matchMedia", (query: string) => ({ ...media(query), matches: query.includes("coarse") || query.includes("760px") }));
  }
  const { chart } = await candles(t, true, phone ? 80 : 8);
  assert.ok(chart.getVisibleRange().realFrom <= 0);
  assert.ok(chart.getYAxes(pane)[0]!.getRange().to >= 5800);
});

async function tradingView(t: TestContext, liveViewport: boolean, size = 60) {
  const { container, root } = mount(t);
  const Observer = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class implements ResizeObserver {
    constructor(private changed: ResizeObserverCallback) {}
    observe() { this.changed([], this); }
    unobserve() {}
    disconnect() {}
  };
  t.after(() => { globalThis.ResizeObserver = Observer; });
  const data = Array.from({ length: size }, (_, i) => ({ time: chartTimestamp(1_795_000_000_000 + i * 60_000), value: i }));
  const series: ChartSeries[] = [{ type: "Line", data }];
  let handle: ChartHandle | undefined;
  const show = async (data: ChartSeries[], timeline?: number[]) => {
    await act(async () => root.render(<TradingViewChart livePool liveViewport={liveViewport} series={data} timeline={timeline} onReady={next => { handle = next; }} />));
    await act(frames);
  };
  await show(series);
  await act(async () => { await waitFor(() => handle, "mounted chart"); await frames(); });
  const { chart, series: [line] } = handle!;
  // The pane's upper canvas gets the library's own mouse handler.
  const plot = chart.panes()[0]!.getHTMLElement()!.querySelector<HTMLElement>("td:nth-child(2) canvas:last-child")!;
  assert.ok(container.contains(plot));
  const x = () => Number(chart.timeScale().timeToCoordinate(series[0]!.data[30]!.time));
  const y = () => Number(line!.priceToCoordinate(30));
  const prices = chart.priceScale("right");
  return { chart, plot, x, y, prices, show, data, handle: () => handle! };
}

for (const liveViewport of [true, false]) test(`TradingView liveViewport=${liveViewport} drags from fit and resets on double click`, async t => {
  const { chart, plot, x, y, prices, show, data, handle } = await tradingView(t, liveViewport);
  const left = x(), top = y();
  await drag(plot, 35, 2);
  assert.ok(Math.abs(x() - left - 35) <= 1, "drag even with all points in view");
  assert.equal(prices.options().autoScale, true);
  const beforeVertical = y();
  await drag(plot, -10, 25);
  assert.ok(Math.abs(y() - beforeVertical - 25) <= 1, `from ${beforeVertical} to ${y()}`);
  assert.equal(prices.options().autoScale, false);
  await act(async () => { mouse(plot, "dblclick", 200, 80); await frames(); });
  assert.equal(prices.options().autoScale, true);
  assert.ok(Math.abs(x() - left) <= 1 && Math.abs(y() - top) <= 1);
  await drag(plot, 0, 20);
  const placed = x();
  const updated: ChartSeries[] = [{ type: "Line", data: [...data, { time: chartTimestamp(1_795_003_600_000), value: 60 }] }];
  await show(updated);
  assert.ok(Math.abs(x() - placed) <= 1, "new trade keeps the inspected time");
  const range = prices.getVisibleRange();
  await show([...updated, { type: "Histogram", data, pane: 1 }]);
  await act(async () => { await waitFor(() => handle().chart !== chart, "volume added"); await frames(); });
  assert.deepEqual(handle().chart.priceScale("right").getVisibleRange(), range, "volume toggle keeps manual prices");
  const after = handle().chart.timeScale().timeToCoordinate(data[30]!.time);
  assert.ok(Math.abs(Number(after) - placed) <= 1, "volume toggle keeps the inspected time");
});

test("the price axis holds the current price even when grabbed far above it", async t => {
  const { chart, axis, point } = await candles(t);
  const height = chart.getSize("candle_pane", "main")!.height;
  const before = point().y;
  const span = () => chart.getYAxes(pane)[0]!.getRange().range;
  const initial = span();
  await drag(axis, 0, -height, 560, 5);
  assert.ok(span() < initial / 2);
  assert.ok(Math.abs(point().y - before) <= 1, `current price moved from ${before} to ${point().y}`);
});

test("in history the price axis holds the price under the pointer", async t => {
  const { chart, axis, plot } = await candles(t);
  await drag(plot, 180, 0);
  assert.ok(chart.getVisibleRange().realTo < 79);
  const scale = () => chart.getYAxes(pane)[0]!;
  const grabbed = scale().convertFromPixel(35);
  await drag(axis, 0, -120, 560, 35);
  assert.ok(Math.abs(scale().convertToPixel(grabbed) - 35) <= 1);
});

test("TradingView scales about the last price, then the grabbed price when browsing", async t => {
  const { chart, plot, prices, handle } = await tradingView(t, true);
  const axis = chart.panes()[0]!.getHTMLElement()!.querySelector<HTMLElement>("td:last-child canvas:last-child")!;
  const line = handle().series[0]!;
  const y = () => Number(line.priceToCoordinate(59));
  const top = y();
  const x = chart.timeScale().width() + 5;
  await drag(axis, 0, -100, x, 180);
  assert.equal(prices.options().autoScale, false);
  assert.ok(Math.abs(y() - top) <= 1, `current price moved from ${top} to ${y()}`);
  await drag(plot, 180, 0);
  assert.ok(chart.timeScale().getVisibleLogicalRange()!.to < 59);
  const grabbed = line.coordinateToPrice(120)!;
  await drag(axis, 0, -50, x, 120);
  assert.ok(Math.abs(Number(line.priceToCoordinate(grabbed)) - 120) <= 1);
});

async function zoom(plot: HTMLElement, deltaY: number, repeats = 1) {
  await act(async () => {
    for (let i = 0; i < repeats; i++) {
      plot.dispatchEvent(new dom.window.WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, clientX: 215, deltaY }));
    }
    await frames();
  });
}

for (const size of [8, 80, 200]) test(`KLine zoom stops smoothly at fit for ${size} candles, even after panning`, async t => {
  const { chart, plot, point } = await candles(t, false, size);
  const space = () => chart.getBarSpace().bar;
  const start = space();
  const width = chart.getSize("candle_pane", "main")!.width;
  await drag(plot, 60, 0);
  await zoom(plot, 800, 12);
  if (size === 200) assert.ok(space() < start && space() * size >= width * .94 && space() * size <= width);
  else assert.ok(Math.abs(space() - start) < .001, `started at ${start}, stopped at ${space()}`);
  const limit = space(), position = point();
  await zoom(plot, 120);
  assert.deepEqual(point(), position);
  await zoom(plot, -15);
  assert.ok(space() > limit);
  await zoom(plot, 120);
  assert.ok(Math.abs(space() - limit) < .001);
  assert.ok(Math.abs(point().x - position.x) <= 1);
});

test("one large wheel event cannot collapse a dense KLine chart", async t => {
  const { plot, chart } = await candles(t, false, 400);
  const before = chart.getBarSpace().bar;
  await zoom(plot, 10000);
  const after = chart.getBarSpace().bar;
  assert.ok(after < before && after > before * .75, `from ${before} to ${after}`);
});

for (const live of [true, false]) test(`TradingView liveViewport=${live} limits each wheel step and stops at the original fit`, async t => {
  const { plot, chart, x } = await tradingView(t, live);
  const span = () => {
    const range = chart.timeScale().getVisibleLogicalRange()!;
    return range.to - range.from + 1;
  };
  const initial = span();
  await zoom(plot, -120, 5);
  const close = span();
  await zoom(plot, 10000);
  assert.ok(span() > close && span() < close * 1.34, `from ${close} to ${span()}`);
  await zoom(plot, 120, 12);
  assert.ok(Math.abs(span() - initial) < .001, `from ${initial} to ${span()}`);
  await drag(plot, 45, 0);
  const panned = x();
  await zoom(plot, 120);
  assert.ok(Math.abs(x() - panned) <= 1);
});

async function chartPage(t: TestContext) {
  const { ChartTouchInspection } = await import("./kline/chart-inspection.ts");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { ChartView } = await import("../launchpad/chart/ChartView.tsx");
  const { chartRequest } = await import("../launchpad/chart/chart-model.ts");
  const { loadCoinRenderer } = await import("./kline/coin-renderer.ts");
  const { CoinPageRanges } = await import("./kline/chart-coin.ts");
  await loadCoinRenderer();
  const { container, root } = mount(t);
  const poolKey = "blast_curve:0x1";
  const controls = { range: "all", interval: "15m" } as const;
  const at = 1_795_000_500_000;
  const candles = Array.from({ length: 80 }, (_, i) => ({
    bucketStart: at + i * 900_000, open: "1010", close: "1050", low: "1000", high: i === 4 ? "5800" : "1060", volumeQuote: 100n, trades: 1,
  }));
  const change = t.mock.fn();
  const refresh = t.mock.fn();
  const inspect = t.mock.fn();
  await act(async () => root.render(<AppRouterContext value={{ push() {} } as never}>
    <ChartTouchInspection value={inspect}><CoinPageRanges value={{}}>
      <ChartView compact livePreset
        source={{ expected: null, curvePoolKey: poolKey, venuePoolKey: null, migration: null, symbol: "PIP", quoteSymbol: "SUI", memeDecimals: 9, quoteDecimals: 9 }}
        state={{ key: "15m|all", curve: { state: "available", data: { poolKey, source: "curve", venue: "blast_curve", interval: "15m", migration: null, candles },
          provenance: { source: "blast-infra", network: "localnet", deployment: "fixture", checkpoint: 1, timestampMs: at, observedAt: at, lagMs: 0 } }, venue: null, migration: null }}
        controls={controls} request={chartRequest(controls, at + 80 * 900_000)} hidden={[]} pending={false}
        onControls={change} onToggle={() => {}} onRefresh={refresh} />
    </CoinPageRanges></ChartTouchInspection>
  </AppRouterContext>));
  await act(frames);
  const host = container.querySelector<HTMLElement>("[data-kline-plot]")!;
  const chart = init(host)!;
  const plot = chart.getDom("candle_pane", "main")!;
  return { container, chart, plot, change, refresh, inspect };
}

test("choosing the active interval before moving the plot stops later automatic interval changes", async t => {
  const { container, change, refresh, inspect } = await chartPage(t);
  const control = container.querySelector<HTMLButtonElement>('[aria-label="Candle interval"] button[aria-checked="true"]')!;
  assert.equal(inspect.mock.callCount(), 0);
  await act(async () => { control.click(); await frames(); });
  assert.equal(inspect.mock.callCount(), 1);
  assert.equal(change.mock.callCount(), 0);
  assert.equal(refresh.mock.callCount(), 0);
});

for (const button of ["range", "interval"]) test(`pressing the active ${button} resets the mounted chart without a request or navigation`, async t => {
  const { container, chart, plot, change, refresh } = await chartPage(t);
  const control = container.querySelector<HTMLButtonElement>(button === "range"
    ? '[data-return-window][aria-pressed="true"]' : '[aria-label="Candle interval"] button[aria-checked="true"]')!;
  assert.ok(control);
  const view = () => [chart.getBarSpace().bar, chart.getVisibleRange(), chart.getYAxes(pane)[0]!.getRange()];
  const url = window.location.href;
  const initial = view();
  await zoom(plot, -100);
  await drag(plot, 70, 40);
  assert.notDeepEqual(view(), initial);
  await act(async () => { control.focus(); control.click(); await frames(); });
  assert.equal(change.mock.callCount(), 0);
  assert.equal(refresh.mock.callCount(), 0);
  assert.equal(window.location.href, url);
  assert.ok(document.activeElement === control);
  assert.ok(container.contains(plot));
  assert.deepEqual(view(), initial);
});

test("phone opening, one-finger pan, pinch and hold keep the original coordinates and candle", async t => {
  const media = window.matchMedia;
  t.mock.method(window, "matchMedia", (query: string) => ({ ...media(query), matches: query.includes("coarse") || query.includes("760px") }));
  const { chart, plot, host, point } = await candles(t, true);
  const height = chart.getSize("candle_pane", "main")!.height;
  t.mock.method(plot, "getBoundingClientRect", () => ({ top: 0, left: 0, height }));
  const touch = (type: string, ...positions: [number, number][]) => {
    const changedTouches = positions.map(([clientX, clientY], identifier) => ({ clientX, clientY, pageX: clientX, pageY: clientY, target: plot, identifier }));
    const touches = type === "touchend" ? [] : changedTouches;
    plot.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { touches, targetTouches: touches, changedTouches }));
  };
  const snapshot = () => [point().x, point().y, chart.getBarSpace().bar, chart.getYAxes(pane)[0]!.getRange().range];
  const start = snapshot();
  await act(async () => {
    // A deliberate drag, slow enough that KLineCharts does not fling on release.
    const clock = t.mock.method(performance, "now", () => 1000);
    touch("touchstart", [100, 90]);
    touch("touchmove", [140, 90]);
    clock.mock.mockImplementation(() => 1220);
    touch("touchend", [140, 90]);
    clock.mock.restore();
    await frames();
  });
  const moved = snapshot();
  await act(async () => {
    touch("touchstart", [100, 40], [300, 140]);
    touch("touchmove", [50, 20], [350, 160]);
    touch("touchend", [50, 20], [350, 160]);
    await frames();
  });
  const pinched = snapshot();
  await act(async () => { touch("touchstart", [220, 95]); });
  const held = await waitFor(() => host.parentElement?.querySelector("time")?.dateTime, "held candle readout");
  await act(async () => { touch("touchend", [220, 95]); await frames(); });
  assert.deepEqual(start, [406, 179, 6.5125, 11345.454545454546]);
  assert.deepEqual(moved, [446, 179, 6.5125, 11345.454545454546]);
  assert.deepEqual(pinched, [569, 215, 9.76875, 8103.896103896104]);
  assert.equal(held, "2026-11-18T17:15:00.000Z");
});

test("KLine's keyboard and time axis respect the same zoom limit", async t => {
  const { chart, host } = await candles(t);
  const space = chart.getBarSpace().bar;
  const time = chart.getDom("x_axis_pane", "main")!;
  await drag(time, 90, 0, 200, 250);
  assert.equal(chart.getBarSpace().bar, space);
  await act(async () => {
    host.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, code: "Minus", key: "_", shiftKey: true }));
    await frames();
  });
  assert.equal(chart.getBarSpace().bar, space);
});

test("TradingView's time axis respects the same zoom limit", async t => {
  const { chart, plot } = await tradingView(t, true);
  const time = plot.closest("table")!.querySelector<HTMLElement>("tr:last-child td:nth-child(2) canvas:last-child")!;
  const space = chart.timeScale().options().barSpacing;
  await drag(time, 90, 0, 200, 250);
  assert.equal(chart.timeScale().options().barSpacing, space);
});

test("TradingView anchors the newest pool candle after migration even with empty time slots after it", async t => {
  const { chart: first, data, show, handle } = await tradingView(t, false);
  const source = (points: typeof data): ChartSeries => ({
    type: "Candlestick",
    data: points.map(({ time, value }) => ({ time, open: value + 1, high: value + 2, low: value, close: value })),
  });
  await show([source(data.slice(0, 30)), source(data.slice(30, 50))], data.map(({ time }) => time * 1000));
  await act(async () => { await waitFor(() => handle().chart !== first, "pool chart"); await frames(); });
  const { chart, series } = handle();
  const scale = chart.timeScale();
  await act(async () => { scale.setVisibleLogicalRange({ from: 25, to: 52 }); await frames(); });
  const axis = chart.panes()[0]!.getHTMLElement()!.querySelector<HTMLElement>("td:last-child canvas:last-child")!;
  const y = () => Number(series[1]!.priceToCoordinate(49));
  const before = y();
  const span = () => chart.priceScale("right").getVisibleRange()!;
  const initial = span();
  await drag(axis, 0, -100, scale.width() + 5, 5);
  assert.ok(span().to - span().from < initial.to - initial.from);
  assert.ok(Math.abs(y() - before) <= 1, `last pool candle moved from ${before} to ${y()}`);
});

test("KLine holds the price now when the last candle closed at a different dollar rate", async t => {
  const { chart, axis, point, show } = await candles(t);
  await show(80, false, "1.2");
  assert.equal(chart.getDataList().at(-1)!.close, 1260);
  assert.equal(chart.getOverlays({ name: "blastPriceNow" })[0]!.points[0]!.value, 1050);
  const before = point().y;
  const span = () => chart.getYAxes(pane)[0]!.getRange().range;
  const initial = span();
  await drag(axis, 0, -80, 560, 5);
  assert.ok(span() < initial);
  assert.ok(Math.abs(point().y - before) <= 1);
});

for (const live of [true, false]) test(`TradingView liveViewport=${live} keeps a young coin's opening spacing`, async t => {
  const { chart, plot } = await tradingView(t, live, 3);
  const space = () => chart.timeScale().options().barSpacing;
  const initial = space();
  await zoom(plot, -100);
  assert.ok(space() > initial);
  await zoom(plot, 1000, 5);
  assert.ok(Math.abs(space() - initial) < .001, `from ${initial} to ${space()}`);
});
