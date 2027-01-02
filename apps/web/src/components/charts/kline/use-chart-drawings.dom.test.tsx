import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { Chart, Overlay } from "klinecharts";
import type { ChartDrawing, DrawTool } from "#web/components/blast-ui/blocks/coin/chart-drawings.ts";
import type { DrawnSeries } from "#web/components/launchpad/chart/chart-geometry.ts";
import { installNoopCanvas, installTestDom, waitFor } from "#web/test/fixtures/social/test-dom.ts";
import { DrawnOnChart } from "./chart-coin.ts";
import { drawingPointer } from "./chart-mouse.ts";
import { AllTimeHigh, type LifetimeHigh } from "#web/components/launchpad/chart/use-all-time-high.ts";

const dom = installTestDom();
installNoopCanvas(dom, (text) => text.length * 8);
const { act, useMemo, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { init } = await import("klinecharts");
const { default: KLineCoinChart } = await import("./KLineCoinChart.tsx");
const { barPlace } = await import("./use-chart-drawings.tsx");
const NOW = 1_795_188_300_000;
const at = NOW - 100 * 60_000;

const sources: DrawnSeries[] = [{ source: "venue", page: {
  poolKey: "cetus:0x1", source: "venue", venue: "cetus", interval: "1m", migration: null,
  candles: Array.from({ length: 300 }, (_, index) => ({ bucketStart: NOW - (300 - index) * 60_000, open: "1", high: "2", low: "1", close: "1.5", volumeQuote: 1_000_000_000n, trades: 1 })),
} }];
const saved: ChartDrawing = { id: "saved", tool: "line", points: [{ at, price: 1.25, unit: "quote", quote: "SUI" }] };

/** Each candle's average trade paid $1.50 per SUI, its last one $2; the first ten had no trade. */
const paid: DrawnSeries[] = [{ ...sources[0]!, page: { ...sources[0]!.page, candles: sources[0]!.page.candles.map((candle, index) => index < 10 ? { ...candle, high: "1.5", open: "1.5", low: "1.5", volumeQuote: 0n, trades: 0 }
  : { ...candle, trades: 3, volumeUsd: "1.5", lastTrade: { quoteAmount: 1_000_000_000n, volumeUsd: "2" } }) } }];

type Shown = Readonly<{ candles?: DrawnSeries[]; tradeUsd?: string; quoteUsd?: string | null; interval?: "1m" | "5m" | "1h" | "1d"; peak?: LifetimeHigh; drawings?: readonly ChartDrawing[] }>;

async function mount(t: TestContext, start: readonly ChartDrawing[], hand: DrawTool | null = null) {
  t.mock.method(Date, "now", () => NOW);
  for (const name of ["clientWidth", "offsetWidth"] as const) t.mock.getter(dom.window.HTMLElement.prototype, name, () => 840);
  for (const name of ["clientHeight", "offsetHeight"] as const) t.mock.getter(dom.window.HTMLElement.prototype, name, () => 420);
  const container = dom.document.body.appendChild(dom.document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  let now: Readonly<{ drawings: readonly ChartDrawing[]; tool: DrawTool | null }> = { drawings: start, tool: hand };
  function Page({ quoteUsd = null, interval = "1m", candles = sources, tradeUsd, peak }: Shown) {
    const [drawings, change] = useState(start);
    const [tool, pick] = useState(hand);
    now = { drawings, tool };
    const choice = useMemo(() => ({ drawings, change, tool, pick }), [drawings, tool]);
    return <AllTimeHigh value={peak ?? null}><DrawnOnChart value={choice}>
      <KLineCoinChart key={interval} sources={candles} tradeUsd={tradeUsd ?? quoteUsd} interval={interval} memeDecimals={9} quoteDecimals={9} quoteUsd={quoteUsd} quoteSymbol="SUI" latestAvailable label="test" traders={false} />
    </DrawnOnChart></AllTimeHigh>;
  }
  const show = (props: Shown = {}) => act(async () => root.render(<Page {...props} />));
  await show();
  const chart = () => init(container.querySelector<HTMLElement>("[data-kline-plot]")!)!;
  const drawn = () => chart().getOverlays({ groupId: "blast-drawings" });
  const press = (key: string) => act(async () => { dom.document.body.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
  return { container, show, chart, drawn, press, state: () => now };
}

test("a saved line is on the plot from its first paint, and follows the currency and the candle size", async (t) => {
  const { show, drawn, state } = await mount(t, [saved]);
  assert.deepEqual(drawn().map(({ id, points }) => [id, points[0]?.value]), [["saved", 1.25]]);
  await show({ quoteUsd: "4" });
  assert.equal(drawn()[0]?.points[0]?.value, 5, "the same price in dollars");
  await show({ quoteUsd: "4", interval: "5m" });
  assert.equal(drawn().length, 1, "a new chart draws it again");
  await show();
  assert.equal(drawn()[0]?.points[0]?.value, 1.25);
  assert.deepEqual(state().drawings, [saved], "a switch never rewrites what was drawn");
});

/** What the library does at a drawing's last click. */
function finish(chart: Chart, drawing: Overlay, value: number, paneId = "candle_pane", timestamp = at) {
  Object.assign(drawing, { points: [{ timestamp, value }], currentStep: -1, paneId });
  (chart as unknown as { getChartStore: () => { progressOverlayComplete: () => void } }).getChartStore().progressOverlayComplete();
  drawing.onDrawEnd?.({ overlay: drawing } as never);
}

test("a finished drawing is kept in the plot's own unit, and Delete removes the one picked", async (t) => {
  const { container, chart, drawn, press, state } = await mount(t, [saved], "line");
  assert.match(container.textContent!, /Click a price/);
  const drawing = drawn().find(({ id }) => id !== "saved")!;
  await act(async () => {
    finish(chart(), drawing, 1.5);
    drawing.onSelected?.({ overlay: drawing } as never);
  });
  assert.equal(state().tool, null, "the tool is put down");
  assert.deepEqual(state().drawings[1], { id: drawing.id, tool: "line", points: [{ at, price: 1.5, unit: "quote", quote: "SUI", rate: undefined }] });
  assert.match(container.textContent!, /Price lineRemove/);
  const field = container.appendChild(dom.document.createElement("input"));
  await act(async () => { field.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Backspace", bubbles: true })); });
  assert.equal(state().drawings.length, 2, "Backspace in a field edits the field");
  const elsewhere = container.appendChild(dom.document.createElement("button"));
  await act(async () => { elsewhere.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Delete", bubbles: true })); });
  assert.equal(state().drawings.length, 2, "Delete on another control is not for the chart");
  await press("Delete");
  assert.deepEqual(state().drawings, [saved]);
  assert.deepEqual(drawn().map(({ id }) => id), ["saved"]);
});

test("a line on a candle's close, high or quiet price stays on it in dollars", async (t) => {
  for (const [bar, value, of] of [[200, 1.5, "close"], [200, 2, "high"], [3, 1.5, "close"]] as const) {
    const { show, chart, drawn } = await mount(t, [], "line");
    await show({ candles: paid, tradeUsd: "3" });
    const candle = () => chart().getDataList()[bar]!;
    await act(async () => { finish(chart(), drawn()[0]!, value, "candle_pane", candle().timestamp); });
    await show({ candles: paid, quoteUsd: "3" });
    assert.ok(Math.abs(drawn()[0]!.points[0]!.value! - candle()[of]) < 1e-9, `${of} of ${bar}: ${drawn()[0]!.points[0]!.value} is not ${candle()[of]}`);
  }
});

test("a line keeps to the candles without a rate for now, and one on candles without dollars follows the rate", async (t) => {
  const running: DrawnSeries[] = [{ ...sources[0]!, page: { ...sources[0]!.page, candles: [...sources[0]!.page.candles, { ...sources[0]!.page.candles[0]!, bucketStart: NOW }] } }];
  for (const [candles, value, bar, tradeUsd] of [[paid, 3, 200, undefined], [sources, 6, 200, "2"], [running, 6, 300, "2"]] as const) {
    const { show, chart, drawn } = await mount(t, [], "line");
    await show({ candles, tradeUsd });
    await act(async () => { finish(chart(), drawn()[0]!, 1.5, "candle_pane", chart().getDataList()[bar]!.timestamp); });
    await show({ candles, quoteUsd: "4" });
    assert.equal(drawn()[0]!.points[0]!.value, value);
    assert.equal(chart().getDataList()[bar]!.close, value);
  }
});

test("a line on a day's high stays on the coin's dollar high", async (t) => {
  const day = 86_400_000, start = Math.floor(NOW / day) * day;
  const days: DrawnSeries[] = [{ source: "venue", page: { ...paid[0]!.page, interval: "1d", candles: paid[0]!.page.candles.slice(200, 240).map((candle, index) => ({ ...candle, bucketStart: start - (39 - index) * day })) } }];
  const peak = { price: 2, usd: 3.4e-9, usdAt: start - 10 * day } as unknown as LifetimeHigh;
  const { show, chart, drawn } = await mount(t, [], "line");
  const shown = { candles: days, interval: "1d", tradeUsd: "3", peak } as const;
  await show(shown);
  await act(async () => { finish(chart(), drawn()[0]!, 2, "candle_pane", start - 10 * day); });
  await show({ ...shown, quoteUsd: "3" });
  const high = chart().getDataList().find(({ timestamp }) => timestamp === start - 10 * day)!.high;
  assert.ok(Math.abs(high - 3.4) < 1e-9, `the day reaches ${high}`);
  assert.ok(Math.abs(drawn()[0]!.points[0]!.value! - high) < 1e-9);
});

test("Escape puts a tool down and leaves nothing half drawn", async (t) => {
  const { drawn, press, state } = await mount(t, [], "trend");
  assert.equal(drawn().length, 1);
  await press("Escape");
  assert.equal(state().tool, null);
  assert.equal(drawn().length, 0);
});

test("a live rate leaves a line alone while it is dragged, and letting go keeps where it was dropped", async (t) => {
  const { show, drawn, state } = await mount(t, [saved]);
  await show({ quoteUsd: "4" });
  const line = drawn()[0]!;
  await act(async () => {
    line.onPressedMoveStart?.({ overlay: line } as never);
    line.points = [{ timestamp: at, value: 8 }];
    line.onPressedMoving?.({ overlay: line } as never);
  });
  await show({ quoteUsd: "5" });
  assert.equal(line.points[0]?.value, 8);
  await act(async () => { line.onPressedMoveEnd?.({ overlay: line } as never); });
  assert.equal(state().drawings[0]?.points[0]?.unit, "usd");
  assert.equal(state().drawings[0]?.points[0]?.price, 8);
  await act(async () => {
    line.onPressedMoveStart?.({ overlay: line } as never);
    line.onPressedMoveEnd?.({ overlay: line } as never);
  });
  assert.equal(state().drawings[0]?.points[0]?.price, 8, "a press without a move changes nothing");
  await act(async () => {
    line.onPressedMoveStart?.({ overlay: line } as never);
    line.points = [{ timestamp: at, value: -1 }];
    line.onPressedMoving?.({ overlay: line } as never);
    line.onPressedMoveEnd?.({ overlay: line } as never);
  });
  assert.equal(drawn()[0]?.points[0]?.value, 8, "dropped under zero, it goes back");
});

test("a click on a pane under the price draws nothing", async (t) => {
  const { chart, drawn, state } = await mount(t, [], "line");
  await act(async () => { finish(chart(), drawn()[0]!, 40, "pane_RSI"); });
  assert.deepEqual(state(), { drawings: [], tool: null });
});

test("a press on a drawing leaves the candles where they are; anywhere else it pans them", async (t) => {
  const { chart, drawn } = await mount(t, [saved]);
  const plot = chart().getDom("candle_pane", "main")!;
  const x = () => (chart().convertToPixel({ timestamp: at }, { paneId: "candle_pane" }) as { x: number }).x;
  const mouse = (target: EventTarget, type: string, clientX: number) => target.dispatchEvent(new dom.window.MouseEvent(type, { clientX, clientY: 100, buttons: 1, bubbles: true, cancelable: true }));
  const drag = () => act(async () => { mouse(plot, "mousedown", 300); mouse(window, "mousemove", 340); mouse(window, "mousemove", 360); mouse(window, "mouseup", 360); });
  const before = x();
  // The library looks for a drawing under every press, whether or not the pointer moved onto it first.
  const take = () => drawn()[0]!.onPressedMoveStart?.({ overlay: drawn()[0]! } as never);
  plot.addEventListener("mousedown", take);
  await drag();
  assert.equal(x(), before);
  plot.removeEventListener("mousedown", take);
  await drag();
  assert.notEqual(x(), before);
});

test("moving one end of a line leaves the other as it was saved, whatever the view it is moved in", async (t) => {
  const far = { at: at + 60_000, price: 1.75, unit: "usd", quote: "SUI", rate: 2 } as const;
  const { show, drawn, state } = await mount(t, [{ id: "trend", tool: "trend", points: [{ at, price: 1.25, unit: "usd", quote: "SUI", rate: 2 }, far] }]);
  await show({ quoteUsd: "3", interval: "5m" });
  await show();
  const line = drawn()[0]!;
  await act(async () => {
    line.onPressedMoveStart?.({ overlay: line } as never);
    line.points = [{ timestamp: at, value: 1.9 }, line.points[1]!];
    line.onPressedMoving?.({ overlay: line } as never);
    line.onPressedMoveEnd?.({ overlay: line } as never);
  });
  assert.deepEqual(state().drawings[0]?.points, [{ at, price: 1.9, unit: "quote", quote: "SUI", rate: undefined }, far]);
});

test("a measure moved on longer candles keeps its own times: up and down changes none, sideways moves it by whole candles", async (t) => {
  const hour = Math.floor(at / 3_600_000) * 3_600_000 - 3_600_000;
  const measure: ChartDrawing = { id: "m", tool: "measure", points: [hour + 58 * 60_000, hour + 62 * 60_000].map(time => ({ at: time, price: 1.25, unit: "quote" as const, quote: "SUI" })) };
  const hours: DrawnSeries[] = [{ source: "venue", page: { ...sources[0]!.page, interval: "1h", candles: Array.from({ length: 60 }, (_, index) => ({ ...sources[0]!.page.candles[0]!, bucketStart: hour + (index - 50) * 3_600_000 })) } }];
  const { show, chart, drawn, state } = await mount(t, [measure]);
  await show({ candles: hours, interval: "1h" });
  const [box] = drawn();
  await act(async () => { box!.onPressedMoveStart?.({ overlay: box } as never); });
  const { timeOf } = box!.extendData as { timeOf: (id: string, index: number, timestamp: number) => number };
  assert.deepEqual([timeOf("m", 0, measure.points[0]!.at), timeOf("m", 1, hour + 3_600_000)], measure.points.map(point => point.at), "one end moved up: the other keeps its own time");
  await act(async () => { box!.onPressedMoveEnd?.({ overlay: box } as never); });
  const drag = async (hoursOver: number) => {
    const box = drawn()[0]!;
    const store = (chart() as unknown as { getChartStore: () => { timestampToDataIndex: (at: number) => number; dataIndexToTimestamp: (index: number) => number } }).getChartStore();
    await act(async () => {
      box.onPressedMoveStart?.({ overlay: box } as never);
      box.points = box.points.map(point => ({ value: point.value! + .1, timestamp: store.dataIndexToTimestamp(store.timestampToDataIndex(point.timestamp!) + hoursOver) }));
      box.onPressedMoving?.({ overlay: box } as never);
      const { timeOf } = box.extendData as { timeOf: (id: string, index: number, timestamp: number) => number };
      assert.equal(timeOf("m", 1, box.points[1]!.timestamp!) - timeOf("m", 0, box.points[0]!.timestamp!), 4 * 60_000, "its label says so on the way too");
      box.onPressedMoveEnd?.({ overlay: box } as never);
    });
    return state().drawings[0]!.points.map(point => point.at);
  };
  assert.deepEqual(await drag(0), measure.points.map(point => point.at));
  assert.deepEqual(await drag(2), measure.points.map(point => point.at + 2 * 3_600_000));
});

test("a price line's label stays under the live price", async (t) => {
  const { chart, drawn } = await mount(t, [saved]);
  const now = chart().getOverlays().find(({ name }) => name === "blastPriceNow" || name.toLowerCase().includes("now"));
  assert.ok(now && drawn()[0]!.zLevel < now.zLevel);
  assert.equal(drawn()[0]!.fixedZLevel, true, "also under the pointer");
});

test("an open trader's card takes Escape before the tool in hand", async (t) => {
  const { container, press, state } = await mount(t, [], "line");
  const card = container.querySelector("[data-kline-chart]")!.appendChild(dom.document.createElement("button"));
  card.setAttribute("aria-haspopup", "dialog");
  card.setAttribute("data-popup-open", "");
  await press("Escape");
  assert.equal(state().tool, "line");
  card.remove();
  await press("Escape");
  assert.equal(state().tool, null);
});

test("a drawing held while the unit or the layout changes goes back where it was", async (t) => {
  const { show, drawn, state } = await mount(t, [saved]);
  const line = drawn()[0]!;
  const lift = () => act(async () => {
    line.onPressedMoveStart?.({ overlay: line } as never);
    line.points = [{ timestamp: at, value: 1.4 }];
    line.onPressedMoving?.({ overlay: line } as never);
  });
  const drop = () => act(async () => {
    line.points = [{ timestamp: at, value: 1.4 }];
    line.onPressedMoving?.({ overlay: line } as never);
    line.onPressedMoveEnd?.({ overlay: line } as never);
  });
  await lift();
  await show({ quoteUsd: "4" });
  await drop();
  assert.deepEqual(state().drawings, [saved]);
  assert.equal(line.points[0]?.value, 5);
  await show();
  await lift();
  const original = window.matchMedia;
  t.mock.method(window, "matchMedia", (query: string) => ({ ...original(query), matches: query.includes("760px") }));
  await show({ quoteUsd: "4" });
  assert.equal(line.lock, true);
  assert.equal(line.needDefaultPointFigure, false, "no handle takes a tap");
  await act(async () => { line.onMouseLeave?.({ overlay: line } as never); line.onMouseEnter?.({ overlay: line } as never); });
  assert.equal(line.needDefaultPointFigure, false, "nor after a pointer that was still on it");
  await drop();
  assert.deepEqual(state().drawings, [saved]);
});

test("another unit halfway through a line starts the line over", async (t) => {
  const { show, drawn, state } = await mount(t, [], "trend");
  const half = drawn()[0]!;
  await act(async () => { half.points = [{ timestamp: at, value: 1.5 }]; half.currentStep = 2; });
  await show({ quoteUsd: "4" });
  assert.equal(state().tool, "trend");
  assert.equal(drawn().length, 1);
  assert.notEqual(drawn()[0]!.id, half.id);
  assert.deepEqual(drawn()[0]!.points, []);
});

test("Escape lets a drawing go and the next click picks it again; a phone's keys remove nothing", async (t) => {
  const { container, show, drawn, press, state } = await mount(t, [saved]);
  const line = drawn()[0]!;
  await act(async () => { line.onClick?.({ overlay: line } as never); line.onSelected?.({ overlay: line } as never); });
  await press("Escape");
  assert.doesNotMatch(container.textContent!, /Remove/);
  assert.equal(line.needDefaultPointFigure, false, "its handles go too");
  await act(async () => { line.onMouseEnter?.({ overlay: line } as never); });
  assert.equal(line.needDefaultPointFigure, true);
  await act(async () => { line.onMouseLeave?.({ overlay: line } as never); });
  assert.equal(line.needDefaultPointFigure, false, "the library still counts it as picked");
  await act(async () => { line.onClick?.({ overlay: line } as never); });
  assert.match(container.textContent!, /Price lineRemove/);
  assert.equal(line.needDefaultPointFigure, true, "also with the pointer still on it");
  await act(async () => { line.onMouseEnter?.({ overlay: line } as never); line.onMouseLeave?.({ overlay: line } as never); });
  assert.equal(line.needDefaultPointFigure, true, "a picked drawing keeps its handles");
  const original = window.matchMedia;
  t.mock.method(window, "matchMedia", (query: string) => ({ ...original(query), matches: query.includes("760px") }));
  await show({ quoteUsd: "4" });
  assert.doesNotMatch(container.textContent!, /Remove/);
  await press("Delete");
  assert.deepEqual(state().drawings, [saved]);
});

test("a right click keeps the drawing", async (t) => {
  const { drawn } = await mount(t, [saved]);
  let prevented = false;
  drawn()[0]!.onRightClick?.({ overlay: drawn()[0]!, preventDefault: () => { prevented = true; } } as never);
  assert.equal(prevented, true);
});

test("a picked drawing's bar is over none of its handles, nor at the foot, where the legend has its button", async (t) => {
  const line = (id: string, price: number): ChartDrawing => ({ ...saved, id, points: [{ ...saved.points[0]!, price }] });
  const { container, chart, drawn } = await mount(t, [line("high", 1.95), line("low", 1.05)]);
  const pick = (id: string, value?: number, x?: number) => act(async () => {
    const overlay = drawn().find((drawing) => drawing.id === id)!;
    if (value) {
      const timestamp = x === undefined ? overlay.points[0]!.timestamp : ([chart().convertFromPixel([{ x }], { paneId: "candle_pane" })].flat()[0] as { timestamp: number }).timestamp;
      overlay.onPressedMoveStart?.({ overlay } as never);
      overlay.points = [{ ...overlay.points[0]!, timestamp, value }];
      overlay.onPressedMoving?.({ overlay } as never);
      overlay.onPressedMoveEnd?.({ overlay } as never);
    } else overlay.onSelected?.({ overlay } as never);
  });
  const place = () => [...container.querySelectorAll("button")].find(({ textContent }) => textContent === "Remove")!.parentElement!.dataset.place;
  await pick("low");
  assert.equal(place(), "center");
  // The price where the bar's row is.
  const { value: row } = [chart().convertFromPixel([{ y: 66 }], { paneId: "candle_pane" })].flat()[0] as { value: number };
  await pick("low", row, 388);
  assert.equal(place(), "left", "its handle is where the bar was");
  await pick("low", row, 100);
  assert.equal(place(), "center", "and here it is not");
});

test("wherever a drawing's handles and result are, on any computer's plot, the bar has a place clear of them", () => {
  // A corner of a measure where the bar stands halfway down.
  assert.equal(barPlace([{ x: 288, y: 224 }, { x: 200, y: 66 }], true, { width: 560, height: 416 }, 16), "middle left");
  const plots = [420, 560, 700, 1_000, 1_600].flatMap((width) => [340, 416, 700].map((height) => ({ width, height })));
  for (const { width, height } of plots) {
    const middle = (width - 64) / 2, centers = { center: middle, left: 108, right: width - 172, middle, "middle left": 108, "middle right": width - 172, upper: middle };
    const spots = Array.from({ length: 15 }, (_, index) => index * width / 14).flatMap((x) => [10, 40, 66, 90, 130, height / 2 + 16, height - 60].map((y) => ({ x, y })));
    const pairs = spots.flatMap((from) => spots.map((to) => [from, to]));
    const covered = [false, true].flatMap((measured) => pairs.filter((handles) => {
      const place = barPlace(handles, measured, { width, height }, 16), top = place.startsWith("middle") ? height / 2 : place === "upper" ? 108 : 48;
      return handles.some(({ x, y }) => Math.abs(x - centers[place]) < 100 && y > top && y < top + 36);
    }));
    assert.deepEqual(covered, []);
  }
});

test("a line not placed yet leaves the axis with the pointer, and comes back with it", async (t) => {
  const { container, drawn, state } = await mount(t, [], "line");
  const plot = container.querySelector("[data-drawing]")!;
  const pointer = (type: string) => act(async () => { plot.dispatchEvent(new dom.window.Event(type)); });
  await pointer("pointerleave");
  assert.equal(drawn()[0]?.visible, false);
  assert.equal(state().tool, "line", "the tool stays in hand");
  await pointer("pointerenter");
  assert.equal(drawn()[0]?.visible, true);
});

// This fails if a second finger, a call or a lift off the plot leaves a drawing where the finger had it, or stuck to it.
for (const [name, type, touches] of [["a second finger", "touchstart", 2], ["a touch taken away", "touchcancel", 0], ["a finger lifted off the plot", "touchend", 0]] as const) {
  test(`a drag broken off by ${name} puts the drawing back`, async (t) => {
    const { chart, drawn, state } = await mount(t, [saved]);
    const plot = chart().getDom()!;
    const drawing = drawn()[0]!;
    await act(async () => {
      drawing.onPressedMoveStart?.({ overlay: drawing } as never);
      drawing.onPressedMoving?.({ overlay: drawing } as never);
      chart().overrideOverlay({ id: drawing.id, points: [{ timestamp: at, value: 1.75 }] });
    });
    assert.equal(drawn()[0]?.points[0]?.value, 1.75);
    const finger = (identifier: number) => ({ identifier, target: plot, clientX: 200 + identifier * 60, clientY: 100, pageX: 200, pageY: 100 });
    const all = Array.from({ length: touches }, (_, index) => finger(index));
    await act(async () => {
      plot.dispatchEvent(Object.assign(new dom.window.Event(type, { bubbles: true, cancelable: true }), { touches: all, targetTouches: all, changedTouches: [finger(0)] }));
    });
    await waitFor(() => drawn()[0]?.points[0]?.value === 1.25, "the line to be back where it was");
    await act(async () => { drawing.onPressedMoveEnd?.({ overlay: drawing } as never); });
    assert.deepEqual(state().drawings, [saved], "and nothing is saved");
  });
}

// This fails if the second click of a double click on a drawing also resets the plot.
test("a press that hit a drawing keeps the plot's double click until the next press", () => {
  const pointer = drawingPointer();
  pointer.press();
  pointer.hold();
  pointer.release();
  assert.deepEqual([pointer.holds(), pointer.busy()], [false, true]);
  pointer.press();
  assert.equal(pointer.busy(), false);
});
