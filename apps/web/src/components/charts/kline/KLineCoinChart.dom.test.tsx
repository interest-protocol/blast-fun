import assert from "node:assert/strict";
import test from "node:test";
import type { TestContext } from "node:test";
import type { ComponentProps, ContextType } from "react";
import { installCoinCatalog, withSitePictures } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { LISTED_COIN_ROWS } from "../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import type { LegendNote } from "#web/components/blast-ui/blocks/coin/ChartLegend.tsx";
import type { DrawnSeries } from "#web/components/launchpad/chart/chart-geometry.ts";
import { installNoopCanvas, installTestDom, waitFor } from "#web/test/fixtures/social/test-dom.ts";

const dom = installTestDom();
installNoopCanvas(dom, (text) => text.length * 8);
const { act, Suspense, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { dispose, init } = await import("klinecharts");
const { default: KLineCoinChart } = await import("./KLineCoinChart.tsx");
const NOW = 1_795_188_300_000;

test("Home can resolve the same chart renderer before the first coin mounts", async () => {
  const { loadedCoinRenderer, loadCoinRenderer } = await import("./coin-renderer.ts");
  assert.equal(loadedCoinRenderer(), undefined);
  await loadCoinRenderer();
  assert.equal(loadedCoinRenderer(), KLineCoinChart);
});

function history(corrected = false): DrawnSeries[] {
  return [{ source: "venue", page: {
    poolKey: "cetus:0x1", source: "venue", venue: "cetus", interval: "1m", migration: null,
    candles: Array.from({ length: 300 }, (_, index) => ({
      bucketStart: NOW - (500 - index) * 60_000,
      open: "1", high: corrected && index === 220 ? "30000" : "2", low: "1", close: "1.5", volumeQuote: 1_000_000_000n, trades: 1,
    })),
  } }];
}

test("on phones nothing follows the plot, and the last trade is read out without being drawn", async (t) => {
  const original = window.matchMedia;
  t.mock.method(window, "matchMedia", (query: string) => ({ ...original(query), matches: query.includes("760px") }));
  const { ChartTradeContext } = await import("../../launchpad/chart/chart-trade-context.ts");
  const container = dom.document.body.appendChild(dom.document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const trade = { cursor: "10:0:1:0", timestampMs: NOW, side: "buy", quoteAmount: 1_000_000_000n } as const;
  await act(async () => root.render(
    <ChartTradeContext value={{ trade, poolKey: null, receivedAt: null, decimals: 9, symbol: "SUI", placement: "candle" }}>
      <KLineCoinChart sources={history()} interval="1m" memeDecimals={9} quoteDecimals={9} quoteUsd={null} quoteSymbol="SUI" latestAvailable label="test" traders={false} />
    </ChartTradeContext>,
  ));
  const chart = container.querySelector("[data-kline-chart]")!;
  assert.ok(chart.firstElementChild?.querySelector("[data-latest-bar]"), "the candle sits above the plot");
  assert.ok(chart.lastElementChild?.querySelector("[data-kline-plot]"), "a line under the plot would change its height");
  const spoken = container.querySelectorAll("[data-chart-last-trade]");
  assert.equal(spoken.length, 1);
  assert.ok(spoken[0]!.closest(".sr-only"), "a phone's plot has no room for the flag");
  assert.match(spoken[0]!.textContent, /^Last tradeBuy 1/);
});

test("the price marker keeps its own candle's direction in any style, and the first arrow is read out", async t => {
  const { ChartStyle } = await import("./chart-coin.ts");
  t.mock.method(Date, "now", () => NOW);
  const container = dom.document.body.appendChild(dom.document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const page = history()[0]!.page;
  const candles = [["1", "1"], ["1", "9"], ["9", "8"]].map(([open, close], i) => ({
    ...page.candles[0]!, bucketStart: NOW - (2 - i) * 60_000, open: open!, close: close!, low: i === 2 ? "8" : "1", high: i ? "9" : "1",
  }));
  const chart = () => init(container.querySelector<HTMLElement>("[data-kline-plot]")!)!;
  for (const style of ["candles", "heikin-ashi"] as const) {
    await act(async () => root.render(<ChartStyle value={style}>
      <KLineCoinChart sources={[{ source: "venue", page: { ...page, candles } }]} interval="1m" memeDecimals={9} quoteDecimals={9} quoteUsd={null} quoteSymbol="SUI" latestAvailable label="test" traders={false} />
    </ChartStyle>));
    await waitFor(() => chart().getDataList().length === 3, "three candles", 2_000);
    const marker = chart().getOverlays({ name: "blastPriceNow" })[0]!;
    assert.equal(marker.points[0]!.value, 8);
    assert.deepEqual(marker.extendData, { move: undefined, open: 9 }, style);
  }
  assert.ok(chart().getDataList().at(-1)!.open < 8, "the averaged candle opens lower");
  const plot = container.querySelector<HTMLElement>("[data-kline-plot]")!;
  const spoken = container.querySelector('[aria-live="polite"][data-kline-spoken]')!;
  assert.equal(spoken.textContent, "");
  const press = () => act(async () => { plot.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })); });
  await press();
  const first = spoken.textContent;
  assert.match(first, /O.*H.*L.*C.*8.*Heikin Ashi/);
  await press();
  assert.notEqual(spoken.textContent, first);
  assert.equal(container.querySelectorAll("[data-kline-readout]").length, 1);
});

test("a scale respaces the axis without moving a price: percent counts from the first candle's actual close, and hand-set bounds stay", async t => {
  const { ChartPriceAxis, ChartStyle } = await import("./chart-coin.ts");
  t.mock.method(Date, "now", () => NOW);
  const container = dom.document.body.appendChild(dom.document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  for (const [side, size] of [["clientWidth", 840], ["offsetWidth", 840], ["clientHeight", 420], ["offsetHeight", 420]] as const) t.mock.getter(dom.window.HTMLElement.prototype, side, () => size);
  const page = history()[0]!.page;
  const candles = [["2", "4"], ["4", "8"], ["8", "16"]].map(([open, close], i) => ({
    ...page.candles[0]!, bucketStart: NOW - (2 - i) * 60_000, open: open!, close: close!, low: open!, high: close!,
  }));
  const autos: boolean[] = [];
  const follows = (auto: boolean) => { autos.push(auto); };
  const control: { current: ((auto: boolean) => void) | null } = { current: null };
  const show = (scale: "plain" | "percent" | "log") => act(async () => root.render(<ChartStyle value="heikin-ashi"><ChartPriceAxis value={{ scale, follows, control }}>
    <KLineCoinChart sources={[{ source: "venue", page: { ...page, candles } }]} interval="1m" memeDecimals={9} quoteDecimals={9} quoteUsd={null} quoteSymbol="SUI" latestAvailable label="test" traders={false} />
  </ChartPriceAxis></ChartStyle>));
  await show("plain");
  const chart = init(container.querySelector<HTMLElement>("[data-kline-plot]")!)!;
  await waitFor(() => chart.getDataList().length === 3, "three candles", 2_000);
  const range = () => chart.getYAxes({ paneId: "candle_pane" })[0]!.getRange();
  const real = (price: number) => range().realFrom + (price - range().from) / range().range * range().realRange;
  await show("percent");
  await waitFor(() => Math.abs(real(4)) < 1e-6 || null, "0% at the first close, not at the averaged one", 2_000);
  assert.ok(Math.abs(real(16) - 300) < 1e-6);
  await show("log");
  await waitFor(() => Math.abs(range().realFrom - Math.log10(range().from)) < 1e-6 || null, "the log axis", 2_000);
  assert.equal(chart.getOverlays({ name: "blastPriceNow" })[0]!.points[0]!.value, 16, "the marker is the actual price on every scale");
  assert.equal(autos.at(-1), true);
  await act(async () => control.current!(false));
  assert.equal(autos.at(-1), false);
  const { from, to } = range();
  await show("plain");
  await waitFor(() => Math.abs(range().realFrom - range().from) < 1e-6 || null, "the plain axis again", 2_000);
  assert.ok(Math.abs(range().from - from) < 1e-6 && Math.abs(range().to - to) < 1e-6, "bounds set by hand outlive the scale");
  await act(async () => control.current!(true));
  assert.equal(autos.at(-1), true);
});

test("one-second candles connect across quiet time without changing either trade's dollar price", async t => {
  const { BLAST_CONTINUITY } = await import("./kline-studies.ts");
  t.mock.method(Date, "now", () => NOW);
  const container = dom.document.body.appendChild(dom.document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const page = history()[0]!.page;
  const candles = ["1", "1.25"].map((volumeUsd, i) => ({
    ...page.candles[0]!, bucketStart: NOW - (1 - i) * 60_000, volumeUsd,
    open: "1", low: "1", high: "1", close: "1",
  }));
  const { ChartStyle } = await import("./chart-coin.ts");
  const render = async (style: ContextType<typeof ChartStyle>, series = candles) => act(async () => root.render(
    <ChartStyle value={style}>
      <KLineCoinChart sources={[{ source: "venue", page: { ...page, interval: "1s", candles: series } }]}
        interval="1s" marketCap={false} memeDecimals={9} quoteDecimals={9} quoteUsd="1.25" quoteSymbol="SUI" latestAvailable label="test" traders={false} />
    </ChartStyle>,
  ));
  await render("candles");
  const chart = init(container.querySelector<HTMLElement>("[data-kline-plot]")!)!;
  await waitFor(() => chart.getDataList().length === 2, "two traded seconds", 2_000);
  assert.deepEqual(chart.getDataList().map(({ timestamp, open, close, volume }) => [timestamp, open, close, volume]),
    [[NOW - 60_000, 1, 1, 1], [NOW, 1, 1.25, 1]]);
  assert.equal(chart.getIndicators({ name: BLAST_CONTINUITY }).length, 1);
  const latest = () => container.querySelector("[data-latest-bar]")?.textContent ?? "";
  assert.match(latest(), /O.*H.*L.*C.*[+]25.*%.*Vol.*SUI/);
  await render("heikin-ashi");
  assert.match(latest(), /Heikin Ashi/);
  assert.equal(chart.getDataList().at(-1)?.open, 1);
  assert.equal(chart.getDataList().at(-1)?.close, (1 + 1.25 + 1 + 1.25) / 4);
  const updated = [candles[0]!, { ...candles[1]!, high: "1.4", close: "1.4" }];
  await render("heikin-ashi", updated);
  await waitFor(() => chart.getDataList().at(-1)?.close === (1 + 1.75 + 1 + 1.75) / 4, "the current average updates", 2_000);
  assert.equal(chart.getOverlays({ name: "blastPriceNow" })[0]?.points[0]?.value, 1.75, "the price line stays at the actual close");
  assert.match(latest(), /C.*1\.375/);
  await render("candles");
  assert.doesNotMatch(latest(), /Heikin Ashi/);
  assert.equal(chart.getDataList().at(-1)?.open, 1);
  const { ChartMarketCapSupply } = await import("#web/components/launchpad/chart/chart-market-cap.ts");
  await act(async () => root.render(
    <ChartMarketCapSupply value={{ atoms: "1000000000000000", decimals: 9 }}>
      <ChartStyle value="heikin-ashi">
        <KLineCoinChart sources={[{ source: "venue", page: { ...page, interval: "1s", candles: updated } }]}
          interval="1s" marketCap memeDecimals={9} quoteDecimals={9} quoteUsd="1250000" quoteSymbol="SUI" latestAvailable label="test" traders={false} />
      </ChartStyle>
    </ChartMarketCapSupply>,
  ));
  const cap = init(container.querySelector<HTMLElement>("[data-kline-plot]")!)!;
  await waitFor(() => cap.getDataList().at(-1)?.close === 1_375_000, "smoothed market cap", 2_000);
  assert.equal(cap.getOverlays({ name: "blastPriceNow" })[0]?.points[0]?.value, 1_750_000);
  assert.equal(cap.getIndicators({ name: BLAST_CONTINUITY }).length, 0);
});

test("seconds charts fit tight SUI moves and show the price to the fifth decimal", async t => {
  t.mock.method(Date, "now", () => NOW);
  for (const [side, size] of [["clientWidth", 840], ["offsetWidth", 840], ["clientHeight", 420], ["offsetHeight", 420]] as const) t.mock.getter(dom.window.HTMLElement.prototype, side, () => size);
  const container = dom.document.body.appendChild(dom.document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const page = history()[0]!.page;
  for (const [interval, step] of [["1s", 1_000], ["15s", 15_000], ["30s", 30_000]] as const) {
    const candles = Array.from({ length: 60 }, (_, i) => ({
      ...page.candles[0]!, bucketStart: NOW - (59 - i) * step, volumeUsd: "1",
      open: "0.55047", low: "0.55045", high: "0.5511", close: "0.55048",
    }));
    await act(async () => root.render(
      <KLineCoinChart sources={[{ source: "venue", page: { ...page, interval: "1s", candles } }]}
        interval={interval} memeDecimals={9} quoteDecimals={9} quoteUsd="1" quoteSymbol="USDC" latestAvailable label="SUI" traders={false} />,
    ));
    const chart = init(container.querySelector<HTMLElement>("[data-kline-plot]")!)!;
    await waitFor(() => chart.getDataList().length === candles.length, "SUI candles", 2_000);
    const axis = chart.getYAxes({ paneId: "candle_pane" })[0]!;
    const height = chart.getSize("candle_pane", "main")!.height;
    const occupied = Math.abs(axis.convertToPixel(.5511) - axis.convertToPixel(.55045));
    assert.ok(occupied > height * .30, `${interval} prices span ${occupied}px of ${height}px`);
    const precision = chart.getSymbol()?.pricePrecision ?? 2;
    assert.equal(axis.displayValueToText(.55047, precision), "$0.55047");
    assert.equal(axis.displayValueToText(.55048, precision), "$0.55048");
  }
});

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
  await waitFor(() => chart.getDataList().length === 300, "loaded history", 2_000);
  const range = chart.getVisibleRange();
  assert.ok(chart.getDataList().slice(range.from, range.to).some((bar) => (bar.volume ?? 0) > 0));
  assert.equal(chart.getDataList().length, 300, "historical inactivity creates no chart slots");
  assert.ok(range.to >= 299, "the latest traded candle is visible");
  assert.ok(chart.getDataList().every(bar => (bar.volume ?? 0) > 0));
  await act(async () => { chart.setBarSpace(18); chart.scrollToDataIndex(240); });
  const timestamp = chart.getDataList()[220]!.timestamp;
  const x = () => (chart.convertToPixel({ timestamp }, { paneId: "candle_pane" }) as { x: number }).x;
  const before = x();
  const axisWidth = chart.getSize("candle_pane", "yAxis")?.width;
  await show(history(true));
  assert.notEqual(chart.getSize("candle_pane", "yAxis")?.width, axisWidth, "corrected labels change the measured axis width");
  assert.equal(chart.getBarSpace().bar, 18);
  assert.ok(Math.abs(x() - before) <= 1, `inspected candle moved from ${before} to ${x()}`);
  await act(async () => chart.scrollToRealTime());
  assert.ok(chart.getVisibleRange().to >= chart.getDataList().length - 1);
  await show(history(true), "5m");
  assert.notEqual(chart.getBarSpace().bar, 18, "an explicit interval change refits");
});

for (const touched of [null, "time", "price"] as const) test(`a pool that answers after its curve ${touched ? `leaves the ${touched} scale the person moved` : "opens on its newest candles"}`, async (t) => {
  for (const name of ["clientWidth", "offsetWidth"] as const) t.mock.getter(dom.window.HTMLElement.prototype, name, () => 840);
  for (const name of ["clientHeight", "offsetHeight"] as const) t.mock.getter(dom.window.HTMLElement.prototype, name, () => 420);
  const container = dom.document.body.appendChild(dom.document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const [pool] = history();
  const part = (source: "curve" | "venue", from: number, to: number): DrawnSeries => ({ source, page: { ...pool!.page, source, venue: source === "curve" ? "blast_curve" : "cetus", poolKey: source, candles: pool!.page.candles.slice(from, to) } });
  const show = (sources: DrawnSeries[]) => act(async () => root.render(
    <KLineCoinChart sources={sources} interval="1m" memeDecimals={9} quoteDecimals={9} quoteUsd={null} quoteSymbol="SUI" latestAvailable label="test" traders={false} />,
  ));
  const curve = part("curve", 0, 45);
  await show([curve]);
  const chart = init(container.querySelector<HTMLElement>("[data-kline-plot]")!)!;
  await waitFor(() => chart.getDataList().length === 45, "the curve", 2_000);
  if (touched === "time") await act(async () => { chart.setBarSpace(18); chart.scrollToDataIndex(30); });
  if (touched === "price") await act(async () => {
    const axis = chart.getDom("candle_pane", "yAxis")!;
    for (const [type, clientY] of [["mousedown", 100], ["mousemove", 160], ["mouseup", 160]] as const) axis.dispatchEvent(new dom.window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: 10, clientY, buttons: type === "mouseup" ? 0 : 1 }));
  });
  const kept = chart.getBarSpace().bar;
  await show([curve, part("venue", 45, 299)]);
  await waitFor(() => chart.getDataList().length === 299, "the pool", 2_000);
  const { realFrom, realTo } = chart.getVisibleRange();
  if (touched) return assert.equal(chart.getBarSpace().bar, kept);
  assert.ok(realTo >= 299 && realTo - realFrom >= 125 && realTo - realFrom <= 140, `${realFrom} to ${realTo}`);
  await act(async () => { chart.setBarSpace(18); chart.scrollToDataIndex(200); });
  await show([curve, part("venue", 45, 300)]);
  assert.equal(chart.getBarSpace().bar, 18, "a new candle fits nothing again");
});

for (const appended of [false, true]) for (const manual of [false, true]) {
  test(`${appended ? "new" : "held"} candle resumes quiet history only before manual navigation (${manual ? "inspecting" : "untouched"})`, async (t) => {
    t.mock.method(Date, "now", () => NOW);
    for (const name of ["clientWidth", "offsetWidth"] as const) t.mock.getter(dom.window.HTMLElement.prototype, name, () => 840);
    for (const name of ["clientHeight", "offsetHeight"] as const) t.mock.getter(dom.window.HTMLElement.prototype, name, () => 420);
    const container = dom.document.createElement("div");
    dom.document.body.append(container);
    const root = createRoot(container);
    t.after(async () => { await act(async () => root.unmount()); container.remove(); });
    const show = (sources: DrawnSeries[]) => act(async () => root.render(
      <KLineCoinChart sources={sources} interval="1s" memeDecimals={9} quoteDecimals={9} quoteUsd={null} quoteSymbol="SUI" latestAvailable label="test" traders={false} />,
    ));
    const withTail = (timestamp: number, traded: boolean): DrawnSeries[] => {
      const [source] = history();
      return [{ ...source!, page: { ...source!.page, candles: [...source!.page.candles, {
        bucketStart: timestamp, open: "1.5", high: "1.5", low: "1.5", close: "1.5",
        volumeQuote: traded ? 1_000_000_000n : 0n, trades: traded ? 1 : 0,
      }] } }];
    };
    await show(history());
    const chart = init(container.querySelector<HTMLElement>("[data-kline-plot]")!)!;
    await waitFor(() => chart.getDataList().length > 0, "loaded quiet history", 2_000);
    assert.deepEqual(chart.getDataList().map(bar => bar.timestamp), history()[0]!.page.candles.map(candle => candle.bucketStart),
      "idle seconds occupy no slots between or after trades");
    if (manual) await act(async () => { chart.setBarSpace(18); chart.scrollToDataIndex(240); });
    const spacing = chart.getBarSpace().bar;
    const timestamp = chart.getDataList()[240]!.timestamp;
    const x = () => (chart.convertToPixel({ timestamp }, { paneId: "candle_pane" }) as { x: number }).x;
    const before = x();
    await show(withTail(NOW, false));
    if (manual) assert.ok(chart.getVisibleRange().to < chart.getDataList().length - 1, "held-only data does not move the chart");
    else assert.ok(chart.getVisibleRange().to >= chart.getDataList().length - 1, "the latest price stays in view during silence");
    await show(withTail(NOW + (appended ? 60_000 : 0), true));
    assert.equal(chart.getBarSpace().bar, spacing, "resuming preserves candle width");
    if (manual) assert.ok(Math.abs(x() - before) <= 1, "a trade preserves the inspected timestamp");
    else assert.ok(chart.getVisibleRange().to >= chart.getDataList().length - 1, "the first live trade becomes visible");
  });
}

for (const width of [390, 1414]) {
  test(`historical gaps consume no slots and real flat-price candles survive at ${width}px`, async t => {
    t.mock.method(Date, "now", () => NOW);
    for (const name of ["clientWidth", "offsetWidth"] as const) t.mock.getter(dom.window.HTMLElement.prototype, name, () => width);
    for (const name of ["clientHeight", "offsetHeight"] as const) t.mock.getter(dom.window.HTMLElement.prototype, name, () => 420);
    const container = dom.document.body.appendChild(dom.document.createElement("div"));
    const root = createRoot(container);
    t.after(async () => { await act(async () => root.unmount()); container.remove(); });
    const source = history()[0]!;
    const candles = [source.page.candles[0]!, source.page.candles[100]!, { ...source.page.candles[299]!, open: "1.5", high: "1.5", low: "1.5", close: "1.5" }];
    await act(async () => root.render(<KLineCoinChart sources={[{ ...source, page: { ...source.page, candles } }]} interval="1m" memeDecimals={9} quoteDecimals={9} quoteUsd={null} quoteSymbol="SUI" latestAvailable label="test" traders={false} migrationAt={candles[0]!.bucketStart + 60_000} />));
    const chart = init(container.querySelector<HTMLElement>("[data-kline-plot]")!)!;
    await waitFor(() => chart.getDataList().length === 3, "three real bars");
    const bars = chart.getDataList();
    assert.deepEqual([Math.min(...bars.map(bar => bar.low)), Math.max(...bars.map(bar => bar.high)), bars.at(-1)!.close], [1, 2, 1.5], "the plotted range includes the earlier high, not just the flat close");
    assert.deepEqual(chart.getDataList().map(bar => bar.timestamp), candles.map(candle => candle.bucketStart));
    assert.deepEqual(chart.getDataList().map(bar => bar.volume), [1, 1, 1]);
    const last = chart.getDataList()[2]!;
    assert.equal(last.open, last.close, "a real flat-price trade remains visible");
    const xs = chart.getDataList().map(({ timestamp }) => (chart.convertToPixel({ timestamp }, { paneId: "candle_pane" }) as { x: number }).x);
    assert.ok(Math.abs((xs[1]! - xs[0]!) - (xs[2]! - xs[1]!)) < 1, "unequal time gaps have equal candle spacing");
    assert.equal(chart.getOverlays({ groupId: "graduation" }).length, 0, "an inactive migration interval is not pinned to a different candle");
  });
}

test("the price tag shows the price now, in view, while an old candle keeps what it traded at", async t => {
  t.mock.method(Date, "now", () => NOW);
  for (const name of ["clientWidth", "offsetWidth"] as const) t.mock.getter(dom.window.HTMLElement.prototype, name, () => 840);
  for (const name of ["clientHeight", "offsetHeight"] as const) t.mock.getter(dom.window.HTMLElement.prototype, name, () => 420);
  const container = dom.document.body.appendChild(dom.document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  // One buy hours ago, when a SUI was $1.20.
  const source = history()[0]!;
  const old = { ...source.page.candles[0]!, high: "1", close: "1", volumeUsd: "1.2" };
  const show = (quoteUsd: string, latest = true) => act(async () => root.render(
    <KLineCoinChart sources={[{ ...source, page: { ...source.page, candles: [old] } }]} interval="1m" memeDecimals={9} quoteDecimals={9} quoteUsd={quoteUsd} quoteSymbol="SUI" latestAvailable={latest} label="test" traders={false} />,
  ));
  await show("1");
  const chart = init(container.querySelector<HTMLElement>("[data-kline-plot]")!)!;
  await waitFor(() => chart.getDataList().length === 1, "the old candle", 2_000);
  const read = () => {
    const { from, to } = chart.getYAxes({ paneId: "candle_pane" })[0]!.getRange();
    const { open, close } = chart.getDataList()[0]!;
    const now = chart.getOverlays({ name: "blastPriceNow" })[0]?.points[0]?.value;
    return { candle: [open, close], now, inView: now !== undefined && from <= now && to >= 1.2 };
  };
  await waitFor(() => read().inView, "a price scale that holds both");
  assert.deepEqual(read(), { candle: [1.2, 1.2], now: 1, inView: true });
  await show("0.7");
  await waitFor(() => read().inView, "the scale follows the price now");
  assert.deepEqual(read(), { candle: [1.2, 1.2], now: .7, inView: true });
  await show("0.7", false);
  assert.equal(read().now, undefined, "no tag while the newest price is not known");
});

test("a live trade on the curve opens at the curve's last price, and the pool's first candle does not", async t => {
  t.mock.method(Date, "now", () => NOW);
  const container = dom.document.body.appendChild(dom.document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const candle = (at: number, price: string) => ({ bucketStart: at, open: price, high: price, low: price, close: price, volumeQuote: 1_000_000_000n, trades: 1 });
  const part = (source: "curve" | "venue", at: number, price: string) => ({ source, observedAt: at, page: { poolKey: `${source}:0x1`, source, venue: source === "curve" ? "blast_curve" : "cetus", interval: "1s", migration: null, candles: [candle(at, price)] } });
  const draws = async (sources: readonly ReturnType<typeof part>[], expected: readonly number[][]) => {
    const trade = { poolKey: "curve:0x1", trade: { cursor: "10:0:1:0", timestampMs: NOW, side: "buy", price: "8", quoteAmount: 1_000_000_000n, memeAmount: 125_000_000n } };
    for (const live of [null, trade]) await act(async () => root.render(<KLineCoinChart sources={sources as unknown as DrawnSeries[]} trade={live as unknown as ComponentProps<typeof KLineCoinChart>["trade"]}
      interval="1s" memeDecimals={9} quoteDecimals={9} quoteUsd={null} quoteSymbol="SUI" latestAvailable label="test" traders={false} />));
    const chart = init(container.querySelector<HTMLElement>("[data-kline-plot]")!)!;
    const drawn = () => JSON.stringify(chart.getDataList().map(({ open, high, low, close }) => [open, high, low, close]));
    await waitFor(() => drawn() === JSON.stringify(expected), `${JSON.stringify(expected)} once the glide ends`, 2_000);
  };
  await draws([part("curve", NOW - 5_000, "5")], [[5, 5, 5, 5], [5, 8, 5, 8]]);
  await draws([part("curve", NOW - 5_000, "5"), part("venue", NOW, "8")], [[5, 5, 5, 5], [8, 8, 8, 8]]);
});

test("a live trade on a coin quiet for weeks closes its candle at today's dollars at once, from the last close, as a reload does, and moves no line", async t => {
  const { KeyLevels, entryPrice } = await import("./key-levels.ts");
  const HOUR = 3_600_000;
  const now = NOW - NOW % HOUR + 60_000;
  t.mock.method(Date, "now", () => now);
  const container = dom.document.body.appendChild(dom.document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  // One buy a month ago, when a SUI was $1.20. It is $0.90 now.
  const old = { bucketStart: now - 60_000 - 720 * HOUR, open: "1", high: "1", low: "1", close: "1", volumeQuote: 1_000_000_000n, volumeUsd: "1.2", trades: 1 };
  const small = { ...old, bucketStart: now - 60_000, high: "1.05", close: "1.05", volumeUsd: "0.9" };
  const trade = { poolKey: "cetus:0x1", trade: { cursor: "10:0:1:0", timestampMs: now, side: "buy", price: "1.05", quoteAmount: 1_000_000_000n, memeAmount: 952_380_952n } };
  const show = async (candles: readonly (typeof old)[], live: typeof trade | null, quoteUsd = "0.9") => {
    const levels = [{ id: "ath", price: "1.5", usd: 1.5e-9 }, { id: "entry", price: entryPrice("1.1", "1000000000", quoteUsd, 9)! }] as const;
    await act(async () => root.render(<KeyLevels value={levels}>
      <KLineCoinChart sources={[{ source: "venue", page: { poolKey: "cetus:0x1", source: "venue", venue: "cetus", interval: "1h", migration: null, candles } }] as DrawnSeries[]} trade={live as ComponentProps<typeof KLineCoinChart>["trade"]}
        interval="1h" memeDecimals={9} quoteDecimals={9} quoteUsd={quoteUsd} quoteSymbol="SUI" latestAvailable label="test" traders={false} />
    </KeyLevels>));
    const chart = init(container.querySelector<HTMLElement>("[data-kline-plot]")!)!;
    await waitFor(() => chart.getDataList().length > 0, "the candles", 2_000);
    const near = (value: number | undefined) => Number(value?.toFixed(6));
    return {
      candles: chart.getDataList().map(({ open, high, low, close }) => [open, high, low, close].map(near)),
      tag: near(chart.getOverlays({ name: "blastPriceNow" })[0]?.points[0]?.value),
      lines: chart.getOverlays({ groupId: "key-levels" }).map(({ points }) => near(points[0]?.value)),
    };
  };
  const lines = [1.5, 1.1], bought = [1.2, 1.2, 1.2, 1.2];
  assert.deepEqual(await show([old], null), { candles: [bought], tag: .9, lines });
  const live = await show([old], trade);
  assert.deepEqual(live, { candles: [bought, [1.2, 1.2, .945, .945]], tag: .945, lines }, "no reload, and no gap from $1.20");
  assert.deepEqual(await show([old, small], null), live);
  assert.deepEqual(await show([old, small], null, "0.8"), { ...live, tag: .84 }, "a tick of the quote coin moves the tag, and no candle");
});

test("the library takes the width a few bars are given", async () => {
  const { FEW_BARS_SPACE } = await import("./kline-model.ts");
  const element = dom.document.body.appendChild(dom.document.createElement("div"));
  const chart = init(element)!;
  chart.setBarSpace(FEW_BARS_SPACE);
  assert.equal(chart.getBarSpace().bar, FEW_BARS_SPACE, "a wider one is ignored and the bars stay at the default");
  dispose(element);
  element.remove();
});

test("today's candle closes at the dollars of the last trade in the coin's list, as the tag, and only a trade moves it", async t => {
  const { WalletTradesProvider, usePublishWalletTrades } = await import("#web/components/launchpad/activity/wallet-trades.tsx");
  const DAY = 86_400_000;
  const today = NOW - NOW % DAY;
  t.mock.method(Date, "now", () => NOW);
  const container = dom.document.body.appendChild(dom.document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  // SUI went from $0.80 to $1.00 over the day's ten trades: $0.90 on average, $1.00 for the last.
  const row = { position: "10:0:1:0", checkpoint: 10, digest: "d", kind: "venue_buy", source: "cetus:0x1", actor: "0x2", lifecycle: null, amounts: { quote: 2_000_000_000n } } as const;
  const rows = [{ ...row, timestampMs: NOW - 1_000, volumeUsd: "2" }, { ...row, position: "9:0:1:0", timestampMs: NOW - 9_000_000, volumeUsd: "1.6" }];
  const Published = ({ list, newest, children }: { list: typeof rows; newest: boolean; children: React.ReactNode }) => { usePublishWalletTrades(list, null, newest); return children; };
  const sources = [{ source: "venue", page: { poolKey: "cetus:0x1", source: "venue", venue: "cetus", interval: "1d", migration: null, candles: [
    { bucketStart: today, open: "2", high: "3", low: "2", close: "3", volumeQuote: 10_000_000_000n, volumeUsd: "9", trades: 10 },
  ] } }] as DrawnSeries[];
  const show = async (quoteUsd: string, list = rows, visit = { id: 1, newest: true }) => {
    await act(async () => root.render(<WalletTradesProvider key={visit.id} deployer={null}><Published list={list} newest={visit.newest}>
      <KLineCoinChart sources={sources} interval="1d" memeDecimals={9} quoteDecimals={9} quoteUsd={quoteUsd} quoteSymbol="SUI" latestAvailable label="test" traders={false} />
    </Published></WalletTradesProvider>));
    const chart = init(container.querySelector<HTMLElement>("[data-kline-plot]")!)!;
    await waitFor(() => chart.getDataList().length === 1, "today's candle", 2_000);
    const { open, close } = chart.getDataList()[0]!;
    return { open, close, tag: chart.getOverlays({ name: "blastPriceNow" })[0]?.points[0]?.value };
  };
  assert.deepEqual(await show("1"), { open: 1.8, close: 3, tag: 3 });
  assert.deepEqual(await show("0.8"), { open: 1.8, close: 3, tag: 3 * .8 });
  assert.deepEqual(await show("0.8", []), { open: 1.8, close: 3, tag: 3 * .8 }, "the list no longer says it, and nobody traded");
  const linked = await show("0.8", rows.slice(1), { id: 2, newest: false });
  assert.equal(linked.close, 3 * .9, "a list opened at an older trade names no last trade: the day's average");
});

test("a line replaces the candles and what joins them, a lone candle stays itself, and an indicator takes the viewer's numbers", async t => {
  const { ChartIndicators, ChartIndicatorSettings, ChartStyle } = await import("./chart-coin.ts");
  const { BLAST_CONTINUITY } = await import("./kline-studies.ts");
  t.mock.method(Date, "now", () => NOW);
  for (const name of ["clientWidth", "offsetWidth"] as const) t.mock.getter(dom.window.HTMLElement.prototype, name, () => 900);
  for (const name of ["clientHeight", "offsetHeight"] as const) t.mock.getter(dom.window.HTMLElement.prototype, name, () => 420);
  const container = dom.document.body.appendChild(dom.document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const show = async (style: "candles" | "line", sources: ReturnType<typeof history>) => {
    await act(async () => root.render(<ChartStyle value={style}><ChartIndicatorSettings value={{ BOLL: [10, 2.5] }}><ChartIndicators value={["BOLL"]}>
      <KLineCoinChart sources={sources} marketCap={false} interval="1m" memeDecimals={9} quoteDecimals={9} quoteUsd="1" quoteSymbol="SUI" latestAvailable={false} label="test" traders={false} />
    </ChartIndicators></ChartIndicatorSettings></ChartStyle>));
    const chart = init(container.querySelector<HTMLElement>("[data-kline-plot]")!)!;
    return { type: chart.getStyles().candle.type, joined: chart.getIndicators().some(({ name }) => name === BLAST_CONTINUITY), bands: chart.getIndicators().find(({ name }) => name === "BOLL")?.calcParams };
  };
  const all = history();
  assert.deepEqual(await show("candles", all), { type: "candle_solid", joined: true, bands: [10, 2.5] });
  assert.deepEqual(await show("line", all), { type: "area", joined: false, bands: [10, 2.5] });
  const one = all.slice(0, 1).map(source => ({ ...source, page: { ...source.page, candles: source.page.candles.slice(0, 1) } }));
  assert.equal((await show("line", one)).type, "candle_solid");
});

test("returning from a suspended coin load restores volume, trader levels and graduation together", async t => {
  const { ChartLevels } = await import("./chart-coin.ts");
  const { BLAST_CONTINUITY, BLAST_FLOOR_VOLUME } = await import("./kline-studies.ts");
  const { BLAST_LEVELS } = await import("./level-study.ts");
  const { LevelControls } = await import("#web/components/launchpad/chart/use-trade-levels.ts");
  t.after(() => installCoinCatalog(withSitePictures(LISTED_COIN_ROWS)));
  installCoinCatalog(LISTED_COIN_ROWS.map(row => ({ ...row, label_cutoffs: { whale_curve_trade_usd: "500", whale_pool_trade_usd: "1000" } })));
  const menu = { place: "pool" } as NonNullable<ContextType<typeof LevelControls>>;
  const media = window.matchMedia;
  t.mock.method(window, "matchMedia", (query: string) => ({ ...media(query), matches: true }));
  t.mock.method(Date, "now", () => NOW);
  for (const name of ["clientWidth", "offsetWidth"] as const) t.mock.getter(dom.window.HTMLElement.prototype, name, () => 390);
  for (const name of ["clientHeight", "offsetHeight"] as const) t.mock.getter(dom.window.HTMLElement.prototype, name, () => 420);
  const container = dom.document.body.appendChild(dom.document.createElement("div"));
  container.dataset.blastUi = ""; // Where the marker's card is drawn.
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const { promise: pending } = Promise.withResolvers<void>();
  function Pending(): never { throw pending; }
  const sources = history();
  const levels = [{ side: "buy", count: 2, value: 1.5, label: "$1.50", group: "Smart Money" }] as const;
  const show = (loading: boolean, marketCap = false) => act(async () => root.render(
    <Suspense fallback="Loading">
      <LevelControls value={menu}><ChartLevels value={levels}>
        <KLineCoinChart sources={sources} marketCap={marketCap} interval="1m" memeDecimals={9} quoteDecimals={9} quoteUsd="1" quoteSymbol="SUI" latestAvailable label="test" traders={false} migrationAt={sources[0]!.page.candles[0]!.bucketStart} />
      </ChartLevels></LevelControls>
      {loading && <Pending />}
    </Suspense>,
  ));
  const verify = () => {
    const chart = init(container.querySelector<HTMLElement>("[data-kline-plot]")!)!;
    assert.equal(chart.getDataList().length, 300);
    assert.deepEqual(chart.getIndicators().map(item => item.name).sort(), [BLAST_FLOOR_VOLUME, BLAST_CONTINUITY, BLAST_LEVELS].sort());
    assert.equal(chart.getOverlays({ groupId: "graduation" }).length, 1);
    return chart;
  };
  await show(false);
  const chart = verify();
  // Exercise the registered renderer, including its final visibility and spacing filters.
  const study = chart.getIndicators().find(item => item.name === BLAST_LEVELS)!;
  const canvas = document.createElement("canvas").getContext("2d")!;
  const point = { timestampMs: 120001, value: 1.5 };
  act(() => {
    study.draw!({
      indicator: { extendData: { ...study.extendData as object, interval: "1m", floor: 0, levels: [{ ...levels[0], group: "Whale", marks: [point] }, { ...levels[0], marks: [point] }] } },
      chart: { getDataList: () => [{ timestamp: 120000, volume: 1 }], getVisibleRange: () => ({ realFrom: 0, realTo: 1 }), getBarSpace: () => ({ halfGapBar: 2 }),
        getStyles: () => chart.getStyles(), getSymbol: () => chart.getSymbol(), getThousandsSeparator: () => chart.getThousandsSeparator(), getDecimalFold: () => chart.getDecimalFold() },
      ctx: canvas, bounding: { width: 320, height: 160 }, xAxis: { convertToPixel: () => 310 }, yAxis: { convertToPixel: () => 80 },
    } as unknown as Parameters<NonNullable<typeof study.draw>>[0]);
  });
  const marker = container.querySelector<HTMLButtonElement>('[aria-label^="Smart Money · Buy"]');
  assert.ok(marker, "the only match on the newest candle is inspectable");
  assert.equal(marker.style.left, (320 - parseFloat(marker.style.width) / 2) + "px");
  act(() => marker.click()); // Read at once: the chart's next frame redraws its own marks.
  const explained = (name: string) => {
    act(() => document.querySelector<HTMLButtonElement>(`[aria-label="What ${name} means"]`)!.click());
    return document.body.textContent!;
  };
  assert.match(explained("Whale"), /One trade of \$1,000 or more\./, "a pool's marker says the pool's size alone");
  assert.match(explained("Smart Money"), /Top 50 by net realized profit on Blast, in profit only\./, "its Smart Money is told as Holders tells it");
  const target = chart.getDom("candle_pane", "main")!;
  t.mock.method(target, "getBoundingClientRect", () => ({ top: 0, height: 395 }));
  const fingers = [{ clientX: 80, clientY: 40, target }, { clientX: 80, clientY: 120, target }];
  const touch = (type: string) => Object.assign(new Event(type, { bubbles: true, cancelable: true }), { touches: fingers, changedTouches: fingers });
  await act(async () => {
    target.dispatchEvent(touch("touchstart"));
    fingers[1]!.clientY += 40;
    target.dispatchEvent(touch("touchmove"));
  });
  const gap = () => verify().getYAxes({ paneId: "candle_pane" })[0]!.gap.bottom;
  assert.equal(gap(), 0, "manual bounds already include the floor");
  await show(true);
  await show(false);
  assert.equal(gap(), 0, "restoring the same chart preserves its manual range");
  // The library writes its high and low marks through this format: "6,343,495" stood beside an axis that says 6.4M.
  const written = (text: string) => verify().getDecimalFold().format(text);
  assert.equal(written("0.000006343"), "0.0₅6343");
  await show(false, true);
  assert.ok((gap() ?? 0) > 0, "switching to market cap reserves space for volume again");
  assert.deepEqual(["6,343,495", "186,714", "-12,345", "$6.3435M", "54.21", "0.00"].map(written), ["$6.3435M", "$186.71K", "−$12.345K", "$6.3435M", "54.21", "0"]);
  await show(false);
  assert.equal(written("6,343,495"), "6,343,495", "a price keeps all its digits");
});

test("on a dollar chart of days, a trade or a tick of the quote coin draws no line again; a new high does, and only today's candle follows it", async t => {
  const { KeyLevels } = await import("./key-levels.ts");
  const { AllTimeHigh } = await import("../../launchpad/chart/use-all-time-high.ts");
  const container = dom.document.body.appendChild(dom.document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const DAY = 86_400_000;
  const today = NOW - NOW % DAY;
  const read = { usd: 8e-9, at: today - 2 * 3_600_000 };
  const show = async (close: string, quoteUsd: string, usd: number, on = true, listed = false) => {
    const high = usd === read.usd ? { usdAt: read.at } : { usdAt: today + 3_600_000, before: [read] };
    const candles = [today - DAY, today].map((bucketStart, index) => ({
      bucketStart, open: "2", high: "3", low: "1", close: index ? close : "2", volumeQuote: 1_000_000_000n, volumeUsd: "2", trades: 1,
    }));
    await act(async () => root.render(<AllTimeHigh value={{ price: "3", usd, listed, ...high }}><KeyLevels value={on ? [{ id: "ath", price: "3", usd }] : []}>
      <KLineCoinChart sources={[{ source: "venue", page: { poolKey: "cetus:0x1", source: "venue", venue: "cetus", interval: "1d", migration: null, candles } }] as DrawnSeries[]}
        interval="1d" memeDecimals={9} quoteDecimals={9} quoteUsd={quoteUsd} quoteSymbol="SUI" latestAvailable label="test" traders={false} />
    </KeyLevels></AllTimeHigh>));
    const chart = init(container.querySelector<HTMLElement>("[data-kline-plot]")!)!;
    const lines = chart.getOverlays({ groupId: "key-levels" });
    assert.equal(lines.length, on ? 1 : 0);
    const bars = chart.getDataList();
    return { id: lines[0]?.id, value: lines[0]?.points[0]!.value, last: bars.at(-1)?.close, tops: bars.map((bar) => bar.high) };
  };
  const first = await show("2", "2", 8e-9);
  assert.deepEqual([first.value, first.tops[0]], [8, 8], "the day of the high would end at $6 by its average rate");
  assert.deepEqual((await show("2", "2", 8e-9, false)).tops, first.tops, "a switch never changes a candle");
  const reloads = t.mock.method(init(container.querySelector<HTMLElement>("[data-kline-plot]")!)!, "resetData");
  const again = await show("2", "2", 8e-9);
  const traded = await show("2.5", "2", 8e-9);
  assert.notEqual(traded.last, first.last, "the trade moved the last candle");
  assert.deepEqual([traded.id, traded.value], [again.id, 8]);
  assert.deepEqual((await show("2.5", "2.2", 8e-9)).id, again.id, "a tick of the quote coin");
  const higher = await show("2.5", "2.2", 9e-9);
  assert.notEqual(higher.id, again.id, "a new high moves the line");
  assert.deepEqual([higher.value, ...higher.tops].map((value) => Number(value!.toFixed(6))), [9, 8, 9], "and today's candle, not the old high's");
  assert.equal(reloads.mock.callCount(), 0, "nothing reloads the chart");
  assert.deepEqual((await show("2", "2", 4e-9, true, true)).tops, [6, 6], "a cached estimate never flattens a listed wick");
});

test("each open limit has its own line, named by its side, at the price it waits for", async t => {
  const { KeyLevels } = await import("./key-levels.ts");
  const container = dom.document.body.appendChild(dom.document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const candles = [{ bucketStart: NOW, open: "2", high: "3", low: "1", close: "2", volumeQuote: 1_000_000_000n, volumeUsd: "2", trades: 1 }];
  await act(async () => root.render(<KeyLevels value={[{ id: "orders", price: "1.5", label: "Buy" }, { id: "orders", price: "2.5", label: "Sell" }]}>
    <KLineCoinChart sources={[{ source: "venue", page: { poolKey: "cetus:0x1", source: "venue", venue: "cetus", interval: "1d", migration: null, candles } }] as DrawnSeries[]}
      interval="1d" memeDecimals={9} quoteDecimals={9} quoteUsd={null} quoteSymbol="SUI" latestAvailable label="test" traders={false} />
  </KeyLevels>));
  const lines = init(container.querySelector<HTMLElement>("[data-kline-plot]")!)!.getOverlays({ groupId: "key-levels" });
  assert.deepEqual(lines.map(({ points, extendData }) => [points[0]!.value, (extendData as { label: string }).label]), [[1.5, "Buy"], [2.5, "Sell"]]);
});

/** A dragged price axis can bring a line's name and the newest candles into the plot's top rows. */
test("a line's name moves off the newest candles to the left edge, up to the plot's top", async t => {
  const { ChartLevels } = await import("./chart-coin.ts");
  const { ChartPeopleTrades } = await import("./chart-people-trades.ts");
  const { KeyLevels } = await import("./key-levels.ts");
  const { BLAST_LEVELS, drawnNameBoxes } = await import("./level-study.ts");
  const { ChartTradeContext } = await import("../../launchpad/chart/chart-trade-context.ts");
  for (const [side, size] of [["clientWidth", 840], ["offsetWidth", 840], ["clientHeight", 420], ["offsetHeight", 420]] as const) t.mock.getter(dom.window.HTMLElement.prototype, side, () => size);
  const candles = Array.from({ length: 60 }, (_, index) => {
    const price = index < 40 ? 1 : 2;
    return { bucketStart: NOW - (60 - index) * 60_000, open: `${price}`, high: `${price + .4}`, low: `${price - .4}`, close: `${price}`, volumeQuote: 1_000_000_000n, trades: 1 };
  });
  const sources = [{ source: "venue", page: { poolKey: "cetus:0x1", source: "venue", venue: "cetus", interval: "1m", migration: null, candles } }] as DrawnSeries[];
  const trade = { trade: null, poolKey: null, receivedAt: null, decimals: 9, symbol: "SUI", placement: "candle" } as const;
  for (const layout of ["readout", "trades", "print"] as const) {
    const container = dom.document.body.appendChild(dom.document.createElement("div"));
    const root = createRoot(container);
    t.after(async () => { await act(async () => root.unmount()); container.remove(); });
    await act(async () => root.render(<ChartTradeContext value={layout === "print" ? trade : null}>
      <ChartPeopleTrades value={layout === "readout" ? null : []}><ChartLevels value={[{ side: "buy", count: 1, value: 1, label: "", group: "Whale", marks: [] }]}>
        <KeyLevels value={[{ id: "entry", price: "2.1", note: "wide as many candles" }]}>
          <KLineCoinChart sources={sources} interval="1m" memeDecimals={9} quoteDecimals={9} quoteUsd={null} quoteSymbol="SUI" latestAvailable label="test" traders={false} />
        </KeyLevels>
      </ChartLevels></ChartPeopleTrades></ChartTradeContext>));
    const chart = init(container.querySelector<HTMLElement>("[data-kline-plot]")!)!;
    await waitFor(() => chart.getDataList().length === 60, "the candles", 2_000);
    const axis = () => chart.getYAxes({ paneId: "candle_pane" })[0]!;
    /** The name as the chart draws it, and the box the marks keep clear of. */
    const name = () => {
      const pane = chart.getSize("candle_pane", "main")!;
      const pixel = (value: number) => axis().convertToPixel(value);
      const [line] = chart.getOverlays({ groupId: "key-levels" });
      const figures = [line!.createPointFigures!({ chart, overlay: line!, coordinates: [{ x: 0, y: pixel(2.1) }], bounding: pane, yAxis: axis() } as unknown as Parameters<NonNullable<NonNullable<typeof line>["createPointFigures"]>>[0])].flat();
      const drawn = (figures.find(figure => figure.type === "text")!.attrs as { x: number }).x;
      const names = (chart.getIndicators({ name: BLAST_LEVELS })[0]!.extendData as { keyNames: () => Parameters<typeof drawnNameBoxes>[1] }).keyNames();
      const [box] = drawnNameBoxes(chart, names, pixel, pane);
      assert.equal(box!.left, drawn, `${layout}: the marks keep clear of the name where it is drawn`);
      return box!;
    };
    const target = chart.getDom("candle_pane", "main")!;
    t.mock.method(target, "getBoundingClientRect", () => ({ top: 0, left: 0, height: chart.getSize("candle_pane", "main")!.height }));
    const drag = async (to: number) => {
      const by = to - axis().convertToPixel(2.1);
      const fingers = [{ clientX: 80, clientY: 140, target }, { clientX: 80, clientY: 220, target }];
      const touch = (type: string) => Object.assign(new Event(type, { bubbles: true, cancelable: true }), { touches: type === "touchend" ? [] : fingers, changedTouches: fingers });
      await act(async () => {
        target.dispatchEvent(touch("touchstart"));
        for (const finger of fingers) finger.clientY += by;
        target.dispatchEvent(touch("touchmove"));
        target.dispatchEvent(touch("touchend"));
      });
      assert.ok(Math.abs(axis().convertToPixel(2.1) - to) < 1, `${layout}: the line stands at ${to} px`);
    };
    await drag(24);
    assert.equal(name().left, 2, `${layout}: the name leaves the candles for the left edge`);
    await drag(60);
    assert.equal(name().left, 2, `${layout}: and lower down too`);
  }
});

test("a shared candle only shows arrows for the group on the pin", async t => {
  const { TraderSignals } = await import("#web/components/blast-ui/blocks/coin/TraderSignals.tsx");
  const { TradeCount } = await import("./TradeCount.tsx");
  const container = dom.document.createElement("div");
  dom.document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const show = (group: "Smart Money" | "Whale") => act(async () => root.render(
    <TraderSignals Count={TradeCount} marks={[{ x: 48, y: 48, bucket: 120000, side: "buy", fills: [
      { group: "Smart Money", side: "buy", timestampMs: 120001 }, { group, side: "sell", timestampMs: 120002 },
    ] }]} />,
  ));
  await show("Whale");
  const button = container.querySelector('[aria-label^="Smart Money · Buy"]');
  assert.match(button?.getAttribute("aria-label") ?? "", /^Smart Money · Buy · .+, Whale · Sell$/);
  // One tag: the side ring is Smart Money's own; the Whale fill adds its corner tag, never its sell to the ring.
  const tag = () => button?.querySelector("[data-trade-side]");
  assert.equal(tag()?.getAttribute("data-trade-side"), "buy");
  assert.ok(tag()?.querySelector('[data-wallet-label="whale"]'));
  await show("Smart Money");
  assert.equal(container.querySelector("[data-trade-side]")?.getAttribute("data-trade-side"), "both");
});

test("the card over a mark says the side in its colour, keeps its explanation behind a button, and draws the coin's logo", async t => {
  const { TraderSignals } = await import("#web/components/blast-ui/blocks/coin/TraderSignals.tsx");
  const { TradeCount } = await import("./TradeCount.tsx");
  const container = dom.document.createElement("div");
  dom.document.body.append(container);
  container.dataset.blastUi = ""; // Where the card is drawn.
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const quote = { amount: "302,464", symbol: "SUI", coinType: "0x2::sui::SUI" };
  await act(async () => root.render(<TraderSignals Count={TradeCount} marks={[{ x: 48, y: 48, bucket: 120000, side: "sell", fills: [
    { group: "Smart Money", side: "sell", timestampMs: 120001, detail: { usd: 78.93, quote, cap: "$20.1K" } },
    { group: "Whale", side: "buy", timestampMs: 120002, detail: { usd: null, quote: { ...quote, symbol: "NOLOGO", coinType: null }, cap: null } },
    { group: "Whale", side: "sell", timestampMs: 120003, hidden: true, detail: { usd: 1_234, quote: { ...quote, amount: "567" }, cap: null } },
    { group: "Whale", side: "sell", timestampMs: 120004, detail: { usd: 1_000, quote: null, cap: null } },
  ] }]} />));
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label^="Smart Money"]')!.click());
  const [sold, bought] = [...dom.document.querySelectorAll('[aria-label="Trades on this candle"] section')];
  for (const [card, side, word] of [[sold, "sell", "Sell"], [bought, "buy", "Buy"]] as const) {
    const said = card!.querySelector(`header [data-side="${side}"]`);
    assert.equal(said?.textContent, word, "the word alone: its arrow is an icon");
    assert.ok(said?.querySelector("svg"));
  }
  assert.ok(sold!.querySelector("[data-coin-mark]"), "a coin with a logo shows it");
  assert.match(sold!.textContent!, /\$78\.93 302,464 SUI/, "and still says its name to a screen reader");
  assert.match(bought!.textContent!, /302,464\u00a0NOLOGO/, "a coin without one keeps its ticker");
  assert.equal(bought!.querySelector("dd [data-side]"), null, "a size nobody knows takes no side's colour");
  const whales = [...dom.document.querySelectorAll('[aria-label="Trades on this candle"] section')].at(-1)!.textContent!;
  assert.match(whales, /••••/, "the viewer hides their balances, and this trade is theirs");
  assert.doesNotMatch(whales, /1,234|567/);
  assert.doesNotMatch(whales, /2 trades ·/, "nor a total it could be worked out from");
  const rule = /Top 50 by net realized profit/;
  assert.doesNotMatch(dom.document.body.textContent!, rule);
  await act(async () => sold!.querySelector<HTMLButtonElement>('[aria-label="What Smart Money means"]')!.click());
  assert.match(dom.document.body.textContent!, rule);
  assert.ok(sold!.isConnected, "the card stays open under its explanation");
});

/** Whale and Smart Money marks said only "+", so nobody could tell two trades from twenty. */
test("a mark of several trades of one group says how many, and one trade says nothing", async t => {
  const { TraderSignals } = await import("#web/components/blast-ui/blocks/coin/TraderSignals.tsx");
  const { TradeCount } = await import("./TradeCount.tsx");
  const container = dom.document.createElement("div");
  dom.document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const badge = async (sides: readonly ("buy" | "sell")[]) => {
    await act(async () => root.render(<TraderSignals Count={TradeCount} marks={[{ x: 48, y: 48, bucket: 120000, side: "buy",
      fills: sides.map((side, index) => ({ group: "Whale", side, timestampMs: 120001 + index })) }]} />));
    const count = container.querySelector<HTMLElement>("[data-count]");
    return { text: count?.textContent, side: count?.dataset.side, name: container.querySelector("button")?.getAttribute("aria-label") ?? "" };
  };
  const four = await badge(["buy", "buy", "buy", "buy"]);
  assert.deepEqual([four.text, four.side], ["4", "buy"]);
  assert.match(four.name, /, 4 trades$/);
  const both = await badge(["buy", "sell"]);
  assert.deepEqual([both.text, both.side], ["2", "both"]);
  assert.equal((await badge(Array.from({ length: 120 }, () => "sell" as const))).text, "99+");
  const one = await badge(["buy"]);
  assert.equal(one.text, undefined);
  assert.doesNotMatch(one.name, /trades/);
});

test("the legend stands on the foot it is given, short of the price axis, and Show all clears the size filter", async t => {
  const { ChartLegend } = await import("#web/components/blast-ui/blocks/coin/ChartLegend.tsx");
  const container = dom.document.createElement("div");
  dom.document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  let cleared = 0;
  const { marksNote } = await import("./marker-filter.ts");
  const hidden = marksNote({ hidden: true, unsized: false }, 10, null);
  const show = (note: LegendNote | null) => act(async () => root.render(
    <ChartLegend signals={[]} note={note} onShowAll={() => { cleared++; }} foot={300} axis={64} />,
  ));
  await show(hidden);
  const legend = container.querySelector<HTMLElement>("[data-chart-legend]")!;
  assert.equal(legend.style.getPropertyValue("--legend-foot"), "300px", "anchored to the pane's foot");
  assert.equal(legend.style.getPropertyValue("--legend-axis"), "72px", "short of the price axis, and only as wide as its chips");
  assert.match(legend.textContent ?? "", /Markers under \$10 hidden/, "the wide form says what the filter left off");
  const button = container.querySelector<HTMLButtonElement>("[data-chart-legend] button")!;
  assert.match(button.textContent ?? "", /Show all/);
  assert.match(button.textContent ?? "", /Mark <\$10/, "the narrow form names the hidden size on its button");
  await act(async () => button.click());
  assert.equal(cleared, 1);
  await show(marksNote({ hidden: false, unsized: false }, 0, "09:12"));
  assert.match(container.textContent ?? "", /Markers since 09:12/);
  assert.equal(container.querySelector("[data-chart-legend] button"), null, "every size is shown already: nothing to press");
  await show(null);
  assert.equal(container.querySelector("[data-chart-legend]"), null, "nothing to say: no legend");
});

test("the chart takes the colours of every theme picked while it is open", async (t) => {
  const { HOME_PALETTES } = await import("#web/components/blast-ui/prefs.ts");
  const { channels, gridOn } = await import("../chart-colors.ts");
  const container = dom.document.body.appendChild(dom.document.createElement("div"));
  container.setAttribute("data-blast-ui", "");
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const themes = Object.entries(HOME_PALETTES).flatMap(([theme, names]) => names.map((name) => ({ theme, name })));
  const pick = ({ theme, name }: (typeof themes)[number]) => { container.dataset.theme = theme; container.dataset.appliedPalette = name; };
  // jsdom reads no stylesheet: each theme gives each token a colour of its own.
  const read = window.getComputedStyle.bind(window);
  const colour = (token: string) => `rgb(${themes.findIndex(({ name }) => name === container.dataset.appliedPalette)}, ${token.length}, ${token.charCodeAt(2)})`;
  t.mock.method(globalThis, "getComputedStyle", (element: HTMLElement) => {
    const token = /^var\((--[\w-]+)\)$/.exec(element.style.color)?.[1];
    return token ? { color: colour(token) } : read(element);
  });
  pick(themes[0]!);
  await act(async () => root.render(
    <KLineCoinChart sources={history()} interval="1m" memeDecimals={9} quoteDecimals={9} quoteUsd={null} quoteSymbol="SUI" latestAvailable label="test" traders={false} />,
  ));
  const chart = init(container.querySelector<HTMLElement>("[data-kline-plot]")!)!;
  for (const theme of [...themes, themes[0]!]) {
    await act(async () => pick(theme));
    const { grid, yAxis, xAxis, crosshair, candle, overlay } = chart.getStyles();
    assert.deepEqual([grid.horizontal.color, yAxis.axisLine.color, xAxis.tickLine.color], Array(3).fill(gridOn(channels(colour("--bg"))!, channels(colour("--ink"))!)), `${theme.name}: lines`);
    assert.deepEqual([yAxis.tickText.color, crosshair.vertical.line.color], Array(2).fill(colour("--muted")), `${theme.name}: numbers`);
    assert.equal(crosshair.horizontal.text.backgroundColor, colour("--ink"), `${theme.name}: the pointer's tag`);
    assert.equal(overlay.text.color, colour("--card"), `${theme.name}: a line's tag`);
    assert.deepEqual([candle.priceMark.last.upColor, candle.priceMark.last.downColor], [colour("--coin-chart-up"), colour("--coin-chart-down")], `${theme.name}: the price now`);
  }
});

test("a theme switch leaves the panes at the heights a reader dragged them to", async (t) => {
  for (const name of ["clientWidth", "offsetWidth"] as const) t.mock.getter(dom.window.HTMLElement.prototype, name, () => 840);
  for (const name of ["clientHeight", "offsetHeight"] as const) t.mock.getter(dom.window.HTMLElement.prototype, name, () => 720);
  const { ChartIndicators } = await import("#web/components/charts/kline/chart-coin.ts");
  const container = dom.document.body.appendChild(dom.document.createElement("div"));
  container.setAttribute("data-blast-ui", "");
  container.dataset.appliedPalette = "blast";
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const on = ["RSI", "MACD"] as const;
  await act(async () => root.render(<ChartIndicators value={on}>
    <KLineCoinChart sources={history()} interval="1m" memeDecimals={9} quoteDecimals={9} quoteUsd={null} quoteSymbol="SUI" latestAvailable label="test" traders={false} />
  </ChartIndicators>));
  const chart = init(container.querySelector<HTMLElement>("[data-kline-plot]")!)!;
  const heights = () => ["pane_VOL", "pane_RSI", "pane_MACD"].map((id) => chart.getSize(id, "main")?.height);
  const usual = heights();
  await act(async () => { chart.setPaneOptions({ id: "pane_VOL", height: 110 }); chart.setPaneOptions({ id: "pane_RSI", height: 150 }); });
  const dragged = heights();
  assert.notDeepEqual(dragged, usual);
  for (const name of ["ethereum", "blast"]) {
    await act(async () => { container.dataset.appliedPalette = name; });
    assert.deepEqual(heights(), dragged, name);
  }
});

test("an inspected candle stays in place past 900 expired seconds until the viewer returns to Latest", async (t) => {
  t.mock.method(Date, "now", () => NOW);
  for (const name of ["clientWidth", "offsetWidth"] as const) t.mock.getter(dom.window.HTMLElement.prototype, name, () => 840);
  for (const name of ["clientHeight", "offsetHeight"] as const) t.mock.getter(dom.window.HTMLElement.prototype, name, () => 420);
  const container = dom.document.body.appendChild(dom.document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const page = history()[0]!.page;
  const candles = Array.from({ length: 1_201 }, (_, i) => ({ ...page.candles[0]!, bucketStart: NOW - (1_200 - i) * 1_000 }));
  const { ChartMarketCapSupply } = await import("#web/components/launchpad/chart/chart-market-cap.ts");
  const show = (from: number, quoteUsd: string | null = null, marketCap = false) => act(async () => root.render(
    <ChartMarketCapSupply value={{ atoms: "1000000000000000000", decimals: 9 }}>
      <KLineCoinChart sources={[{ source: "venue", page: { ...page, interval: "1s", candles: candles.slice(from) } }]}
        interval="1s" memeDecimals={9} quoteDecimals={9} marketCap={marketCap} quoteUsd={quoteUsd} quoteSymbol="SUI" latestAvailable label="test" traders={false} />
    </ChartMarketCapSupply>,
  ));
  await show(0);
  const chart = init(container.querySelector<HTMLElement>("[data-kline-plot]")!)!;
  await waitFor(() => chart.getDataList().length === candles.length, "history", 2_000);
  await act(async () => { chart.setBarSpace(18); chart.scrollToDataIndex(240); });
  const bar = { ...chart.getDataList()[220]! };
  const x = () => (chart.convertToPixel({ timestamp: bar.timestamp }, { paneId: "candle_pane" }) as { x: number }).x;
  const before = x();
  for (const from of [900, 901]) {
    await show(from);
    assert.deepEqual(chart.getDataList().find(item => item.timestamp === bar.timestamp), bar);
    assert.ok(Math.abs(x() - before) <= 1);
    assert.equal(chart.getBarSpace().bar, 18);
  }
  for (const [rate, cap, multiple] of [["2000000000", true, 2e9], ["2", false, 2], ["2000000000", true, 2e9], [null, false, 1]] as const) {
    await show(901, rate, cap);
    const held = chart.getDataList().find(item => item.timestamp === bar.timestamp)!;
    for (const key of ["open", "high", "low", "close"] as const) {
      assert.equal(held[key], bar[key] * multiple, key);
      assert.equal(held[key], chart.getDataList().at(-1)![key], "one unit throughout");
    }
    assert.ok(Math.abs(x() - before) <= 1);
    assert.equal(chart.getBarSpace().bar, 18);
  }
  await act(async () => chart.scrollToRealTime());
  await show(902);
  assert.equal(chart.getDataList().length, candles.length - 902);
  assert.equal(chart.getDataList().at(-1)?.timestamp, NOW);
  assert.ok(chart.getVisibleRange().to >= chart.getDataList().length - 1);
});

test("a candle held with the arrows stays the one read after it leaves the range, also when history or the unit changes", async (t) => {
  t.mock.method(Date, "now", () => NOW);
  for (const name of ["clientWidth", "offsetWidth"] as const) t.mock.getter(dom.window.HTMLElement.prototype, name, () => 840);
  for (const name of ["clientHeight", "offsetHeight"] as const) t.mock.getter(dom.window.HTMLElement.prototype, name, () => 420);
  const container = dom.document.body.appendChild(dom.document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const page = history()[0]!.page;
  const candles = Array.from({ length: 32 }, (_, i) => ({ ...page.candles[0]!, bucketStart: NOW - (31 - i) * 1_000 }));
  const show = (shown: typeof candles, quoteUsd: string | null = null) => act(async () => root.render(
    <KLineCoinChart sources={[{ source: "venue", page: { ...page, interval: "1s", candles: shown } }]}
      interval="1s" memeDecimals={9} quoteDecimals={9} quoteUsd={quoteUsd} quoteSymbol="SUI" latestAvailable label="test" traders={false} />,
  ));
  await show(candles.slice(0, 30));
  const plot = container.querySelector<HTMLElement>("[data-kline-plot]")!;
  await waitFor(() => init(plot)!.getDataList().length === 30, "history", 2_000);
  await act(async () => { plot.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Home", bubbles: true })); });
  const read = () => container.querySelector("[data-kline-spoken] time")?.getAttribute("datetime");
  const first = new Date(candles[0]!.bucketStart).toISOString();
  assert.equal(read(), first);
  await show(candles.slice(1, 31));
  assert.equal(read(), first, "it left the range");
  await show(candles.slice(1, 31).map((candle, i) => i === 3 ? { ...candle, high: "7", close: "7" } : candle));
  assert.equal(read(), first, "an older candle was corrected");
  await show(candles.slice(1, 31), "2");
  assert.equal(read(), first, "the unit changed");
});

/** A live chart of the seconds from 0 to 60, whose older ones come when the test answers. */
async function olderPlot(t: TestContext) {
  for (const name of ["clientWidth", "offsetWidth"] as const) t.mock.getter(dom.window.HTMLElement.prototype, name, () => 840);
  for (const name of ["clientHeight", "offsetHeight"] as const) t.mock.getter(dom.window.HTMLElement.prototype, name, () => 420);
  const { useOlderSeconds } = await import("#web/components/launchpad/chart/use-older-seconds.ts");
  const { ChartOlder } = await import("./chart-coin.ts");
  const [pool] = history();
  const at = (second: number) => ({ ...pool!.page.candles[0]!, bucketStart: Math.floor(NOW / 60_000) * 60_000 + second * 1_000, open: "0.001", high: "0.001", low: "0.001", close: "0.001", trades: 1 });
  const range = (from: number, to: number) => Array.from({ length: to - from }, (_, index) => at(from + index));
  const asked: { to: number; limit: number; answer: (page: { candles: ReturnType<typeof at>[]; through: number } | null) => void }[] = [];
  const read = (_: string, { to, limit }: { to: number; limit: number }) => new Promise<{ candles: ReturnType<typeof at>[]; through: number } | null>((answer) => { asked.push({ to, limit, answer }); });
  function Live({ live }: Readonly<{ live: ReturnType<typeof at>[] }>) {
    const [venue] = useState({ state: "available", provenance: { timestampMs: NOW }, data: { ...pool!.page, interval: "1s", source: "venue", candles: live, truncated: true } });
    const { state, older } = useOlderSeconds({ key: "1s|live", curve: { state: "loading" }, venue, migration: null } as never, true, read);
    const page = (state.venue as unknown as typeof venue).data;
    return <ChartOlder value={older}><KLineCoinChart sources={[{ source: "venue", page: page as never }]} interval="1s" memeDecimals={9} quoteDecimals={9} quoteUsd={null} quoteSymbol="SUI" latestAvailable label="test" traders={false} /></ChartOlder>;
  }
  const container = dom.document.body.appendChild(dom.document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(<Live live={range(0, 60)} />));
  const chart = init(container.querySelector<HTMLElement>("[data-kline-plot]")!)!;
  const x = (second: number) => (chart.convertToPixel({ timestamp: at(second).bucketStart }, { paneId: "candle_pane" }) as { x: number }).x;
  await waitFor(() => asked.length === 1, "the first page, as the tape holds too few to fill the plot", 2_000);
  assert.deepEqual([asked[0]!.to, asked[0]!.limit], [at(0).bucketStart, 500]);
  return { asked, chart, range, x };
}

test("a few older seconds, the pool's first, join without moving or widening the ones in view", async (t) => {
  const { asked, chart, range, x } = await olderPlot(t);
  const opened = [x(0), x(59), chart.getBarSpace().bar];
  await act(async () => { asked[0]!.answer({ candles: range(-5, 0), through: NOW }); });
  await waitFor(() => chart.getDataList().length === 65, "every second once", 2_000);
  const joined = [x(0), x(59), chart.getBarSpace().bar];
  joined.forEach((value, index) => assert.ok(Math.abs(value - opened[index]!) <= 1, `${opened} moved to ${joined}`));
});

test("a live chart asks for older seconds as the viewer nears them, and holds the view while they join", async (t) => {
  const { asked, chart, range, x } = await olderPlot(t);
  const opened = [x(0), x(59), chart.getBarSpace().bar];
  assert.ok(opened[2]! <= 6.5, "as wide as they stay once the older ones are here");
  await act(async () => { asked[0]!.answer({ candles: range(-500, 0), through: NOW }); });
  await waitFor(() => chart.getDataList().length === 560, "every second once", 2_000);
  const joined = [x(0), x(59), chart.getBarSpace().bar];
  joined.forEach((value, index) => assert.ok(Math.abs(value - opened[index]!) <= 1, `${opened} moved to ${joined}`));
  assert.equal(asked.length, 1, "a screen of older ones is enough");
  await act(async () => chart.scrollToDataIndex(130));
  await waitFor(() => asked.length === 2, "the next page", 2_000);
  const spot = x(-450);
  await act(async () => { asked[1]!.answer({ candles: range(-700, -480), through: NOW }); });
  await waitFor(() => chart.getDataList().length === 760, "the page's repeat drawn once", 2_000);
  assert.ok(Math.abs(x(-450) - spot) <= 1, `the candle in view moved from ${spot} to ${x(-450)}`);
  await act(async () => chart.scrollToDataIndex(60));
  await waitFor(() => chart.getVisibleRange().realFrom === 0, "the first trade in view", 2_000);
  assert.equal(asked.length, 2, "nothing before the first trade");
});

/** A real chart 840 px wide over `count` candles a minute apart, each closing 1% over the one before. */
async function plotted(t: TestContext, count: number) {
  const { ChartGoal, ChartPriceAxis } = await import("./chart-coin.ts");
  t.mock.method(Date, "now", () => NOW);
  const container = dom.document.body.appendChild(dom.document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  for (const [side, size] of [["clientWidth", 840], ["offsetWidth", 840], ["clientHeight", 420], ["offsetHeight", 420]] as const) t.mock.getter(dom.window.HTMLElement.prototype, side, () => size);
  const page = history()[0]!.page;
  const price = (i: number) => (1.01 ** i).toFixed(9);
  // A stretch of ten minutes without a trade before the last fifty.
  const at = (i: number) => NOW - (count - 1 - i + (i < count - 50 ? 10 : 0)) * 60_000;
  const candles = Array.from({ length: count }, (_, i) => ({ ...page.candles[0]!, bucketStart: at(i), open: price(i), close: price(i), low: price(i), high: price(i) }));
  const control: { current: ((auto: boolean) => void) | null } = { current: null };
  const show = (scale: "plain" | "percent" | "log", goal: ContextType<typeof ChartGoal> = null) => act(async () => root.render(
    <ChartPriceAxis value={{ scale, follows: () => {}, control }}><ChartGoal value={goal}>
      <KLineCoinChart sources={[{ source: "venue", page: { ...page, candles } }]} interval="1m" memeDecimals={9} quoteDecimals={9} quoteUsd={null} quoteSymbol="SUI" latestAvailable label="test" traders={false} />
    </ChartGoal></ChartPriceAxis>));
  await show("plain");
  const chart = init(container.querySelector<HTMLElement>("[data-kline-plot]")!)!;
  await waitFor(() => chart.getDataList().length >= count, "the candles", 2_000);
  const axis = () => chart.getYAxes({ paneId: "candle_pane" })[0]!;
  const x = (dataIndex: number) => [chart.convertToPixel([{ dataIndex }], { paneId: "candle_pane" })].flat()[0]!.x!;
  return { chart, show, axis, x, at, control: () => control.current! };
}

test("percent counts from the first candle that is on screen, with room after the newest one and after a pan of a held axis", async t => {
  const { chart, show, axis, x, control } = await plotted(t, 400);
  const zero = () => {
    const { from, range, realFrom, realRange } = axis().getRange();
    return from + (0 - realFrom) / realRange * range;
  };
  const first = () => {
    const bars = chart.getDataList();
    return bars[bars.findIndex((_, index) => x(index) + chart.getBarSpace().halfGapBar > 0)]!.close;
  };
  await show("percent");
  await act(async () => chart.setOffsetRightDistance(300));
  await waitFor(() => Math.abs(zero() / first() - 1) < 1e-6 || null, "0% at the first candle on screen", 2_000);
  await act(async () => control()(false));
  const held = axis().getRange(), before = first();
  await act(async () => chart.scrollByDistance(60));
  await waitFor(() => first() !== before || null, "another first candle", 2_000);
  const labels = () => axis().getTicks().filter(({ text }) => text).map(({ value, text }) => ({ text, said: Number(text.replace("\u2212", "-").replace(/[+%,]/g, "")), change: (Number(value) / first() - 1) * 100 }));
  await waitFor(() => labels().length > 1 && labels().every(({ said, change }) => Math.abs(said - change) < .6) || null, "every number counts from it", 2_000);
  assert.ok(Math.abs(axis().getRange().from - held.from) < 1e-9, "the prices at both ends hold still");
});

test("a date goes to its own candle, or the next one after a stretch without trades, once every pool has answered", async t => {
  const { chart, show, x, at } = await plotted(t, 400);
  for (const [asked, landed] of [[at(100) + 30_000, at(100)], [at(349) + 5 * 60_000, at(350)], [at(0) - 86_400_000, at(0)]] as const) {
    const went: number[] = [];
    let older = 0;
    const goal = { at: asked };
    const asking = (waiting: boolean) => ({ goal, waiting, older: () => { older++; return waiting; }, done: (candle: number) => { went.push(candle); } });
    await show("plain", asking(true));
    if (asked < at(0)) {
      await waitFor(() => older > 0 || null, "it asks for older ones");
      assert.deepEqual(went, [], "a pool that has not answered can have older candles");
    }
    await show("plain", asking(false));
    await waitFor(() => went.length > 0, "the chart to go there", 2_000);
    assert.deepEqual(went, [landed]);
    const index = chart.getDataList().findIndex(({ timestamp }) => timestamp === landed);
    if (landed !== at(0)) await waitFor(() => Math.abs(x(index) - 390) < 60 || null, "it stands in the middle", 2_000);
    await show("plain");
  }
});

test("a log axis writes a price far under the ones in view, a plain one keeps its decimals", async () => {
  const { unitText } = await import("./kline-studies.ts");
  assert.equal(unitText("normal:log", 0.00000000000000000012, 4), "0.00000000000000000012");
  assert.equal(unitText("normal", 0.00000000000000000012, 4), "0.0000");
});
