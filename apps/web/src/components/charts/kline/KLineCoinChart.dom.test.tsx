import assert from "node:assert/strict";
import test from "node:test";
import type { DrawnSeries } from "#web/components/launchpad/chart/chart-geometry.ts";
import { installNoopCanvas, installTestDom, waitFor } from "#web/test/fixtures/social/test-dom.ts";

const dom = installTestDom();
installNoopCanvas(dom);
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { init } = await import("klinecharts");
const { default: KLineCoinChart } = await import("./KLineCoinChart.tsx");
const NOW = 1_795_188_300_000;

function history(corrected = false): DrawnSeries[] {
  return [{ source: "venue", page: {
    poolKey: "cetus:0x1", source: "venue", venue: "cetus", interval: "1m", migration: null,
    candles: Array.from({ length: 300 }, (_, index) => ({
      bucketStart: NOW - (500 - index) * 60_000,
      open: "1", high: corrected && index === 250 ? "3" : "2", low: "1", close: "1.5", volumeQuote: 1_000_000_000n, trades: 1,
    })),
  } }];
}

test("quiet history opens on actual activity and corrections preserve an inspected timestamp and zoom", async (t) => {
  t.mock.method(Date, "now", () => NOW);
  for (const name of ["clientWidth", "offsetWidth"] as const) t.mock.getter(dom.window.HTMLElement.prototype, name, () => 840);
  for (const name of ["clientHeight", "offsetHeight"] as const) t.mock.getter(dom.window.HTMLElement.prototype, name, () => 420);
  const container = dom.document.createElement("div");
  dom.document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const show = (sources: DrawnSeries[], interval: "1m" | "5m" = "1m") => act(async () => root.render(
    <KLineCoinChart sources={sources} interval={interval} memeDecimals={9} quoteDecimals={9} quoteUsd={null} quoteSymbol="SUI" latestAvailable label="test" traders={false} />,
  ));
  await show(history());
  const element = container.querySelector<HTMLElement>("[data-kline-plot]")!;
  const chart = init(element)!;
  await waitFor(() => chart.getDataList().length > 400, "loaded history", 2_000);
  const range = chart.getVisibleRange();
  assert.ok(chart.getDataList().slice(range.from, range.to).some((bar) => (bar.volume ?? 0) > 0));
  assert.ok(range.to < chart.getDataList().length - 1, "quiet time remains available to the right");
  await act(async () => { chart.setBarSpace(18); chart.scrollToDataIndex(240); });
  const timestamp = chart.getDataList()[220]!.timestamp;
  const x = () => (chart.convertToPixel({ timestamp }, { paneId: "candle_pane" }) as { x: number }).x;
  const before = x();
  await show(history(true));
  assert.equal(chart.getBarSpace().bar, 18);
  assert.ok(Math.abs(x() - before) <= 1, `inspected candle moved from ${before} to ${x()}`);
  await act(async () => chart.scrollToRealTime());
  assert.ok(chart.getVisibleRange().to >= chart.getDataList().length - 1);
  await show(history(true), "5m");
  assert.notEqual(chart.getBarSpace().bar, 18, "an explicit interval change refits");
});
