import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { candleBucketStart, candleIntervalMs, type CandleInterval } from "@blast/core/modules/launchpad-contract/venue-history.ts";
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

async function candles(t: TestContext, peak = false, size = 80, {
  memeDecimals = 9, automatic = true, high, named = true, interval = "15m",
}: { memeDecimals?: number | null; automatic?: boolean; high?: string; named?: boolean; interval?: CandleInterval } = {}) {
  const { AutomaticChartRange, CoinPageRanges } = await import("./kline/chart-coin.ts");
  const { ChartTouchInspection, useChartInspection } = await import("./kline/chart-inspection.ts");
  let inspected: ReturnType<typeof useChartInspection>["inspectedRef"];
  function Page({ children }: { children: React.ReactNode }) {
    const { gestures, inspectTouch, inspectedRef } = useChartInspection();
    inspected = inspectedRef;
    return <div {...gestures}><ChartTouchInspection value={inspectTouch}>{children}</ChartTouchInspection></div>;
  }
  const { KeyLevels, NameChartHigh } = await import("./kline/key-levels.ts");
  const { ChartMarketCapSupply } = await import("../launchpad/chart/chart-market-cap.ts");
  const { container, root } = mount(t);
  const show = async (count: number, corrected = false, volumeUsd?: string, start = 0) => {
    const sources: DrawnSeries[] = [{ source: "venue", page: {
      poolKey: "cetus:0x1", source: "venue", venue: "cetus", interval, migration: null,
      candles: Array.from({ length: count }, (_, i) => ({
        bucketStart: candleBucketStart(interval, 1_795_000_500_000) + (start + i) * candleIntervalMs(interval), open: "1010", close: "1050", low: "1000",
        high: peak && i === 4 ? "5800" : corrected && i === 9 ? "1065" : "1060", volumeQuote: 1_000_000_000n, volumeUsd, trades: 1,
      })),
    } }];
    await act(async () => root.render(<Page><NameChartHigh value={named}><KeyLevels value={high ? [{ id: "ath", price: high }] : []}><AutomaticChartRange value={automatic}><CoinPageRanges value={{}}><ChartMarketCapSupply value={{ atoms: 1n, decimals: 0 }}>
      <KLineCoinChart sources={sources} interval={interval} memeDecimals={memeDecimals} quoteDecimals={9} quoteUsd={memeDecimals === null ? null : "1"} marketCap={memeDecimals !== null}
        quoteSymbol="SUI" latestAvailable label="test" traders={false} />
    </ChartMarketCapSupply></CoinPageRanges></AutomaticChartRange></KeyLevels></NameChartHigh></Page>));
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

for (const reload of [false, true]) test(`one pixel after a mid-drag ${reload ? "reload" : "new bar"} moves one pixel`, async t => {
  const { plot, point, show, chart } = await candles(t);
  const start = point().x;
  await act(async () => {
    mouse(plot, "mousedown", 200, 80);
    for (let x = 199; x >= 175; x--) mouse(plot, "mousemove", x, 80);
  });
  assert.equal(point().x, start - 25);
  await show(81, reload);
  const placed = point().x;
  assert.ok(Math.abs(placed - start + 25) <= 1);
  let crosshairX: number | undefined;
  chart.subscribeAction("onCrosshairChange", point => { crosshairX = (point as { x: number }).x; });
  await act(async () => {
    mouse(plot, "mousemove", 174, 80);
    assert.equal(crosshairX, 174);
    mouse(plot, "mouseup", 174, 80);
  });
  assert.equal(point().x - placed, -1);
});

test("dragging outside the plot and back keeps both axes together", async t => {
  const { plot, point, chart } = await candles(t);
  const start = point();
  await act(async () => {
    mouse(plot, "mousedown", 20, 100);
    mouse(plot, "mousemove", 10, 110);
    // A control outside the chart can stop bubbling. The drag still owns the return trip.
    document.body.addEventListener("mousemove", event => event.stopPropagation(), { once: true });
    mouse(document.body, "mousemove", -10, 130);
    await frames();
  });
  assert.deepEqual(point(), { x: start.x - 30, y: start.y + 30 });
  assert.equal(chart.isScrollEnabled(), true);
  await act(async () => {
    mouse(plot, "mousemove", 15, 105);
    mouse(plot, "mouseup", 15, 105);
    await frames();
  });
  assert.deepEqual(point(), { x: start.x - 5, y: start.y + 5 });
});

for (const released of [false, true]) test(released ? "a missed mouseup ends both plot drags" : "blur keeps a held plot drag moving one pixel at a time", async t => {
  const { plot, point } = await candles(t);
  await act(async () => {
    mouse(plot, "mousedown", 200, 80);
    mouse(plot, "mousemove", 180, 80);
    mouse(plot, "mousemove", 170, 80);
    const placed = point();
    if (released) {
      for (const clientX of [160, 150]) {
        plot.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX, clientY: 90, buttons: 0 }));
      }
      assert.deepEqual(point(), placed);
    } else {
      window.dispatchEvent(new Event("blur"));
      mouse(plot, "mousemove", 169, 80);
      assert.equal(point().x - placed.x, -1);
    }
    mouse(plot, "mouseup", 169, 80);
  });
});

test("releasing a second mouse button keeps the left drag active", async t => {
  const { plot, point } = await candles(t);
  const start = point();
  await act(async () => {
    mouse(plot, "mousedown", 200, 80);
    mouse(plot, "mousemove", 200, 90);
    plot.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 2, buttons: 1 }));
    mouse(plot, "mousemove", 200, 110);
    mouse(plot, "mouseup", 200, 110);
    await frames();
  });
  assert.equal(point().y - start.y, 30);
});

test("a sideways KLine drag takes the prices along once it turns, without a jump", async t => {
  const { plot, point, chart } = await candles(t);
  const start = point(), range = () => chart.getYAxes(pane)[0]!.getRange();
  const automatic = range();
  await act(async () => {
    mouse(plot, "mousedown", 200, 80);
    mouse(plot, "mousemove", 190, 80);
    mouse(plot, "mousemove", 150, 100);
    mouse(plot, "mousemove", 140, 60);
    await frames();
  });
  // 20 px either way is a wobble.
  await act(async () => { mouse(plot, "mousemove", 140, 95); await frames(); });
  assert.deepEqual([range().from, range().to], [automatic.from, automatic.to]);
  await act(async () => { mouse(plot, "mousemove", 140, 104); await frames(); });
  assert.ok(Math.abs(point().y - start.y) <= 1, "no jump at the turn");
  await act(async () => { mouse(plot, "mousemove", 140, 144); mouse(plot, "mouseup", 140, 144); await frames(); });
  assert.ok(Math.abs(point().y - start.y - 40) <= 1, `prices moved ${point().y - start.y}px`);
  assert.ok(Math.abs(point().x - start.x + 60) <= 1);
});

test("a turn moves prices from the scale on screen, not the one at the press", async t => {
  const { plot, chart } = await candles(t, true, 80, { automatic: false });
  const axis = () => chart.getYAxes(pane)[0]!;
  const before = axis().getRange().to;
  await act(async () => {
    mouse(plot, "mousedown", 510, 80);
    for (let x = 500; x >= 110; x -= 10) mouse(plot, "mousemove", x, 80);
    await frames();
  });
  assert.notEqual(axis().getRange().to, before, "the peak scrolled out");
  const y = () => axis().convertToPixel(1050);
  const placed = y();
  await act(async () => { mouse(plot, "mousemove", 110, 104); await frames(); });
  assert.ok(Math.abs(y() - placed) <= 1, `jumped ${y() - placed}px`);
  await act(async () => { mouse(plot, "mousemove", 110, 114); mouse(plot, "mouseup", 110, 114); await frames(); });
  assert.ok(Math.abs(y() - placed - 10) <= 1, `moved ${y() - placed}px`);
});

for (const library of ["KLine", "TradingView"]) for (const how of ["blur", "a missed mouseup"]) test(`${how} ends a held ${library} time axis`, async t => {
  let node: HTMLElement, spacing: () => number;
  if (library === "KLine") {
    const { chart } = await candles(t);
    node = chart.getDom("x_axis_pane", "main")!;
    spacing = () => chart.getBarSpace().bar;
  } else {
    const { chart, plot } = await tradingView(t, true);
    node = plot.closest("table")!.querySelector<HTMLElement>("tr:last-child td:nth-child(2) canvas:last-child")!;
    spacing = () => { const { from, to } = chart.timeScale().getVisibleLogicalRange()!; return to - from; };
  }
  const opened = spacing();
  await act(async () => {
    mouse(node, "mousedown", 200, 250);
    // TradingView applies the press's spacing limit on the next frame.
    await frames();
    for (const x of [190, 170, 150]) mouse(node, "mousemove", x, 250);
    await frames();
  });
  const held = spacing();
  assert.notEqual(held, opened, "the axis stretches time");
  await act(async () => {
    if (how === "blur") window.dispatchEvent(new Event("blur"));
    for (const clientX of [120, 60]) node.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX, clientY: 250, buttons: 0 }));
    await frames();
  });
  assert.equal(spacing(), held);
});

test("a pen can drag prices", async t => {
  const { plot, point } = await candles(t);
  const start = point();
  plot.dispatchEvent(Object.assign(new Event("pointerdown", { bubbles: true }), { pointerType: "pen" }));
  await drag(plot, 0, 20);
  assert.equal(point().y - start.y, 20);
});

test("a mouse wheel on a touch-first chart records inspection", async t => {
  const media = window.matchMedia;
  t.mock.method(window, "matchMedia", (query: string) => ({ ...media(query), matches: query.includes("coarse") }));
  const { plot, inspected } = await candles(t);
  await zoom(plot, -100);
  assert.equal(inspected(), true);
});

test("KLine price scaling alone keeps following new bars", async t => {
  const { chart, axis, show } = await candles(t);
  await drag(axis, 0, -50, 560);
  await show(90);
  assert.equal(chart.getVisibleRange().to, 90);
  await act(async () => { mouse(axis, "dblclick", 560, 100); await frames(); });
  await show(100);
  assert.equal(chart.getVisibleRange().to, 100);
});

test("KLine anchors the grabbed price when the last price is vertically outside", async t => {
  const { plot, axis, chart, point } = await candles(t);
  await drag(plot, 0, -200);
  assert.ok(point().y < 0);
  const scale = () => chart.getYAxes(pane)[0]!;
  const price = scale().convertFromPixel(80);
  await drag(axis, 0, -70, 560, 80);
  assert.ok(Math.abs(scale().convertToPixel(price) - 80) <= 1, String(scale().convertToPixel(price)));
});

test("KLine fits corrections arriving with additional bars", async t => {
  const { chart, show } = await candles(t);
  await show(92, true);
  assert.equal(chart.getVisibleRange().to, 92);
});

test("overlapping Shift-minus presses restore the native zoom limit", async t => {
  const { host, chart } = await candles(t);
  const min = chart.getLayoutOptions().barSpaceLimit.min;
  await act(async () => {
    for (let i = 0; i < 2; i++) host.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, shiftKey: true, code: "Minus" }));
    await frames();
  });
  assert.equal(chart.getLayoutOptions().barSpaceLimit.min, min);
});

test("a stopped shortcut never leaves the native zoom limit raised", async t => {
  const { host, chart } = await candles(t);
  const min = chart.getLayoutOptions().barSpaceLimit.min;
  host.addEventListener("keydown", event => event.stopPropagation(), { once: true });
  await act(async () => {
    host.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, shiftKey: true, code: "Minus" }));
    await frames();
  });
  assert.equal(chart.getLayoutOptions().barSpaceLimit.min, min);
});

test("KLine wheel stops at the maximum spacing", async t => {
  const { chart, plot } = await candles(t, false, 8);
  await zoom(plot, -120);
  assert.equal(chart.getBarSpace().bar, chart.getLayoutOptions().barSpaceLimit.max);
});

for (const upper of [true, false]) test(`KLine wheel reaches the ${upper ? "upper" : "lower"} spacing limit despite rounding`, async t => {
  const { chart, plot } = await candles(t, false, upper ? 80 : 6000);
  const { min, max } = chart.getLayoutOptions().barSpaceLimit;
  const limit = upper ? max : min;
  const starts = upper ? [37.65, 39, 44, 49.98] : [.1038, .105, .12];
  const stopped = [];
  for (const start of starts) {
    await act(async () => chart.setBarSpace(start));
    assert.equal(chart.getBarSpace().bar, start);
    await zoom(plot, upper ? -500 : 500);
    stopped.push(chart.getBarSpace().bar);
  }
  assert.ok(stopped.every(space => Math.abs(space - limit) < 1e-9), `expected ${limit}, got ${stopped}`);
});

test("a wheel at maximum spacing does not count as navigation", async t => {
  const { chart, plot, inspected } = await candles(t);
  await act(async () => chart.setBarSpace(chart.getLayoutOptions().barSpaceLimit.max));
  await zoom(plot, -120);
  assert.equal(inspected(), false);
});

for (const code of ["ArrowLeft", "ArrowRight", "Equal", "Minus", "time axis"]) test(`KLine holds time after ${code}`, async t => {
  const { chart, host, point, show } = await candles(t);
  const time = chart.getDom("x_axis_pane", "main")!;
  await act(async () => {
    if (code === "Minus") chart.setBarSpace(10);
    // Keep the newest candle visible after navigation in either direction.
    chart.setOffsetRightDistance(100);
    chart.scrollToRealTime();
  });
  const before = point().x;
  if (code === "time axis") await drag(time, -40, 0, 200, 250);
  else await act(async () => {
    host.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, shiftKey: true, code }));
    await frames();
  });
  const placed = point().x;
  assert.notEqual(placed, before, "navigation changed time");
  await show(81);
  assert.ok(Math.abs(point().x - placed) <= 1, `bar moved from ${placed} to ${point().x}`);
});

async function historyPane(t: TestContext, start = 0, end = 80) {
  const { ChartIndicators } = await import("./kline/chart-coin.ts");
  const { container, root } = mount(t);
  const show = async (start: number, end: number, marketCap = true) => {
    const sources: DrawnSeries[] = [{ source: "venue", page: {
      poolKey: "cetus:0x1", source: "venue", venue: "cetus", interval: "15m", migration: null,
      candles: Array.from({ length: end - start }, (_, i) => ({
        bucketStart: 1_795_000_500_000 + (i + start) * 900_000, open: "1010", close: "1050", low: "1000",
        high: "1060", volumeQuote: 1_000_000_000n, trades: 1,
      })),
    } }];
    await act(async () => root.render(<ChartIndicators value={["RSI"]}>
      <KLineCoinChart sources={sources} interval="15m" memeDecimals={9} quoteDecimals={9} quoteUsd="1" marketCap={marketCap}
        quoteSymbol="SUI" latestAvailable label="test" traders={false} />
    </ChartIndicators>));
    await act(frames);
  };
  await show(start, end);
  const chart = init(container.querySelector<HTMLElement>("[data-kline-plot]")!)!;
  return { chart, show };
}

test("eight bars refit when sixty older bars arrive", async t => {
  const { show, chart } = await historyPane(t, 60, 68);
  assert.equal(chart.getDataList().length, 8);
  await show(0, 68);
  assert.equal(chart.getVisibleRange().from, 0);
  assert.equal(chart.getVisibleRange().to, 68);
});

for (const id of ["pane_VOL", "pane_RSI"]) test(`one pixel after a new bar during a ${id} drag moves time only one pixel`, async t => {
  const { chart, show } = await historyPane(t);
  const target = chart.getDom(id, "main")!;
  const y = chart.getSize(id, "main")!.top + 8;
  const point = () => chart.convertToPixel({ dataIndex: 50, value: 1050 }, pane) as { x: number; y: number };
  const start = point();
  await act(async () => {
    mouse(target, "mousedown", 200, y);
    mouse(target, "mousemove", 182, y);
  });
  assert.equal(point().x, start.x - 18);
  await show(0, 81);
  const placed = point();
  assert.ok(Math.abs(placed.x - start.x + 18) <= 1);
  await act(async () => {
    const current = chart.getDom(id, "main")!;
    mouse(current, "mousemove", 181, y);
    mouse(current, "mouseup", 181, y);
  });
  assert.equal(point().x - placed.x, -1);
  assert.equal(point().y, placed.y);
  await drag(chart.getDom(id, "main")!, 0, 15, 181, y);
  assert.equal(point().y, placed.y);
});

for (const id of ["pane_VOL", "pane_RSI"]) test(`KLine holds time after dragging ${id}`, async t => {
  const { chart, show } = await historyPane(t);
  const x = () => (chart.convertToPixel({ dataIndex: 50 }, pane) as { x: number }).x;
  const before = x();
  await drag(chart.getDom(id, "main")!, -18, 0, 200, chart.getSize(id, "main")!.top + 8);
  const placed = x();
  assert.equal(placed, before - 18);
  await show(0, 81);
  assert.ok(Math.abs(x() - placed) <= 1, `bar moved from ${placed} to ${x()}`);
});

test("reset measures the price gutter after switching from market cap", async t => {
  const { chart, show } = await historyPane(t);
  const { chartBarFit } = await import("./kline/kline-model.ts");
  await show(0, 80, false);
  const plot = chart.getDom("candle_pane", "main")!;
  const width = chart.getSize("candle_pane", "yAxis")!.width;
  await zoom(plot, 120, 4);
  // A wheel step multiplies the old spacing by a floating-point ratio.
  assert.ok(Math.abs(chart.getBarSpace().bar - chartBarFit(609, Math.max(48, width), 80).space) < 1e-12);
  await act(async () => { mouse(plot, "dblclick", 200, 80); await frames(); });
  assert.notEqual(width, 64);
  assert.equal(chart.getBarSpace().bar, chartBarFit(609, Math.max(48, width), 80).space);
});

for (const overlay of ["Whale", "last trade"]) test(`wheel and pinch over the ${overlay} use the plot rules`, async t => {
  Object.defineProperty(window, "GestureEvent", { configurable: true, value: Event });
  Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, value: 0 });
  t.after(() => { Reflect.deleteProperty(window, "GestureEvent"); Reflect.deleteProperty(navigator, "maxTouchPoints"); });
  const { ChartLevels } = await import("./kline/chart-coin.ts");
  const { ChartTradeContext } = await import("../launchpad/chart/chart-trade-context.ts");
  const { container, root } = mount(t);
  const at = 1_795_000_500_000;
  const trade = { cursor: "10:0:1:0", timestampMs: at + 59 * 900_000, side: "buy", quoteAmount: 1_000_000_000n } as const;
  const sources: DrawnSeries[] = [{ source: "venue", page: {
    poolKey: "cetus:0x1", source: "venue", venue: "cetus", interval: "15m", migration: null,
    candles: Array.from({ length: 60 }, (_, i) => ({
      bucketStart: at + i * 900_000, open: "1010", close: "1050", low: "1000", high: "1060", volumeQuote: 1_000_000_000n, trades: 1,
    })),
  } }];
  await act(async () => root.render(<ChartTradeContext value={{ trade, poolKey: null, receivedAt: null, decimals: 9, symbol: "SUI", placement: "candle" }}>
    <ChartLevels value={[{ side: "buy", count: 1, value: 1050, label: "", group: "Whale", marks: [{ timestampMs: at + 30 * 900_000, value: 1050, usd: 5000 }] }]}>
      <KLineCoinChart sources={sources} interval="15m" memeDecimals={9} quoteDecimals={9} quoteUsd="1"
        quoteSymbol="SUI" latestAvailable label="test" traders={false} />
    </ChartLevels>
  </ChartTradeContext>));
  await act(frames);
  const chart = init(container.querySelector<HTMLElement>("[data-kline-plot]")!)!;
  const target = container.querySelector<HTMLElement>(overlay === "Whale" ? '[aria-label^="Whale · Buy"]' : '[data-chart-last-trade="candle"]')!;
  assert.ok(target);
  const before = chart.getBarSpace().bar;
  await zoom(target, -100);
  assert.ok(chart.getBarSpace().bar > before, `spacing stayed at ${before}`);
  const wheel = new dom.window.WheelEvent("wheel", { bubbles: true, cancelable: true, deltaX: 20 });
  await act(async () => { target.dispatchEvent(wheel); });
  assert.equal(wheel.defaultPrevented, true);
  const spaced = chart.getBarSpace().bar;
  await act(async () => {
    for (const scale of [1, 1.2]) {
      const event = Object.assign(new Event(scale === 1 ? "gesturestart" : "gesturechange", { bubbles: true, cancelable: true }), { scale, clientX: 240 });
      target.dispatchEvent(event);
      assert.equal(event.defaultPrevented, true);
    }
  });
  assert.ok(Math.abs(chart.getBarSpace().bar / spaced - 1.2) < .001);
});

test("a plain wheel zooms from the latest bar without a prior hover, and one that starts at full fit scrolls the page", async t => {
  const { chart, plot, host, inspected } = await candles(t);
  const space = () => chart.getBarSpace().bar;
  const last = () => (chart.convertToPixel({ dataIndex: 79 }, pane) as { x: number }).x;
  const start = space(), right = last();
  const wheel = async (target: HTMLElement, deltaY: number) => {
    const event = new dom.window.WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: 50, deltaX: 4, deltaY });
    await act(async () => { target.dispatchEvent(event); });
    return event.defaultPrevented;
  };
  const control = host.parentElement!.appendChild(document.createElement("button"));
  assert.equal(await wheel(control, -120), false, "other controls leave scrolling to the page");
  assert.equal(await wheel(plot, 120), false, "nothing further out: the page scrolls");
  assert.equal(space(), start);
  assert.equal(inspected(), false, "a wheel at the limit leaves automatic history selection alone");
  assert.equal(await wheel(plot, -120), true);
  assert.ok(space() > start);
  assert.ok(Math.abs(last() - right) <= 1);
  assert.equal(inspected(), true);
  control.dataset.chartLegend = "";
  assert.equal(await wheel(control, 120), true, "scrolling over the legend zooms the same plot");
  assert.ok(Math.abs(space() - start) < .001);
  assert.equal(await wheel(plot, 120), true, "the rest of the turn that reached the end stays with the chart");
});

/** The time of the bar being inspected, in the row above the plot. With none inspected that row shows the newest bar. */
const inspectedTime = (host: HTMLElement) => host.closest("[data-kline-chart]")?.querySelector<HTMLTimeElement>("[data-kline-readout] time");

for (const interval of ["15m", "1s", "15s", "30s", "30m", "12h"] as const) test(`plain wheel at the latest bar keeps following through a history correction (${interval})`, async t => {
  let now = 1_795_000_500_000 + 79_000;
  if (interval === "1s") t.mock.method(Date, "now", () => now);
  const { chart, plot, show, host } = await candles(t, false, 80, { interval });
  const period = chart.getPeriod()!;
  assert.equal(`${period.span}${period.type[0]}`, interval);
  await zoom(plot, -110, 3, false);
  const x = (dataIndex: number) => (chart.convertToPixel({ dataIndex }, pane) as { x: number }).x;
  const right = x(79);
  const zoomed = chart.getBarSpace().bar;
  const start = interval === "1s" ? 4 : 0;
  now += 4_000;
  await show(84 - start, true, undefined, start);
  const latest = chart.getDataList().length - 1;
  const expected = candleBucketStart(interval, 1_795_000_500_000) + 83 * candleIntervalMs(interval);
  assert.equal(chart.getDataList()[latest]?.timestamp, expected);
  assert.equal(chart.getBarSpace().bar, zoomed);
  assert.ok(Math.abs(x(latest) - right) <= 1, `newest bar moved from ${right} to ${x(latest)}`);
  if (interval === "15s" || interval === "30s") {
    await act(async () => { host.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "End" })); });
    const time = inspectedTime(host)!;
    assert.equal(time.dateTime, new Date(expected).toISOString());
    assert.match(time.textContent ?? "", interval === "15s" ? /\d\d:\d\d:45/ : /\d\d:\d\d:30/);
  }
});

test("KLine plain wheel keeps following new bars until the reader pans into history", async t => {
  const { chart, plot, show } = await candles(t);
  await zoom(plot, -110, 3, false);
  const x = (dataIndex: number) => (chart.convertToPixel({ dataIndex }, pane) as { x: number }).x;
  const right = x(79);
  await show(81);
  assert.ok(Math.abs(x(80) - right) <= 1);
  await drag(plot, 180, 0);
  const end = chart.getVisibleRange().realTo;
  assert.ok(end < 80);
  await zoom(plot, -110, 1, false);
  assert.equal(chart.getVisibleRange().realTo, end);
  const placed = x(50);
  await show(82);
  assert.ok(Math.abs(x(50) - placed) <= 1);
});

test("sideways pans by pixels, modified wheel zooms at the pointer", async t => {
  const { chart, plot, point, inspected } = await candles(t);
  mouse(chart.getDom()!, "mouseenter", 200, 80);
  const wheel = async (init: WheelEventInit) => {
    const event = new dom.window.WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: point().x, ...init });
    await act(async () => { plot.dispatchEvent(event); });
    return event.defaultPrevented;
  };
  const space = () => chart.getBarSpace().bar;
  const start = space(), before = point();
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
  const time = () => inspectedTime(host)?.dateTime;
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

test("the desktop first view shows the recent move and signs the earlier peak, reachable by dragging", async t => {
  const { chart, plot } = await candles(t, true);
  const bars = chart.getDataList();
  assert.equal(bars.length, 80);
  assert.equal(bars[4]!.high, 5800);
  const y = (value: number) => (chart.convertToPixel({ value }, pane) as { y: number }).y;
  assert.ok(y(1010) - y(1050) >= 10, "recent candle bodies are readable");
  assert.ok(y(1050) > 0 && y(1050) < chart.getSize("candle_pane", "main")!.height);
  assert.ok(chart.getOverlays({ groupId: "key-levels" }).some(line => line.points[0]?.value === 5800));
  const line = chart.getOverlays({ groupId: "key-levels" }).find(item => item.points[0]?.value === 5800)!;
  const figures = [line.createPointFigures!({
    chart, overlay: line, coordinates: [{ x: 0, y: y(5800) }], bounding: chart.getSize("candle_pane", "main"), yAxis: chart.getYAxes(pane)[0],
  } as unknown as Parameters<NonNullable<typeof line.createPointFigures>>[0])].flat();
  assert.equal((figures.find(item => item.type === "text")?.attrs as { text: string }).text, "Chart high ↑");
  await drag(plot, 480, 1, 10);
  assert.ok(chart.getVisibleRange().realFrom <= 4 && y(5800) >= 0);
});

test("a viewer who switched the chart's high off sees no line for a peak out of view", async t => {
  const { chart } = await candles(t, true, 80, { named: false });
  assert.ok(chart.getVisibleRange().realFrom > 4);
  assert.deepEqual(chart.getOverlays({ groupId: "key-levels" }), []);
});

test("a coin page with the high switched off names no peak out of view", async t => {
  const lines = async () => {
    const { chart } = await chartPage(t, true);
    assert.ok(chart.getVisibleRange().realFrom > 4);
    return chart.getOverlays({ groupId: "key-levels" }).map(line => line.points[0]?.value);
  };
  t.after(() => window.localStorage.clear());
  assert.equal((await lines()).length, 1);
  window.localStorage.setItem("blast.coin-chart.key-ath", "hidden");
  assert.deepEqual(await lines(), []);
});

test("the earlier high is never lost while coin decimals are unavailable", async t => {
  const { chart } = await candles(t, true, 80, { memeDecimals: null });
  assert.ok(chart.getVisibleRange().realFrom > 4);
  assert.ok(chart.getOverlays({ groupId: "key-levels" }).some(line => line.points[0]?.value === 5800));
});

test("a chosen range shows the peak and the whole range on opening and reset", async t => {
  const { chart, plot } = await candles(t, true, 80, { automatic: false });
  const full = () => chart.getVisibleRange().realFrom <= 0 && chart.getYAxes(pane)[0]!.getRange().to >= 5800;
  assert.ok(full());
  await zoom(plot, -100, 4);
  await act(async () => { mouse(plot, "dblclick", 200, 80); await frames(); });
  assert.ok(full());
});

test("a double click leaves the automatic close-up for the whole range", async t => {
  const { chart, plot } = await candles(t, true);
  assert.ok(chart.getVisibleRange().realFrom > 4);
  await act(async () => { mouse(plot, "dblclick", 200, 80); await frames(); });
  assert.ok(chart.getVisibleRange().realFrom <= 0 && chart.getYAxes(pane)[0]!.getRange().to >= 5800);
  assert.equal(chart.getOverlays({ groupId: "key-levels" }).length, 0);
});

const everything = (chart: Awaited<ReturnType<typeof candles>>["chart"], top = 5800) =>
  chart.getVisibleRange().realFrom <= 0 && chart.getVisibleRange().realTo >= chart.getDataList().length && chart.getYAxes(pane)[0]!.getRange().to >= top;

for (const [size, automatic] of [[300, false], [2_000, false], [2_000, true]] as const) test(`${size} candles ${automatic ? "" : "of a chosen size "}open on the newest ones, and a double click shows them all`, async t => {
  const { chart, plot } = await candles(t, false, size, { automatic });
  const { realFrom, realTo } = chart.getVisibleRange();
  assert.ok(chart.getBarSpace().bar >= 5 && realTo >= size && realTo - realFrom < 130, JSON.stringify(chart.getVisibleRange()));
  await act(async () => { mouse(plot, "dblclick", 200, 80); await frames(); });
  assert.ok(everything(chart, 1060), JSON.stringify(chart.getVisibleRange()));
});

type PlotChart = Awaited<ReturnType<typeof candles>>["chart"];

test("a chart fitted before its price axis has a width still opens on its newest candle", async t => {
  const library = Object.getPrototypeOf((await candles(t)).chart) as PlotChart;
  let measured = false;
  const { getSize, setBarSpace } = library;
  t.mock.method(library, "getSize", function (this: PlotChart, ...[paneId, position]: Parameters<PlotChart["getSize"]>) {
    const size = getSize.call(this, paneId, position);
    return size && position === "yAxis" && !measured ? { ...size, width: 0 } : size;
  });
  // The library lays its axis out in a microtask after the bars are set.
  t.mock.method(library, "setBarSpace", function (this: PlotChart, space: number) {
    setBarSpace.call(this, space);
    queueMicrotask(() => { measured = true; });
  });
  const { chart } = await candles(t, true, 300, { automatic: false });
  assert.ok(measured);
  const newest = chart.convertToPixel({ dataIndex: 299 }, pane) as { x: number };
  assert.ok(newest.x > 0 && newest.x <= chart.getSize("candle_pane", "main")!.width - 12, `the newest at ${newest.x}`);
});

for (const phone of [false, true]) test(`the visible move fills at least 70% of the ${phone ? "phone's " : ""}price area`, async t => {
  if (phone) {
    const media = window.matchMedia;
    t.mock.method(window, "matchMedia", (query: string) => ({ ...media(query), matches: query.includes("coarse") || query.includes("760px") }));
  }
  const { chart } = await candles(t);
  const y = (value: number) => (chart.convertToPixel({ value }, pane) as { y: number }).y;
  const { height } = chart.getSize("candle_pane", "main")!;
  assert.ok((y(1000) - y(1060)) / height >= .69, `${y(1000) - y(1060)} of ${height} px`);
  assert.ok(y(1060) >= 12 && y(1000) <= height - 16, "and stays clear of both edges");
});

test("a double click shows a whole history whose candles are under a pixel each", async t => {
  const { chart, plot } = await candles(t, true, 2000, { automatic: false });
  await act(async () => { mouse(plot, "dblclick", 200, 80); await frames(); });
  assert.ok(chart.getBarSpace().bar < 1);
  assert.ok(everything(chart), JSON.stringify(chart.getVisibleRange()));
  assert.equal(chart.getOverlays({ groupId: "key-levels" }).length, 0);
  await zoom(plot, -100, 10);
  await zoom(plot, 120, 40);
  await drag(plot, 480, 1, 10);
  assert.ok(chart.getVisibleRange().realFrom <= 4, "zooming out reaches the launch again");
});

test("zooming out of an automatic close-up still reaches the whole history", async t => {
  const { chart, plot } = await candles(t, true);
  await zoom(plot, 120, 10);
  assert.equal(chart.getBarSpace().bar, 6.5125);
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

function sizedPlot(t: TestContext) {
  const { container, root } = mount(t);
  const Observer = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class implements ResizeObserver {
    constructor(private changed: ResizeObserverCallback) {}
    observe() { this.changed([], this); }
    unobserve() {}
    disconnect() {}
  };
  t.after(() => { globalThis.ResizeObserver = Observer; });
  return { container, root };
}

async function tradingView(t: TestContext, liveViewport: boolean, size = 60, coinInterval?: CandleInterval) {
  const { container, root } = sizedPlot(t);
  if (!liveViewport) container.dataset.poolPlot = "";
  const intervalMs = candleIntervalMs(coinInterval ?? "1m");
  const start = coinInterval ? candleBucketStart(coinInterval, 1_795_000_000_000) : 1_795_000_000_000;
  const data = Array.from({ length: size }, (_, i) => ({ time: chartTimestamp(start + i * intervalMs), value: i }));
  const series: ChartSeries[] = [{ type: "Line", data }];
  let handle: ChartHandle | undefined;
  const show = async (data: ChartSeries[], timeline?: number[]) => {
    await act(async () => root.render(<TradingViewChart livePool liveViewport={liveViewport} coinAxes={!!coinInterval} intervalMs={intervalMs} series={data} timeline={timeline} onReady={next => { handle = next; }} />));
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

for (const interval of ["15s", "30s", "30m", "12h"] as const) test(`TradingView separates ${interval} timestamps and zooms at the latest bar`, async t => {
  const step = candleIntervalMs(interval);
  const { chart, plot, data, show } = await tradingView(t, true, 80, interval);
  const scale = chart.timeScale();
  const { TickMarkType } = await import("lightweight-charts");
  const options: import("lightweight-charts").TimeScaleOptions = chart.options().timeScale;
  assert.equal(options.secondsVisible, interval.endsWith("s"));
  const tick = options.tickMarkFormatter!(chartTimestamp(Date.UTC(2026, 10, 26, 12)), TickMarkType.Time, "en-GB");
  assert.equal(tick, interval.endsWith("s") ? "12:00:00" : "12:00");
  const spacing = scale.options().barSpacing;
  await zoom(plot, -110, 3, false);
  assert.ok(scale.options().barSpacing > spacing);
  const right = scale.timeToCoordinate(data.at(-1)!.time)!;
  const next = chartTimestamp(candleBucketStart(interval, 1_795_000_000_000) + data.length * step);
  await show([{ type: "Line", data: [...data, { time: next, value: data.length }] }]);
  assert.ok(Math.abs(scale.timeToCoordinate(next)! - right) <= 1);
});

for (const live of [true, false]) test(`TradingView liveViewport=${live} steps from the current time after earlier bars arrive mid-drag`, async t => {
  const { plot, x, data, show } = await tradingView(t, live);
  await act(async () => {
    mouse(plot, "mousedown", 200, 80);
    mouse(plot, "mousemove", 180, 80);
    await frames();
  });
  const earlier = { time: chartTimestamp(1_795_000_000_000 - 60_000), value: 0 };
  await show([{ type: "Line", data: [earlier, ...data] }]);
  const placed = x();
  await act(async () => {
    mouse(plot, "mousemove", 179, 80);
    mouse(plot, "mouseup", 179, 80);
    await frames();
  });
  assert.ok(Math.abs(x() - placed + 1) < .01, `moved ${x() - placed}px`);
});

test("TradingView price scaling alone keeps following new bars", async t => {
  const { chart, data, show, prices } = await tradingView(t, true);
  const scale = chart.timeScale();
  const axis = chart.panes()[0]!.getHTMLElement()!.querySelector<HTMLElement>("td:last-child canvas:last-child")!;
  await drag(axis, 0, -50, scale.width() + 5);
  assert.equal(prices.options().autoScale, false);
  const next = chartTimestamp(1_795_003_600_000);
  const x = scale.timeToCoordinate(data.at(-1)!.time)!;
  await show([{ type: "Line", data: [...data, { time: next, value: 60 }] }]);
  assert.ok(Math.abs(scale.timeToCoordinate(next)! - x) <= 1, `last bar moved from ${x} to ${scale.timeToCoordinate(next)}`);
  assert.equal(scale.options().fixLeftEdge, true);
});

test("TradingView anchors the grabbed price when the last price is vertically outside", async t => {
  const { chart, plot, handle } = await tradingView(t, true);
  const axis = chart.panes()[0]!.getHTMLElement()!.querySelector<HTMLElement>("td:last-child canvas:last-child")!;
  const line = handle().series[0]!;
  await drag(plot, 0, -120);
  assert.ok(line.priceToCoordinate(59)! < 0);
  const grabbed = line.coordinateToPrice(80)!;
  await drag(axis, 0, -70, chart.timeScale().width() + 5, 80);
  assert.ok(Math.abs(line.priceToCoordinate(grabbed)! - 80) <= 1, String(line.priceToCoordinate(grabbed)));
});

for (const [direction, dx, dy] of [["vertical", 0, 30], ["shallow", 80, 20], ["diagonal", 80, 50]] as const) test(`Back to live restores prices and the left edge after a ${direction} drag`, async t => {
  const { chart, plot, prices, handle } = await tradingView(t, true);
  await drag(plot, dx, dy);
  assert.equal(prices.options().autoScale, direction === "shallow");
  const button = () => handle().host.parentElement!.querySelector("button");
  assert.equal(button()?.textContent, "Back to live");
  await act(async () => { button()!.click(); await frames(); });
  assert.deepEqual([prices.options().autoScale, chart.timeScale().options().fixLeftEdge], [true, true]);
  assert.equal(button(), null);
});

async function presale(t: TestContext) {
  const { SalePriceChartView } = await import("../presale-pages/SalePriceChart.tsx");
  const { createChart } = await import("lightweight-charts");
  const { container, root } = sizedPlot(t);
  // Observe the actual series created inside SalePricePlot, without replacing the renderer.
  const probe = createChart(document.createElement("div"), { width: 609, height: 260 });
  const calls = t.mock.method(Object.getPrototypeOf(probe) as typeof probe, "addSeries").mock;
  probe.remove();
  const line = () => calls.calls.at(-1)!.result!;
  const plot = () => container.querySelector<HTMLElement>("[data-tradingview-plot] td:nth-child(2) canvas:last-child")!;
  const onWindow = t.mock.fn();
  const show = async (window: "24h" | "launch", values = ["10", "20", "30"]) => {
    const history = {
      presale_id: "sale", coin_type: "coin", tier: "5m" as const, from_ms: 1_795_000_000_000,
      price_usd: values.at(-1)!, price_24h_usd: null, change_24h_bps: null, day_open_usd: null, day_open_ms: null,
      points: values.map((value, i) => [1_795_000_000_000 + i * 300_000, value] as const),
    };
    await act(async () => root.render(<SalePriceChartView embedded history={history} loading={false} onWindow={onWindow} trade={null} window={window} />));
    await act(async () => { await waitFor(plot, "presale plot"); await frames(); });
  };
  await show("launch");
  return { container, plot, show, line, onWindow };
}

test("a presale drag steps from the current price range after a new high", async t => {
  const { show, line, plot } = await presale(t);
  await act(async () => {
    mouse(plot(), "mousedown", 200, 80);
    mouse(plot(), "mousemove", 200, 100);
    await frames();
  });
  await show("launch", ["10", "20", "30", "50"]);
  const y = () => line().priceToCoordinate(25)!; // $20 in the new $10–$50 range
  const placed = y();
  await act(async () => {
    mouse(plot(), "mousemove", 200, 101);
    mouse(plot(), "mouseup", 200, 101);
    await frames();
  });
  assert.ok(Math.abs(y() - placed - 1) < .01, `moved ${y() - placed}px`);
});

test("a held presale price axis steps from the current range after a new high", async t => {
  const { container, show, line } = await presale(t);
  const axis = () => container.querySelector<HTMLElement>("[data-tradingview-plot] td:last-child canvas:last-child")!;
  await act(async () => {
    mouse(axis(), "mousedown", 600, 80);
    mouse(axis(), "mousemove", 600, 100);
    await frames();
  });
  await show("launch", ["10", "20", "30", "50"]);
  const y = () => [10, 20, 30].map(price => Number(line().priceToCoordinate((price - 10) * 2.5)));
  const placed = y();
  await act(async () => {
    mouse(axis(), "mousemove", 600, 101);
    mouse(axis(), "mouseup", 600, 101);
    await frames();
  });
  assert.ok(y().every((now, i) => Math.abs(now - placed[i]!) <= 1), `from ${placed} to ${y()}`);
  assert.notDeepEqual(y(), placed);
});

for (const live of [true, false]) test(`TradingView liveViewport=${live} stays put when zoomed in to its last two bars`, async t => {
  const { chart, plot, x } = await tradingView(t, live);
  await zoom(plot, -100, 60);
  const range = () => chart.timeScale().getVisibleLogicalRange()!;
  const { from, to } = range(), placed = x();
  await zoom(plot, -100, 5);
  assert.ok(Math.abs(range().from - from) < .001 && Math.abs(range().to - to) < .001, `${from}–${to} became ${range().from}–${range().to}`);
  assert.ok(Math.abs(x() - placed) < 1);
  await zoom(plot, 100);
  assert.ok(range().to - range().from > to - from, "zooms out again");
});

test("a sideways TradingView drag takes the prices along once it turns, without a jump", async t => {
  const { plot, y, x, prices } = await tradingView(t, false);
  const top = y(), left = x();
  await act(async () => {
    mouse(plot, "mousedown", 200, 80);
    mouse(plot, "mousemove", 190, 80);
    mouse(plot, "mousemove", 170, 100);
    await frames();
  });
  assert.equal(prices.options().autoScale, true, "a wobble");
  await act(async () => { mouse(plot, "mousemove", 170, 104); await frames(); });
  const turned = y();
  await act(async () => { mouse(plot, "mousemove", 170, 144); mouse(plot, "mouseup", 170, 144); await frames(); });
  assert.equal(prices.options().autoScale, false);
  assert.ok(Math.abs(y() - turned - 40) <= 1, `moved ${y() - turned}px from ${top}`);
  assert.ok(Math.abs(x() - left + 30) <= 1);
});

test("a new presale high or low keeps a manually placed price still", async t => {
  const { show, line, plot } = await presale(t);
  await drag(plot(), 0, 30);
  const y = line().priceToCoordinate(50)!; // 20 between 10 and 30
  await show("launch", ["10", "20", "30", "50"]);
  assert.ok(Math.abs(line().priceToCoordinate(25)! - y) <= 1, `20 moved from ${y} to ${line().priceToCoordinate(25)}`);
  await show("launch", ["10", "20", "30", "50", "0"]);
  assert.ok(Math.abs(line().priceToCoordinate(40)! - y) <= 1);
});

for (const active of [false, true]) test(`${active ? "repeating" : "switching"} a presale range restores both scales`, async t => {
  const { container, plot, line, show, onWindow } = await presale(t);
  await drag(plot(), 50, 30);
  assert.equal(line().priceScale().options().autoScale, false);
  if (active) {
    const selected = container.querySelector<HTMLButtonElement>('[aria-label="Chart range"] [aria-checked="true"]')!;
    await act(async () => { selected.click(); await frames(); });
    assert.equal(onWindow.mock.callCount(), 0);
  } else await show("24h");
  assert.equal(line().priceScale().options().autoScale, true);
  assert.doesNotMatch(container.textContent!, /Back to live/);
});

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

test("a pool wallet marker passes the wheel to its chart while other controls leave it to the page", async t => {
  const { chart, plot } = await tradingView(t, false);
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { WalletChartMarkers } = await import("./WalletChartMarkers.tsx");
  const { walletMarkerBadges } = await import("./wallet-markers.ts");
  const badges = walletMarkerBadges([{
    key: "buy", side: "buy", time: chartTimestamp(60_000), count: 1, labels: ["whale"], wallets: new Map([["0x1", 60_000]]),
  }], 280, 140, 16, () => ({ x: 150, y: 65 }));
  const layer = plot.closest("[data-pool-plot]")!.appendChild(document.createElement("div"));
  const root = createRoot(layer);
  t.after(async () => { await act(async () => root.unmount()); });
  await act(async () => root.render(<AppRouterContext value={{} as never}><WalletChartMarkers badges={badges} /></AppRouterContext>));
  const before = chart.timeScale().getVisibleLogicalRange()!;
  const wheel = new dom.window.WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -110 });
  assert.equal(layer.dispatchEvent(wheel), true);
  await zoom(layer.querySelector("button")!, -110, 1, false);
  assert.ok(chart.timeScale().getVisibleLogicalRange()!.from > before.from);
});

test("TradingView plain wheel keeps the live gutter and stays in history after a pan", async t => {
  const { chart, plot, data, handle, show } = await tradingView(t, true);
  const scale = chart.timeScale();
  const range = () => scale.getVisibleLogicalRange()!;
  const button = () => handle().host.parentElement!.querySelector("button");
  const start = range();
  await zoom(plot, -110, 4, false);
  assert.ok(range().from > start.from);
  assert.equal(button(), null);
  const right = scale.timeToCoordinate(data.at(-1)!.time);
  assert.ok(right !== null && right >= 0 && right < scale.width());
  const next = chartTimestamp(1_795_003_600_000);
  await show([{ type: "Line", data: [...data, { time: next, value: 60 }] }]);
  const updated = scale.timeToCoordinate(next);
  assert.ok(updated !== null && updated >= 0 && updated < scale.width());
  assert.ok(Math.abs(updated - right) <= 1);
  await drag(plot, 180, 0);
  assert.equal(button()?.textContent, "Back to live");
  const history = range();
  assert.ok(history.to < data.length - 1);
  await zoom(plot, -110, 1, false);
  assert.ok(range().from > history.from);
  assert.ok(Math.abs(range().to - history.to) < .01);
});

async function zoom(plot: HTMLElement, deltaY: number, repeats = 1, ctrlKey = true) {
  await act(async () => {
    for (let i = 0; i < repeats; i++) {
      const event = new dom.window.WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey, clientX: 215, deltaY });
      plot.dispatchEvent(event);
      if (!ctrlKey) assert.equal(event.defaultPrevented, true);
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

async function chartPage(t: TestContext, automatic = false) {
  const { AutomaticChartRange } = await import("./kline/chart-coin.ts");
  const { ChartTouchInspection } = await import("./kline/chart-inspection.ts");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { ChartView } = await import("../launchpad/chart/ChartView.tsx");
  const { chartRequest } = await import("../launchpad/chart/chart-model.ts");
  const { loadCoinRenderer } = await import("./kline/coin-renderer.ts");
  const { CoinPageRanges } = await import("./kline/chart-coin.ts");
  await loadCoinRenderer();
  const { container, root } = mount(t);
  container.setAttribute("data-blast-ui", "");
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
    <AutomaticChartRange value={automatic}><ChartTouchInspection value={inspect}><CoinPageRanges value={{}}>
      <ChartView compact livePreset
        source={{ expected: null, curvePoolKey: poolKey, venuePoolKey: null, migration: null, symbol: "PIP", quoteSymbol: "SUI", memeDecimals: 9, quoteDecimals: 9 }}
        state={{ key: "15m|all", curve: { state: "available", data: { poolKey, source: "curve", venue: "blast_curve", interval: "15m", migration: null, candles },
          provenance: { source: "blast-infra", network: "localnet", deployment: "fixture", checkpoint: 1, timestampMs: at, observedAt: at, lagMs: 0 } }, venue: null, migration: null }}
        controls={controls} request={chartRequest(controls, at + 80 * 900_000)} hidden={[]} pending={false}
        onControls={change} onToggle={() => {}} onRefresh={refresh} />
    </CoinPageRanges></ChartTouchInspection></AutomaticChartRange>
  </AppRouterContext>));
  await act(frames);
  const host = container.querySelector<HTMLElement>("[data-kline-plot]")!;
  const chart = init(host)!;
  const plot = chart.getDom("candle_pane", "main")!;
  return { container, chart, plot, change, refresh, inspect };
}

async function repick(control: HTMLButtonElement) {
  await act(async () => { control.focus(); control.click(); await frames(); });
  if (control.hasAttribute("data-interval-menu")) {
    const item = document.querySelector<HTMLButtonElement>('[data-interval-choices] button[aria-pressed="true"]')!;
    await act(async () => { item.click(); await frames(); });
  }
}

test("choosing the active interval before moving the plot stops later automatic interval changes", async t => {
  const { container, change, refresh, inspect } = await chartPage(t);
  const control = container.querySelector<HTMLButtonElement>('[data-interval-menu]')!;
  assert.equal(inspect.mock.callCount(), 0);
  await repick(control);
  assert.equal(inspect.mock.callCount(), 1);
  assert.equal(change.mock.callCount(), 0);
  assert.equal(refresh.mock.callCount(), 0);
});

for (const button of ["range", "interval"]) test(`pressing the active ${button} resets the mounted chart without a request or navigation`, async t => {
  const { container, chart, plot, change, refresh } = await chartPage(t);
  const control = container.querySelector<HTMLButtonElement>(button === "range"
    ? '[data-return-window][aria-pressed="true"]' : '[data-interval-menu]')!;
  assert.ok(control);
  const view = () => [chart.getBarSpace().bar, chart.getVisibleRange(), chart.getYAxes(pane)[0]!.getRange()];
  const url = window.location.href;
  const initial = view();
  await zoom(plot, -100);
  await drag(plot, 70, 40);
  assert.notDeepEqual(view(), initial);
  // The price axis holds a wider label's room for a moment so its digits cannot shake the plot. Reset once that has passed.
  const clock = Date.now;
  t.mock.method(Date, "now", () => clock() + 1_000);
  await repick(control);
  assert.equal(change.mock.callCount(), 0);
  assert.equal(refresh.mock.callCount(), 0);
  assert.equal(window.location.href, url);
  assert.ok(document.activeElement === control);
  assert.ok(container.contains(plot));
  assert.deepEqual(view(), initial);
});

test("a pinch on a computer's touchscreen stops at the whole range", async t => {
  const { chart, plot } = await candles(t);
  const height = chart.getSize("candle_pane", "main")!.height, whole = chart.getBarSpace().bar;
  t.mock.method(plot, "getBoundingClientRect", () => ({ top: 0, left: 0, height }));
  const touch = (type: string, ...at: number[]) => {
    const changedTouches = at.map((clientX, identifier) => ({ clientX, clientY: 90, pageX: clientX, pageY: 90, target: plot, identifier }));
    const touches = type === "touchend" ? [] : changedTouches;
    plot.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { touches, targetTouches: touches, changedTouches }));
  };
  await act(async () => {
    touch("touchstart", 40, 440);
    touch("touchmove", 200, 280);
    touch("touchend", 200, 280);
    await frames();
  });
  assert.equal(chart.getBarSpace().bar, whole);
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
  const held = await waitFor(() => inspectedTime(host)?.dateTime, "held candle readout");
  await act(async () => { touch("touchend", [220, 95]); await frames(); });
  assert.deepEqual(start, [406, 186, 6.5125, 6807.272727272727]);
  assert.deepEqual(moved, [446, 186, 6.5125, 6807.272727272727]);
  assert.deepEqual(pinched, [569, 225, 9.76875, 4862.337662337663]);
  assert.equal(held, "2026-11-18T17:15:00.000Z");
  const before = snapshot();
  await act(async () => {
    touch("touchstart", [12, 90]);
    touch("touchmove", [160, 90]);
    touch("touchend", [160, 90]);
    await frames();
  });
  assert.deepEqual(snapshot(), before, "a swipe from the screen's left edge goes back a page and leaves the chart alone");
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

test("an earlier peak above the manual price scale stays named when panning back to its time", async t => {
  const { chart, axis, plot } = await candles(t, true);
  await drag(axis, 0, -30, 560, 5);
  await drag(plot, 480, 1, 10);
  assert.ok(chart.getVisibleRange().realFrom <= 4 && chart.getYAxes(pane)[0]!.getRange().to < 5800);
  assert.ok(chart.getOverlays({ groupId: "key-levels" }).some(line => line.points[0]?.value === 5800));
});

test("an automatic close-up names only the highest known Chart high", async t => {
  const { chart } = await candles(t, true, 80, { high: "6100" });
  assert.deepEqual(chart.getOverlays({ groupId: "key-levels" }).map(line => line.points[0]?.value), [6100]);
});

for (const button of ["range", "interval"]) test(`repeating the active ${button} leaves the automatic close-up for the full range`, async t => {
  const { container, chart, plot, change, refresh } = await chartPage(t, true);
  assert.ok(chart.getVisibleRange().realFrom > 4);
  const control = container.querySelector<HTMLButtonElement>(button === "range"
    ? '[data-return-window][aria-pressed="true"]' : '[data-interval-menu]')!;
  const url = window.location.href;
  await repick(control);
  const full = () => chart.getVisibleRange().realFrom <= 0 && chart.getYAxes(pane)[0]!.getRange().to >= 5800;
  assert.ok(full());
  await zoom(plot, -100);
  await act(async () => { mouse(plot, "dblclick", 200, 80); await frames(); });
  assert.ok(full());
  assert.equal(change.mock.callCount(), 0);
  assert.equal(refresh.mock.callCount(), 0);
  assert.equal(window.location.href, url);
});
