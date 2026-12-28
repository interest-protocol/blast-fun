import assert from "node:assert/strict";
import test from "node:test";
import type { ChartHandle, ChartSeries } from "./TradingViewChart.tsx";
import { installNoopCanvas, installTestDom, waitFor } from "#web/test/fixtures/social/test-dom.ts";

const dom = installTestDom();
installNoopCanvas(dom, (text) => text.length * 8);
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { TradingViewChart } = await import("./TradingViewChart.tsx");

const DAY = 86_400;
const series = [{ type: "Line", data: Array.from({ length: 60 }, (_, index) => ({ time: 1_795_000_000 + index * DAY, value: index })) }] as unknown as readonly ChartSeries[];

test("a presale or pool chart takes the colours of a theme picked while it is open, and keeps the reader's price range", async (t) => {
  let width = 840;
  for (const name of ["clientWidth", "offsetWidth"] as const) t.mock.getter(dom.window.HTMLElement.prototype, name, () => width);
  for (const name of ["clientHeight", "offsetHeight"] as const) t.mock.getter(dom.window.HTMLElement.prototype, name, () => 420);
  const Observer = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class implements ResizeObserver {
    constructor(private changed: ResizeObserverCallback) {}
    observe() { this.changed([], this); }
    unobserve() {}
    disconnect() {}
  };
  const container = dom.document.body.appendChild(dom.document.createElement("div"));
  container.setAttribute("data-blast-ui", "");
  container.dataset.appliedPalette = "blast";
  // jsdom reads no stylesheet: each theme gives each token a colour of its own.
  const colour = (token: string) => container.dataset.appliedPalette === "blast" ? `#0000${token.length.toString(16).padStart(2, "0")}` : `#ff00${token.length.toString(16).padStart(2, "0")}`;
  const read = window.getComputedStyle.bind(window);
  t.mock.method(globalThis, "getComputedStyle", (element: HTMLElement) => new Proxy(read(element), {
    get: (style, key) => key === "getPropertyValue" ? (token: string) => token.startsWith("--") ? colour(token) : style.getPropertyValue(token) : Reflect.get(style, key),
  }));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); globalThis.ResizeObserver = Observer; });
  const handles: ChartHandle[] = [];
  const drawn = async (count: number) => { await act(async () => { await waitFor(() => handles.length === count, `chart ${count}`, 5_000); }); return handles.at(-1)!.chart; };
  await act(async () => root.render(<TradingViewChart series={series} label="test" onReady={(handle) => { handles.push(handle); }} />));
  const first = await drawn(1);
  const ofTheme = (chart: typeof first) => String(chart.options().layout.textColor).slice(0, 5);
  assert.equal(ofTheme(first), "#0000");
  first.priceScale("right").setVisibleRange({ from: 20, to: 40 });
  await act(async () => { container.dataset.appliedPalette = "ethereum"; });
  const next = await drawn(2);
  assert.equal(ofTheme(next), "#ff00", "the numbers of the new theme");
  const prices = next.priceScale("right");
  assert.equal(prices.options().autoScale, false);
  const range = prices.getVisibleRange()!;
  assert.ok(Math.abs(range.from - 20) < .5 && Math.abs(range.to - 40) < .5, `${range.from} to ${range.to}`);
  // A theme passed by before its chart was drawn: here the chart has no room for a moment.
  width = 0;
  await act(async () => { container.dataset.appliedPalette = "blast"; });
  width = 840;
  await act(async () => { container.dataset.appliedPalette = "ethereum"; });
  const back = (await drawn(3)).priceScale("right");
  assert.ok(Math.abs((back.getVisibleRange()?.from ?? 0) - 20) < .5, "two quick switches keep it too");
  back.setAutoScale(true);
  await act(async () => { container.dataset.appliedPalette = "blast"; });
  assert.equal((await drawn(4)).priceScale("right").options().autoScale, true, "a chart that sets its own range goes on doing so");
});
