import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import { installNoopCanvas, installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

// A viewer 14 hours ahead of UTC, so a day in their own zone is never UTC's by chance.
process.env.TZ = "Pacific/Kiritimati";
const dom = installTestDom();
installNoopCanvas(dom);
const { act, useState } = await import("react");
const { createRoot, hydrateRoot } = await import("react-dom/client");
const { renderToStaticMarkup, renderToString } = await import("react-dom/server");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const hook = registerHooks({ resolve(specifier, context, next) {
  if (specifier === "./TradingViewChart" && context.parentURL?.endsWith("/charts/PoolCandleChart.tsx")) return {
    shortCircuit: true,
    url: `data:text/javascript,${encodeURIComponent(`import React from ${JSON.stringify(import.meta.resolve("react"))}; import { distinctTicks } from ${JSON.stringify(new URL("../../charts/tradingview-model.ts", import.meta.url).href)}; export const VOLUME_SCALE = 'volume'; export const MIGRATION_LABEL_ROOM_PX = 72; export function TradingViewChart({series, priceFormatter, onProject, projectionKey, latestPrice, preview, timeline}) {
      React.useLayoutEffect(() => {
        let settled = false;
        const handle = {
          chart: {
            timeScale: () => ({ getVisibleLogicalRange: () => ({from: 0, to: 12}), options: () => ({ barSpacing: 8 }), timeToCoordinate: time => series[0]?.data.some(point => point.time === time) ? Number((settled ? undefined : document.documentElement.dataset.testSyncCandleX) ?? document.documentElement.dataset.testCandleX ?? 83) : null, width: () => 100 }),
            panes: () => series.some(s => s.pane === 1) ? [{}, {}] : [{}],
            paneSize: () => ({ width: 100, height: 140 })
          },
          series: series.map(s => ({ priceToCoordinate: price => s.data.some(point => price === (point.close ?? point.value)) ? 40 : null }))
        };
        onProject(handle, false);
        if (document.documentElement.dataset.testProjectionSettled !== "false") {
          let mounted = true;
          queueMicrotask(() => { if (mounted) { settled = true; onProject(handle, true); } });
          return () => { mounted = false; };
        }
      }, [series, projectionKey]);
      return React.createElement('div', {'data-extra-slots':timeline?.length, 'data-latest-series': latestPrice?.seriesIndex, 'data-latest-label': latestPrice?.label, 'data-axis-ticks': distinctTicks([0, 100], priceFormatter).join('|'), 'data-series': series.map(s=>s.type).join(','), 'data-tags': series.map(s=>String(s.options?.lastValueVisible)).join(','), 'data-points': series[0]?.data.map(p => p.time + ':' + priceFormatter(p.value ?? p.close)).join(','), 'data-last-points': series.at(-1)?.data.map(p => p.time + ':' + priceFormatter(p.value ?? p.close)).join(',')}, preview); }`)}`,
  };
  return next(specifier, context);
} });
const { chartKey, chartRequest } = await import("./chart-model.ts");
const { ChartTradeContext } = await import("./chart-trade-context.ts");
const { WalletTradesProvider, usePublishWalletTrades } = await import("../activity/wallet-trades.tsx");
const { ChartView } = await import("./ChartView.tsx");
const { PoolCandleChart } = await import("../../charts/PoolCandleChart.tsx");
hook.deregister();

test("pool chart axis, latest tag and candle follow the selected unit", async () => {
  const at = 1_790_337_600_000;
  const page = { poolKey: "blast_curve:0x1", source: "curve" as const, venue: "blast_curve" as const, interval: "5m" as const, migration: null, candles: [
    { bucketStart: at, open: "2", high: "2", low: "2", close: "2", volumeQuote: 20n, volumeMeme: 10n, volumeUsd: null, buys: 1, sells: 0, trades: 1 },
  ] };
  const container = dom.document.createElement("div");
  dom.document.body.append(container);
  const root = createRoot(container);
  const chart = (marketCap: boolean, data = page) => <PoolCandleChart compact marketCap={marketCap} memeDecimals={9} quoteDecimals={9} quoteUsd="600" quoteSymbol="SUI" sources={[{ source: "curve", page: data }]} />;
  const shown = () => [
    container.querySelector("[data-points]")?.getAttribute("data-points")?.split(":").at(-1),
    container.querySelector("[data-latest-label]")?.getAttribute("data-latest-label"),
    container.querySelector("[data-chart-latest-price]")?.textContent,
  ];
  try {
    await act(async () => root.render(chart(true)));
    assert.deepEqual(shown(), ["$1.2K", "$1.2K", "$1.2K"]);
    await act(async () => root.render(chart(false)));
    assert.deepEqual(shown(), ["$1200", "$1,200", "1,200"]);
    const narrow = { ...page, candles: [{ ...page.candles[0]!, high: "2.005" }] };
    await act(async () => root.render(chart(true, narrow)));
    assert.equal(container.querySelector("[data-axis-ticks]")?.getAttribute("data-axis-ticks"), "$1200|$1203");
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

test("an open chart keeps its initial saved controls until it is mounted again", async () => {
  const { useChartPreference } = await import("./chart-preferences.ts");
  const key = "blast.coin-chart.controls";
  function Probe({ render }: { render: number }) {
    return <output>{useChartPreference("controls")} / {render}</output>;
  }
  const node = dom.document.createElement("div");
  dom.document.body.append(node);
  const root = createRoot(node);
  try {
    dom.window.localStorage.setItem(key, "?range=all");
    await act(async () => root.render(<Probe key="open" render={1} />));
    dom.window.localStorage.setItem(key, "?range=24h");
    await act(async () => root.render(<Probe key="open" render={2} />));
    assert.equal(node.textContent, "?range=all / 2");
    await act(async () => root.render(<Probe key="fresh" render={3} />));
    assert.equal(node.textContent, "?range=24h / 3");
  } finally {
    await act(async () => root.unmount());
    dom.window.localStorage.removeItem(key);
    node.remove();
  }
});

test("changing the interval leaves an untouched range at its coin default", async () => {
  const { preferredChartControls } = await import("./chart-model.ts");
  const { saveChartControls } = await import("./chart-preferences.ts");
  const key = "blast.coin-chart.controls";
  try {
    saveChartControls({ interval: "5m", range: "all" }, { interval: "15m", range: "all" }, "blast_curve:0xpicked");
    const saved = dom.window.localStorage.getItem(key) ?? "";
    assert.equal(saved, "interval.all=15m&coin.e%3A0xpicked=all%7E15m");
    assert.deepEqual(preferredChartControls(saved, "", { interval: "5m", range: "24h" }, "blast_curve:0xother"), {
      interval: "5m",
      range: "24h",
    });
  } finally {
    dom.window.localStorage.removeItem(key);
  }
});

test("a link's range and interval open the chart when nothing is saved", async (t) => {
  const { useCoinChartControls } = await import("./chart-preferences.ts");
  const key = "blast.coin-chart.controls";
  const original = window.location.href;
  const node = dom.document.createElement("div");
  dom.document.body.append(node);
  const root = createRoot(node);
  t.after(async () => {
    await act(async () => root.unmount());
    node.remove();
    window.localStorage.removeItem(key);
    window.history.replaceState(null, "", original);
  });
  function Probe() {
    const { controls, ready } = useCoinChartControls(true, "cetus:0xpool", { range: "24h", interval: "5m" }, false);
    return <p>{ready ? `${controls.range} / ${controls.interval}` : "waiting"}</p>;
  }
  for (const [search, shown] of [
    ["?interval=5m&range=all", "all / 5m"],
    ["?interval=15m&range=all", "all / 15m"],
    ["?interval=5m&range=24h", "24h / 5m"],
    ["", "24h / 5m"],
  ] as const) {
    window.localStorage.removeItem(key);
    window.history.replaceState(null, "", search || window.location.pathname);
    await act(async () => root.render(<Probe key={search} />));
    assert.equal(node.textContent, shown, search);
  }
  // The link still wins over a saved choice.
  window.localStorage.setItem(key, "interval=1h&range=7d");
  window.history.replaceState(null, "", "?interval=15m&range=all");
  await act(async () => root.render(<Probe key="saved" />));
  assert.equal(node.textContent, "all / 15m");
});

test("compact style controls keep one chart, with no last-trade line above it", async () => {
  const poolKey = "blast_curve:0x1";
  const venuePoolKey = `bluefin:0x${"a7".repeat(32)}`;
  const page = { poolKey, source: "curve" as const, venue: "blast_curve" as const, interval: "1m" as const, migration: null, candles: [{ bucketStart: 1_790_337_600_000, open: "1", high: "2", low: "1", close: "2", volumeQuote: 20n, volumeMeme: 10n, volumeUsd: null, buys: 1, sells: 0, trades: 1 }] };
  const container = dom.document.createElement("div");
  dom.document.body.append(container);
  const root = createRoot(container);
  const router = { push() {} };
  try {
    const controls = { interval: "1m", range: "all" } as const;
    const buy = { cursor: "1:0:1:0", side: "buy" as const, timestampMs: 1_790_337_600_000, price: "2", memeAmount: 9_631_238_640_097n, quoteAmount: 100_000_000n };
    const actor = `0x${"11".repeat(32)}`;
    const walletRows: readonly ActivityRow[] = [{
      kind: "curve_sell", source: "user", actor, lifecycle: null,
      labels: ["whale"], position: "2:0:2:0", checkpoint: 1, digest: "trade",
      timestampMs: 1_790_337_621_000, amounts: { quote: 20n, meme: 10n },
    }];
    function Tape() {
      usePublishWalletTrades(walletRows);
      return null;
    }
    const receipts = new Map<string, number>();
    const receivedAt = (cursor: string) => {
      if (!receipts.has(cursor)) receipts.set(cursor, performance.now());
      return receipts.get(cursor)!;
    };
    const compactChart = (hidden: readonly "curve"[], trade: Omit<typeof buy, "side"> & { side: "buy" | "sell" } = buy, market = poolKey, close = "2", traded = 1) => (
      <AppRouterContext value={router as never}>
      <WalletTradesProvider deployer={actor}><Tape /><ChartTradeContext value={{ trade, poolKey: market, receivedAt: receivedAt(trade.cursor), decimals: 9, symbol: "SUI", placement: "headline" }}>
      <ChartView
        compact
        source={{ expected: null, curvePoolKey: poolKey, venuePoolKey, migration: null, symbol: "PIP", quoteSymbol: "SUI", memeDecimals: 9, quoteDecimals: 9, opening: { timestampMs: 1_790_337_617_000, price: "0.5" } }}
        quoteUsd="0.70"
        state={{
          key: "1m|all",
          curve: { state: "available", data: { ...page, candles: Array.from({ length: traded }, (_, i) => ({ ...page.candles[0]!, bucketStart: page.candles[0]!.bucketStart - (traded - 1 - i) * 60_000, close })) }, provenance: { source: "blast-infra", network: "localnet", deployment: "fixture", checkpoint: 1, timestampMs: 1_790_337_631_000, observedAt: 1_790_337_631_000, lagMs: 0 } },
          venue: null,
          migration: null,
        }}
        controls={controls}
        request={chartRequest(controls, 1_790_337_660_000)}
        hidden={hidden}
        pending={false}
        onControls={() => {}}
        onToggle={() => {}}
        onRefresh={() => {}}
      /></ChartTradeContext></WalletTradesProvider>
      </AppRouterContext>
    );
    const render = (...args: Parameters<typeof compactChart>) => act(async () => root.render(compactChart(...args)));
    assert.doesNotMatch(renderToStaticMarkup(compactChart([])), /data-kline-plot/, "the chart loads in the browser only");
    await render([], buy, poolKey, "2", 0);
    assert.equal(container.querySelector("[data-kline-plot]"), null);
    await render([]);
    assert.equal(container.querySelector("[data-stream-notice]"), null);
    assert.equal(container.querySelector("[data-chart-last-trade]"), null, "a trade the page names in its header has no second line above the chart");
    assert.equal(container.querySelectorAll("[data-kline-plot]").length, 1);
    assert.equal(container.querySelector('[aria-label="Chart style"]'), null, "a handful of trades still draws candles, so there is no style picker");
    await render([], buy, poolKey, "2", 10);
    const plot = () => container.querySelector("[data-kline-plot]")!;
    const toggle = container.querySelector<HTMLButtonElement>('button[role="switch"]')!;
    const originalPlot = plot();
    assert.equal(toggle.getAttribute("aria-checked"), "false", "a first visit leaves other people's trades off the candles");
    await act(async () => toggle.click());
    assert.equal(toggle.getAttribute("aria-checked"), "true");
    assert.equal(dom.window.localStorage.getItem("blast.coin-chart.wallet-tags"), "shown");
    assert.equal(plot(), originalPlot, "showing wallet tags keeps the chart");
    await act(async () => toggle.click());
    assert.equal(toggle.getAttribute("aria-checked"), "false");
    assert.equal(dom.window.localStorage.getItem("blast.coin-chart.wallet-tags"), "hidden");
    assert.equal(toggle.closest("[data-compact-chart] > :first-child") !== null, true, "Traders sits in the chart's one control row");
    assert.equal(container.querySelector('[aria-label="Chart style"]'), null, "no style picker");
    assert.equal(container.querySelector('[aria-label="Bluefin pool candles"]'), null);
    assert.equal(container.querySelector('button[aria-label="Source details"]'), null);
    assert.doesNotMatch(container.textContent ?? "", new RegExp(venuePoolKey));
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

test("one click on an interval button changes the candles; Live has none", async () => {
  const poolKey = "blast_curve:0x1";
  const candle = { bucketStart: 1_790_337_600_000, open: "1", high: "2", low: "1", close: "2", volumeQuote: 20n, volumeMeme: 10n, volumeUsd: null, buys: 1, sells: 0, trades: 1 };
  const page = { poolKey, source: "curve" as const, venue: "blast_curve" as const, interval: "5m" as const, migration: null, candles: Array.from({ length: 12 }, (_, i) => ({ ...candle, bucketStart: candle.bucketStart + i * 300_000 })) };
  const container = dom.document.createElement("div");
  dom.document.body.append(container);
  const root = createRoot(container);
  const picked: unknown[] = [];
  const chart = (controls: { interval: "5m" | "1s"; range: "all" | "live" }) => (
    <AppRouterContext value={{ push() {} } as never}>
      <ChartView
        compact
        source={{ expected: null, curvePoolKey: poolKey, venuePoolKey: null, migration: null, symbol: "PIP", quoteSymbol: "SUI", memeDecimals: 9, quoteDecimals: 9 }}
        quoteUsd="0.70"
        state={{ key: `${controls.interval}|${controls.range}`, curve: { state: "available", data: page, provenance: { source: "blast-infra", network: "localnet", deployment: "fixture", checkpoint: 1, timestampMs: 1_790_341_200_000, observedAt: 1_790_341_200_000, lagMs: 0 } }, venue: null, migration: null }}
        controls={controls}
        request={chartRequest(controls, 1_790_341_260_000)}
        hidden={[]}
        pending={false}
        onControls={(next) => picked.push(next)}
        onToggle={() => {}}
        onRefresh={() => {}}
      />
    </AppRouterContext>
  );
  try {
    await act(async () => root.render(chart({ interval: "5m", range: "all" })));
    const group = container.querySelector('[aria-label="Candle interval"]');
    assert.ok(group, "the intervals are one row of buttons");
    // The kit's `tight` look squeezes them and marks the picked one with a grey fill of its own.
    assert.ok(!group.classList.contains("tight") && group.querySelector(".k-thumb"), "in even steps, over the mark that slides");
    const hour = [...group.querySelectorAll("button")].find((button) => button.textContent === "1h")!;
    await act(async () => hour.click());
    assert.deepEqual(picked, [{ interval: "1h", range: "all" }], "one click, no picker to open or close");
    await act(async () => root.render(chart({ interval: "1s", range: "live" })));
    assert.equal(container.querySelector('[aria-label="Candle interval"]'), null, "Live has one interval, so no buttons");
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

test("opening the chart's picker focuses its card, not its first field (focusing a field scrolled the page)", async () => {
  const poolKey = "blast_curve:0x1";
  const candle = { bucketStart: 1_790_337_600_000, open: "1", high: "2", low: "1", close: "2", volumeQuote: 20n, volumeMeme: 10n, volumeUsd: null, buys: 1, sells: 0, trades: 1 };
  const page = { poolKey, source: "curve" as const, venue: "blast_curve" as const, interval: "5m" as const, migration: null, candles: [candle] };
  const container = dom.document.createElement("div");
  container.setAttribute("data-blast-ui", "");
  dom.document.body.append(container);
  const root = createRoot(container);
  const controls = { interval: "5m" as const, range: "all" as const };
  try {
    await act(async () => root.render(
      <AppRouterContext value={{ push() {} } as never}>
        <ChartView
          compact
          source={{ expected: null, curvePoolKey: poolKey, venuePoolKey: null, migration: null, symbol: "PIP", quoteSymbol: "SUI", memeDecimals: 9, quoteDecimals: 9 }}
          quoteUsd="0.70"
          state={{ key: "5m|all", curve: { state: "available", data: page, provenance: { source: "blast-infra", network: "localnet", deployment: "fixture", checkpoint: 1, timestampMs: 1_790_341_200_000, observedAt: 1_790_341_200_000, lagMs: 0 } }, venue: null, migration: null }}
          controls={controls}
          request={chartRequest(controls, 1_790_341_260_000)}
          hidden={[]}
          pending={false}
          onControls={() => {}}
          onToggle={() => {}}
          onRefresh={() => {}}
        />
      </AppRouterContext>,
    ));
    const trigger = container.querySelector<HTMLButtonElement>("button.filterTrigger")!;
    assert.ok(trigger, "the range picker's button");
    await act(async () => trigger.click());
    const focused = await waitFor(() => dom.document.activeElement !== dom.document.body && dom.document.activeElement, "focus moves into the picker");
    assert.ok(focused.matches("[role=dialog]") && focused.querySelector("select"), `focus lands on the card holding the fields, not ${focused.outerHTML.slice(0, 80)}`);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

test("Live draws candles on every screen with the newest trade as the flag on the chart", async (t) => {
  const start = 1_800_000_000_000;
  const now = start;
  t.mock.method(Date, "now", () => now);
  const poolKey = "blast_curve:0x1";
  const candle = (bucketStart: number, close: string) => ({
    bucketStart, open: close, high: close, low: close, close, volumeQuote: 20n, volumeMeme: 10n, volumeUsd: null, buys: 1, sells: 0, trades: 1,
  });
  const page = {
    poolKey, source: "curve" as const, venue: "blast_curve" as const, interval: "1s" as const, migration: null,
    candles: [candle(start - 300_000, "91"), candle(start - 299_000, "92")],
  };
  const provenance = { source: "blast-infra" as const, network: "localnet" as const, deployment: "fixture", checkpoint: 1, timestampMs: start, observedAt: start, lagMs: 0 };
  const controls = { interval: "1s", range: "live" } as const;
  const container = dom.document.createElement("div");
  const root = createRoot(container);
  t.after(() => act(async () => root.unmount()));
  const noRows: readonly ActivityRow[] = [];
  function TradeHistory({ row }: Readonly<{ row: ActivityRow | null }>) {
    usePublishWalletTrades(noRows, row);
    return null;
  }
  const render = (trade: { cursor: string; timestampMs: number; side: "buy"; price: string; quoteAmount: bigint; memeAmount: bigint } | null = null, history: ActivityRow | null = null, graduated?: "traded" | "quiet") => {
    const migration = graduated ? {
      cursor: "1:0:0:0", timestampMs: now - (graduated === "quiet" ? 315_000 : 65_000) + 550,
      curvePoolKey: poolKey, venuePoolKey: `cetus:0x${"c3".repeat(32)}`,
    } : null;
    const checkpoint = { ...provenance, observedAt: now, timestampMs: now };
    const curve = { ...page, migration, candles: trade ? [candle(trade.timestampMs, trade.price)] : page.candles };
    const venue = migration && (graduated === "traded" ? {
      state: "available" as const, provenance: checkpoint,
      data: { ...page, poolKey: migration.venuePoolKey, source: "venue" as const, venue: "cetus" as const, migration, candles: [candle(now - 65_000, "93")] },
    } : { state: "empty" as const, provenance: checkpoint });
    return act(async () => root.render(
    <WalletTradesProvider deployer={null}><TradeHistory row={history} /><ChartTradeContext value={{ trade, poolKey, receivedAt: trade ? performance.now() : null, decimals: 9, symbol: "SUI", placement: "candle" }}><ChartView
      compact
      livePreset
      source={{ expected: null, curvePoolKey: poolKey, venuePoolKey: migration?.venuePoolKey ?? null, migration, symbol: "PIP", quoteSymbol: "SUI", memeDecimals: 9, quoteDecimals: 9 }}
      state={{ key: "1s|live", curve: { state: "available", data: curve, provenance: checkpoint }, venue, migration }}
      controls={controls}
      request={chartRequest(controls, start)}
      hidden={[]}
      pending={false}
      onControls={() => {}}
      onToggle={() => {}}
      onRefresh={() => {}}
    /></ChartTradeContext></WalletTradesProvider>,
    ));
  };
  await render(null);
  assert.ok(container.querySelector("[data-kline-plot]"));
  assert.ok(container.querySelector('button[aria-label="Chart range: Live, the latest trades"]'));
  assert.equal(container.querySelector('[aria-label="Chart style"]'), null, "Live draws candles too, on every screen");

  assert.equal(container.querySelector("[data-stream-notice]"), null);
  assert.doesNotMatch(container.textContent ?? "", /Trade updates delayed|Quiet in this range/);

  const buy = { cursor: "2:0:1:0", timestampMs: now, side: "buy" as const, price: "93", quoteAmount: 20n, memeAmount: 1_000_000_000n };
  await render(buy);
  const flag = () => container.querySelector('[data-chart-last-trade="candle"] [data-solid-activity]')?.textContent ?? "";
  assert.match(flag(), /^Buy /);
  await render(buy, { position: "2:0:2:0", checkpoint: 2, timestampMs: now, digest: "newer", kind: "curve_sell",
    source: "user", actor: null, lifecycle: null, amounts: { quote: 100_000_000n, meme: 1_000_000_000n } });
  assert.match(flag(), /^Sell 0\.1/, "newer history wins the cue");

  await render(null, null, "traded");
  assert.equal(container.querySelectorAll("[data-kline-plot]").length, 1, "a graduated coin is one chart");
});

test("panning the live candle out of the price pane hides its amount", async () => {
  const { projectCandleTrade } = await import("../../charts/candle-trade.ts");
  type Handle = Parameters<typeof projectCandleTrade>[0];
  const time = 1 as import("lightweight-charts").UTCTimestamp;
  const specs = [{ type: "Candlestick", data: [{ time, open: 12, high: 14, low: 9, close: 10 }] }] as const;
  let x = 99;
  let y = 49;
  const handle = {
    chart: { timeScale: () => ({ options: () => ({ barSpacing: 8 }), timeToCoordinate: () => x }), paneSize: () => ({ width: 100, height: 50 }) },
    series: [{ priceToCoordinate: () => y }],
  } as unknown as Handle;
  assert.deepEqual(projectCandleTrade(handle, specs, 0), { x: 95, y, width: 95, left: true, below: false });
  x = 8;
  assert.deepEqual(projectCandleTrade(handle, specs, 0), { x: 12, y, width: 88, left: false, below: false });
  x = 101;
  assert.equal(projectCandleTrade(handle, specs, 0), "offscreen");
  x = -1;
  assert.equal(projectCandleTrade(handle, specs, 0), "offscreen");
  x = 20;
  y = 51;
  assert.equal(projectCandleTrade(handle, specs, 0), "offscreen", "a label never spills into volume");
});

test("a phone chart measures a trade dock that mounts after its layout effect", async (t) => {
  const { CompactChartLoading } = await import("./ChartView.tsx");
  const originalMedia = window.matchMedia;
  t.mock.method(window, "matchMedia", (query: string) => ({ ...originalMedia(query), matches: query.includes("760px") }));
  t.mock.method(window.HTMLElement.prototype, "getBoundingClientRect", function (this: HTMLElement) {
    const top = this.className.includes("plotStage") ? 300 : 0;
    const height = this.hasAttribute("data-coin-trade-dock") ? 81 : 0;
    return { top, bottom: top + height, left: 0, right: 320, width: 320, height, x: 0, y: top, toJSON: () => ({}) };
  });
  const page = document.createElement("div");
  page.setAttribute("data-coin-page", "");
  const container = document.createElement("div");
  page.append(container);
  document.body.append(page);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<CompactChartLoading controls={{ interval: "15m", range: "24h" }} />));
    const frame = container.querySelector<HTMLElement>("[data-compact-chart]")!;
    assert.equal(frame.style.getPropertyValue("--coin-chart-dock-chrome"), "");
    await act(async () => {
      const dock = document.createElement("div");
      dock.setAttribute("data-coin-trade-dock", "");
      page.append(dock);
    });
    await waitFor(() => frame.style.getPropertyValue("--coin-chart-dock-chrome") === "381px", "late-mounted dock is included in chart height");
  } finally {
    await act(async () => root.unmount());
    page.remove();
  }
});


test("a phone measures a resized trade dock without adding a connection notice", async (t) => {
  const originalMedia = window.matchMedia;
  t.mock.method(window, "matchMedia", (query: string) => ({ ...originalMedia(query), matches: query.includes("760px") }));
  const callbacks = new Map<Element, () => void>();
  const originalObserver = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class implements ResizeObserver {
    private targets = new Set<Element>();
    constructor(private callback: ResizeObserverCallback) {}
    observe(target: Element) { this.targets.add(target); callbacks.set(target, () => this.callback([], this)); }
    unobserve(target: Element) { this.targets.delete(target); callbacks.delete(target); }
    disconnect() { for (const target of this.targets) callbacks.delete(target); this.targets.clear(); }
  };
  t.after(() => { globalThis.ResizeObserver = originalObserver; });
  let dockHeight = 81;
  let warningHeight = 0;
  t.mock.method(window.HTMLElement.prototype, "getBoundingClientRect", function (this: HTMLElement) {
    const plot = this.className.includes("plotStage");
    const top = plot ? 300 : 0;
    const height = plot ? 400 + warningHeight : this.hasAttribute("data-coin-trade-dock") ? dockHeight : this.hasAttribute("data-plot-status") ? warningHeight : 0;
    return { top, bottom: top + height, left: 0, right: 320, width: 320, height, x: 0, y: top, toJSON: () => ({}) };
  });
  const page = document.createElement("div");
  page.setAttribute("data-coin-page", "");
  const container = document.createElement("div");
  const dock = document.createElement("div");
  dock.setAttribute("data-coin-trade-dock", "");
  page.append(container, dock);
  document.body.append(page);
  const root = createRoot(container);
  const controls = { interval: "5m", range: "all" } as const;
  const chart = () => <AppRouterContext value={{ push() {} } as never}>
    <ChartView compact
      source={{ expected: null, curvePoolKey: "blast_curve:0x1", venuePoolKey: null, migration: null, symbol: "PIP", quoteSymbol: "SUI", memeDecimals: 9, quoteDecimals: 9 }}
      quoteUsd="0.70" state={{ key: "5m|all", curve: { state: "loading" }, venue: null, migration: null }}
      controls={controls} request={chartRequest(controls, 1_790_341_260_000)} hidden={[]} pending={false}
      onControls={() => {}} onToggle={() => {}} onRefresh={() => {}} />
  </AppRouterContext>;
  try {
    await act(async () => root.render(chart()));
    const frame = container.querySelector<HTMLElement>("[data-compact-chart]")!;
    assert.equal(frame.style.getPropertyValue("--coin-chart-dock-chrome"), "381px");
    assert.equal(container.querySelector("[data-stream-notice]"), null);
    const status = frame.querySelector<HTMLElement>("[data-plot-status]")!;
    warningHeight = 96;
    callbacks.get(status)!();
    await new Promise(window.requestAnimationFrame.bind(window));
    assert.equal(frame.style.getPropertyValue("--coin-chart-dock-chrome"), "477px", "count a wrapped warning before the canvas mounts");
    warningHeight = 0;
    callbacks.get(status)!();
    dockHeight = 107;
    callbacks.get(dock)!();
    await new Promise(window.requestAnimationFrame.bind(window));
    assert.equal(frame.style.getPropertyValue("--coin-chart-dock-chrome"), "407px");
    dockHeight = 81;
    callbacks.get(dock)!();
    await new Promise(window.requestAnimationFrame.bind(window));
    assert.equal(frame.style.getPropertyValue("--coin-chart-dock-chrome"), "381px");
  } finally {
    await act(async () => root.unmount());
    page.remove();
  }
  assert.equal(callbacks.size, 0, "unmount disconnects every layout observation");
});

/** Other people's trades start off (tested below); the overlay flow begins with them on. */
function seedLayers() {
  for (const [key, value] of [["dev-trades", "shown"], ["wallet-tags", "shown"], ["smart-money", "on"]] as const) {
    window.localStorage.setItem("blast.coin-chart." + key, value);
  }
}

function checkTraderHelp(panel: Element) {
  assert.doesNotMatch(panel.textContent ?? "", /Dev buys|Top Traders|Large trades|Avg buy/);
  assert.ok(panel.querySelector('[aria-label="Overlay info"]')?.hasAttribute("data-touch-guide"));
  assert.equal(panel.querySelectorAll("label [data-side]").length, 8, "four choices show their buy and sell key; the unread one says so");
}

/** A desktop keeps its sizes on the row, once, with one menu of all of them. */
function checkTimeControl(container: HTMLElement) {
  assert.equal(container.querySelector('[aria-label^="Chart range and interval"]'), null);
  assert.equal(container.querySelectorAll("[data-interval-menu]").length, 1);
  assert.equal(container.querySelectorAll("[data-interval-choices]").length, 1, "the sizes stand on the row, once");
  assert.ok(container.querySelector('[aria-label="Indicators"]'), "a desktop coin chart offers Indicators");
}

/** The sheet of a phone's chart settings, opened on its first step. */
async function openSettings(container: HTMLElement) {
  await act(async () => container.querySelector<HTMLButtonElement>('[data-phone-chart-row] [aria-label="Chart settings"]')!.click());
  return waitFor(() => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Chart settings"]'), "chart settings");
}
const pressIn = (panel: Element, name: string | RegExp) => act(async () => {
  const found = [...panel.querySelectorAll<HTMLButtonElement>("button")].find(button => {
    const label = button.getAttribute("aria-label") ?? button.textContent ?? "";
    return typeof name === "string" ? label === name : name.test(label);
  });
  assert.ok(found, `a button named ${name}`);
  found.click();
});

test("a desktop's coin overlays open under Traders only", async t => {
  const original = window.matchMedia;
  t.mock.method(window, "matchMedia", (query: string) => ({ ...original(query), matches: false }));
  const { ChartCoin, CoinPageRanges } = await import("../../charts/kline/chart-coin.ts");
  const controls = { interval: "5m", range: "all" } as const;
  const container = document.body.appendChild(document.createElement("div"));
  container.setAttribute("data-blast-ui", "");
  const root = createRoot(container);
  const preference = "blast.coin-chart.dev-trades";
  const switches = ["smart-money", "large-trades"];
  seedLayers();
  try {
    const render = (loading: boolean) => act(async () => root.render(<AppRouterContext value={{ push() {} } as never}>
      <WalletTradesProvider deployer="0x1"><ChartCoin value="demo"><CoinPageRanges value={{}}>
        <ChartView compact keepContext
          source={{ expected: null, curvePoolKey: "blast_curve:0x1", venuePoolKey: null, migration: null, symbol: "PIP", quoteSymbol: "SUI", memeDecimals: 9, quoteDecimals: 9 }}
          state={{ key: "5m|all", curve: loading ? { state: "loading" } : {
            state: "available", data: { poolKey: "blast_curve:0x1", source: "curve", venue: "blast_curve", interval: "5m", migration: null, candles: [] },
            provenance: { source: "blast-infra", network: "localnet", deployment: "fixture", checkpoint: 1, timestampMs: 1_790_341_200_000, observedAt: 1_790_341_200_000, lagMs: 0 },
          }, venue: null, migration: null }}
          controls={controls} request={chartRequest(controls, 1_790_341_260_000)} hidden={[]} pending={false}
          onControls={() => assert.fail("changing overlays must preserve the timeframe")} onToggle={() => {}} onRefresh={() => {}} />
      </CoinPageRanges></ChartCoin></WalletTradesProvider>
    </AppRouterContext>));
    await render(true);
    const traders = container.querySelector<HTMLButtonElement>('[aria-label="Overlays"]')!;
    checkTimeControl(container);
    await act(async () => traders.click());
    const dev = await waitFor(() => document.querySelector<HTMLElement>('[role="switch"][aria-label="Dev"]'), "Dev switch");
    await render(false);
    assert.ok(traders.isConnected && dev.isConnected, "empty history keeps the Traders panel open");
    let panel = dev.closest('[role="dialog"]')!;
    assert.equal(traders.getAttribute("aria-expanded"), "true");
    assert.equal(dev.getAttribute("aria-checked"), "true");
    await act(async () => dev.click());
    assert.equal(window.localStorage.getItem(preference), "hidden");
    const eye = () => Array.from(panel.querySelectorAll("button")).find(button => button.textContent?.includes("overlays"))!;
    assert.equal(eye().textContent, "Hide overlays");
    await act(async () => eye().click());
    assert.equal(eye().textContent, "Show overlays");
    assert.equal(window.localStorage.getItem("blast.coin-chart.overlays"), "hidden", "the next coin opens without them too");
    assert.ok(dev.closest("[inert]"));
    await act(async () => eye().click());
    assert.equal(dev.closest("[inert]"), null);
    assert.equal(dev.getAttribute("aria-checked"), "false", "showing overlays preserves individual choices");
    assert.equal(window.localStorage.getItem(preference), "hidden");
    for (const name of ["Smart Money", "Whale"]) {
      assert.equal(panel.querySelector(`[role="switch"][aria-label="${name}"]`)?.getAttribute("aria-checked"), name === "Whale" ? "false" : "true", name);
    }
    // The read has no server here. An open menu keeps the row; the next opening leaves it out.
    const smart = () => panel.querySelector('[role="switch"][aria-label="Smart Money"]')?.closest("[data-ui-row]");
    await waitFor(() => /Unavailable/.test(smart()?.textContent ?? "") || null, "the read to fail");
    checkTraderHelp(panel);
    assert.equal(panel.querySelector('[aria-label="Dev"]')?.getAttribute("aria-checked"), "false");
    const choice = (name: string) => panel.querySelector<HTMLButtonElement>(`[role="switch"][aria-label="${name}"]`)!;
    const enabled = (name: string) => choice(name).getAttribute("aria-checked") === "true";
    const toggle = (name: string) => act(async () => choice(name).click());
    const bubbles = enabled("All traders");
    await toggle("Whale");
    assert.equal(window.localStorage.getItem("blast.coin-chart.large-trades"), "on");
    assert.equal(enabled("All traders"), bubbles, "each group is its own switch");
    assert.equal(panel.querySelector('[role="status"]'), null, "summaries stay in the guide");
    await act(async () => root.render(null));
    await render(false);
    const reopened = container.querySelector<HTMLButtonElement>('[aria-label="Overlays"]')!;
    await act(async () => reopened.click());
    panel = await waitFor(() => document.querySelector<HTMLElement>('[role="switch"][aria-label="Dev"]')?.closest<HTMLElement>('[role="dialog"]'), "reopened filters");
    assert.ok(!enabled("Dev"), "each choice survives a reload");
    await waitFor(() => !smart() || /Unavailable/.test(smart()!.textContent ?? "") || null, "the read to fail again");
    const close = () => [...panel.querySelectorAll("button")].find(b => b.getAttribute("aria-label") === "Close")!;
    await act(async () => close().click());
    await waitFor(() => !panel.isConnected || null, "the menu to close");
    await act(async () => reopened.click());
    panel = await waitFor(() => document.querySelector<HTMLElement>('[role="switch"][aria-label="Dev"]')?.closest<HTMLElement>('[role="dialog"]'), "the menu opened once more");
    assert.ok(!smart(), "a group that can't be read is not offered");
    assert.equal(window.localStorage.getItem("blast.coin-chart.large-trades"), "on");
    const done = close();
    await act(async () => done.click());
    assert.equal(reopened.getAttribute("aria-expanded"), "false");
  } finally {
    await act(async () => root.unmount());
    container.remove();
    window.localStorage.removeItem(preference);
    for (const key of [...switches, "wallet-tags"]) window.localStorage.removeItem("blast.coin-chart." + key);
  }
});

const DAY = 86_400_000;
const SIZES = { "1h": DAY / 24, "4h": DAY / 6, "1d": DAY } as const;
type Size = keyof typeof SIZES;
/** Each size and pool closes at a price of its own, so the candles on the plot say which they are. */
const CLOSES = { curve: { "1h": "2.1", "4h": "2.2", "1d": "2.3" }, venue: { "1h": "3", "4h": "4", "1d": "5" } } as const;

/** A graduated coin's chart whose two pools answer when the test says so. `drawn` reads the candles off the plot. */
async function graduatedChart() {
  const { init } = await import("klinecharts");
  const now = Date.UTC(2026, 8, 25);
  const launch = now - 40 * DAY;
  const curvePoolKey = "blast_curve:0x1";
  const venuePoolKey = "bluefin:0x2";
  const migration = { cursor: "1:1:0:0", timestampMs: launch + DAY, curvePoolKey, venuePoolKey };
  type State = Parameters<typeof ChartView>[0]["state"];
  const pool = (name: "curve" | "venue", interval: Size, end: number, count: number, truncated = false) => ({
    state: "available",
    data: {
      poolKey: name === "curve" ? curvePoolKey : venuePoolKey, source: name, venue: name === "curve" ? "blast_curve" : "bluefin", interval, migration, truncated,
      candles: Array.from({ length: count }, (_, i) => ({
        bucketStart: end - (count - i) * SIZES[interval], open: "2", high: "6", low: "1", close: CLOSES[name][interval],
        volumeQuote: 20n, volumeMeme: 10n, volumeUsd: null, buys: 1, sells: 0, trades: 1,
      })),
    },
    provenance: { source: "blast-infra", network: "localnet", deployment: "fixture", checkpoint: 1, timestampMs: now, observedAt: now, lagMs: 0 },
  }) as NonNullable<State["venue"]>;
  const loading = { state: "loading" } as const;
  const curve = (interval: Size, truncated = false) => pool("curve", interval, launch + DAY, 2, truncated);
  const venue = (interval: Size, truncated = false) => pool("venue", interval, now, 30, truncated);
  let set!: (next: { interval: Size; curve: State["curve"]; venue: State["venue"] }) => void;
  let hide!: (hidden: readonly ("curve" | "venue")[]) => void;
  function Page() {
    const [{ interval, ...reads }, setReads] = useState({ interval: "4h" as Size, curve: curve("4h", true) as State["curve"], venue: venue("4h") as State["venue"] });
    const [hidden, setHidden] = useState<readonly ("curve" | "venue")[]>([]);
    set = setReads;
    hide = setHidden;
    const controls = { interval, range: "all" } as const;
    return <ChartView compact
      source={{ expected: null, curvePoolKey, venuePoolKey, migration, symbol: "PIP", quoteSymbol: "SUI", memeDecimals: 9, quoteDecimals: 9 }}
      state={{ key: chartKey(controls), ...reads, migration }}
      controls={controls} request={chartRequest(controls, now)} hidden={hidden} pending={false}
      onControls={(next) => setReads({ interval: next.interval as Size, curve: loading, venue: loading })} onToggle={() => {}} onRefresh={() => {}} />;
  }
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  await act(async () => root.render(<AppRouterContext value={{ push() {} } as never}><WalletTradesProvider deployer="0x1"><Page /></WalletTradesProvider></AppRouterContext>));
  return {
    loading, curve, venue,
    answer: (interval: Size, nextCurve: State["curve"], nextVenue: State["venue"]) => act(async () => set({ interval, curve: nextCurve, venue: nextVenue })),
    hide: (hidden: readonly ("curve" | "venue")[]) => act(async () => hide(hidden)),
    choose: async (interval: Size) => {
      const button = [...container.querySelectorAll("button")].find(({ textContent }) => textContent === interval)!;
      await act(async () => button.click());
    },
    /** Waits for the traded candles on the plot to be exactly these pools' at this size. */
    drawn: (interval: Size, pools: readonly State["venue"][], what: string) => {
      const expected = pools.flatMap((section) => section?.state === "available" ? section.data.candles.map(({ bucketStart, close }) => `${bucketStart} ${close}`) : []);
      return waitFor(() => {
        const plot = container.querySelector<HTMLElement>("[data-kline-plot]");
        const bars = plot ? init(plot)!.getDataList().filter(({ volume }) => volume) : [];
        return bars.map(({ timestamp, close }) => `${timestamp} ${close}`).join() === expected.join() || null;
      }, `${what} at ${interval}`);
    },
    words: () => container.textContent ?? "",
    note: () => /(?:Chart|Pool prices) starts? [^.]+/.exec(container.textContent ?? "")?.[0],
    close: async () => { await act(async () => root.unmount()); container.remove(); },
  };
}

// Fails if a new candle size draws a graduated coin's curve before its pool answers: the oldest candles, alone.
test("a new candle size keeps the last chart until a graduated coin's pool answers", async () => {
  const chart = await graduatedChart();
  const { curve, venue } = chart;
  try {
    await chart.drawn("4h", [curve("4h"), venue("4h")], "both pools");
    const note = chart.note();
    assert.match(note ?? "", /^Chart starts/);
    await chart.choose("1d");
    await chart.answer("1d", curve("1d", true), chart.loading);
    assert.match(chart.words(), /Loading 1d/, "the curve alone does not end the switch");
    assert.equal(chart.note(), note, "the note stays with the candles it is about");
    await chart.drawn("4h", [curve("4h"), venue("4h")], "the last chart, kept");

    // Another choice before the pool answers keeps that same chart, not the curve's candles in between.
    await chart.choose("1h");
    assert.match(chart.words(), /Loading 1h/);
    await chart.drawn("4h", [curve("4h"), venue("4h")], "the chart on screen, kept again");
    await chart.answer("1h", curve("1h"), venue("1h"));
    assert.doesNotMatch(chart.words(), /Loading/);
    await chart.drawn("1h", [curve("1h"), venue("1h")], "the new size");

    // The pool holds the newest candles: they do not wait for the curve's.
    await chart.choose("4h");
    await chart.answer("4h", chart.loading, venue("4h"));
    assert.doesNotMatch(chart.words(), /Loading/);
    await chart.drawn("4h", [venue("4h")], "the pool's candles");

    // A pool that cannot be read leaves the curve to draw.
    await chart.choose("1d");
    await chart.answer("1d", curve("1d"), { state: "unavailable", reason: "history-unavailable" });
    assert.doesNotMatch(chart.words(), /Loading/);
    await chart.drawn("1d", [curve("1d")], "the curve's candles");
  } finally {
    await chart.close();
  }
});

test("a pool the viewer hid neither draws nor ends the switch while the other one loads", async () => {
  const chart = await graduatedChart();
  const { curve, venue } = chart;
  try {
    await chart.hide(["venue"]);
    await chart.drawn("4h", [curve("4h")], "the curve alone");
    await chart.choose("1d");
    await chart.answer("1d", chart.loading, venue("1d"));
    assert.match(chart.words(), /Loading 1d/);
    await chart.drawn("4h", [curve("4h")], "the last chart, kept");
    await chart.answer("1d", curve("1d", true), venue("1d"));
    await chart.drawn("1d", [curve("1d")], "the curve's new size");
    assert.match(chart.note() ?? "", /^Chart starts/);

    await chart.hide(["curve"]);
    await chart.drawn("1d", [venue("1d")], "the pool alone");
    await chart.choose("4h");
    await chart.answer("4h", { state: "unavailable", reason: "history-unavailable" }, chart.loading);
    assert.equal(chart.note(), undefined, "no note about the hidden curve");
    assert.match(chart.words(), /Loading 4h/, "the hidden curve's failure is not the chart's");
    await chart.drawn("1d", [venue("1d")], "the last chart, kept");
    await chart.answer("4h", { state: "unavailable", reason: "history-unavailable" }, venue("4h", true));
    await chart.drawn("4h", [venue("4h")], "the pool's new size");
    assert.match(chart.note() ?? "", /^Chart starts/, "with its curve hidden, the pool starts the chart");
    await chart.hide([]);
    await chart.answer("4h", curve("4h"), venue("4h", true));
    await chart.drawn("4h", [curve("4h"), venue("4h")], "both pools again");
    assert.match(chart.note() ?? "", /^Pool prices start/);
  } finally {
    await chart.close();
  }
});

test("overlays hidden on another coin stay hidden where the menu can bring them back, and nowhere else", async () => {
  const { ChartCoin, CoinPageRanges } = await import("../../charts/kline/chart-coin.ts");
  const { AllTimeHigh } = await import("./use-all-time-high.ts");
  const { init } = await import("klinecharts");
  window.localStorage.setItem("blast.coin-chart.overlays", "hidden");
  const at = 1_790_337_600_000;
  const candle = { bucketStart: at, open: "2", high: "2", low: "2", close: "2", volumeQuote: 20n, volumeMeme: 10n, volumeUsd: null, buys: 1, sells: 0, trades: 1 };
  const container = document.body.appendChild(document.createElement("div"));
  container.setAttribute("data-blast-ui", "");
  const show = async (keepContext: boolean, interval: "5m" | "1d" = "5m") => {
    const root = createRoot(container);
    const controls = { interval, range: "all" } as const;
    await act(async () => root.render(<AppRouterContext value={{ push() {} } as never}>
      <WalletTradesProvider deployer="0x1"><ChartCoin value="demo"><CoinPageRanges value={{}}><AllTimeHigh value={{ price: "3", usd: null }}>
        <ChartView compact keepContext={keepContext}
          source={{ expected: null, curvePoolKey: "blast_curve:0x1", venuePoolKey: null, migration: null, symbol: "PIP", quoteSymbol: "SUI", memeDecimals: 9, quoteDecimals: 9 }}
          state={{ key: `${interval}|all`, curve: {
            state: "available", data: { poolKey: "blast_curve:0x1", source: "curve", venue: "blast_curve", interval, migration: null, candles: [candle], truncated: true },
            provenance: { source: "blast-infra", network: "localnet", deployment: "fixture", checkpoint: 1, timestampMs: at, observedAt: at, lagMs: 0 },
          }, venue: null, migration: null }}
          controls={controls} request={chartRequest(controls, at + 60_000)} hidden={[]} pending={false}
          onControls={() => {}} onToggle={() => {}} onRefresh={() => {}} />
      </AllTimeHigh></CoinPageRanges></ChartCoin></WalletTradesProvider>
    </AppRouterContext>));
    const plot = await waitFor(() => container.querySelector<HTMLElement>("[data-kline-plot]"), "the plot");
    const chart = init(plot)!;
    await waitFor(() => chart.getDataList().length > 0, "its candle");
    const shown = {
      lines: chart.getOverlays({ groupId: "key-levels" }).length,
      button: container.querySelector('[aria-label="Overlays off"]')?.textContent,
      note: /(?:Chart|Pool prices) starts? [^.]+/.exec(container.textContent ?? "")?.[0],
    };
    await act(async () => root.unmount());
    return shown;
  };
  try {
    // 25 September 12:00 UTC is the 26th for this viewer; a day's candle starts at 00:00 UTC, so it keeps UTC's day.
    assert.deepEqual(await show(true), { lines: 0, button: "Overlays off", note: "Chart starts Sep 26, 2026" });
    assert.deepEqual(await show(false), { lines: 1, button: undefined, note: "Chart starts Sep 26, 2026" });
    assert.equal((await show(false, "1d")).note, "Chart starts Sep 25, 2026");
  } finally {
    container.remove();
    window.localStorage.removeItem("blast.coin-chart.overlays");
  }
});

test("Following is a switch for someone who follows a wallet, and turning every trader off leaves it as it was", async () => {
  const { ChartCoin, CoinPageRanges } = await import("../../charts/kline/chart-coin.ts");
  const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
  const { SocialAccountContext } = await import("#web/components/social/use-social-account.ts");
  const { queryKeys } = await import("#web/lib/query/keys.ts");
  const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
  const account = { account_id: "viewer", callsign: "maralin", avatar_url: null, wallets: [] } as never;
  const controls = { interval: "5m", range: "all" } as const;
  const saved = (name: string) => window.localStorage.getItem("blast.coin-chart." + name);
  async function openMenu(wallets: readonly string[], check: (toggle: (name: string) => HTMLElement | null) => Promise<void>) {
    const container = document.body.appendChild(document.createElement("div"));
    container.setAttribute("data-blast-ui", "");
    const root = createRoot(container);
    const client = createTestQueryClient();
    client.setQueryData(queryKeys.me.followingWallets("viewer"), { wallets, people: [] });
    try {
      await act(async () => root.render(withQueryClient(client, <AppRouterContext value={{ push() {} } as never}><SocialViewerProvider signedIn getAccessToken={async () => "token"}><SocialAccountContext value={{ status: "ready", account, refresh() {} }}>
        <WalletTradesProvider deployer="0x1"><ChartCoin value="demo"><CoinPageRanges value={{}}>
          <ChartView compact keepContext
            source={{ expected: null, curvePoolKey: "blast_curve:0x1", venuePoolKey: null, migration: null, symbol: "PIP", quoteSymbol: "SUI", memeDecimals: 9, quoteDecimals: 9 }}
            state={{ key: "5m|all", curve: { state: "loading" }, venue: null, migration: null }}
            controls={controls} request={chartRequest(controls, 1_790_341_260_000)} hidden={[]} pending={false}
            onControls={() => {}} onToggle={() => {}} onRefresh={() => {}} />
        </CoinPageRanges></ChartCoin></WalletTradesProvider>
      </SocialAccountContext></SocialViewerProvider></AppRouterContext>)));
      await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Overlays"]')!.click());
      const panel = await waitFor(() => document.querySelector('[role="switch"][aria-label="Dev"]')?.closest('[role="dialog"]'), "Overlays panel");
      await check((name) => panel.querySelector<HTMLElement>(`[role="switch"][aria-label="${name}"]`));
    } finally {
      await act(async () => root.unmount());
      client.clear();
      container.remove();
    }
  }
  const on = (element: HTMLElement | null) => element?.getAttribute("aria-checked");
  try {
    const friend = `0x${"a".repeat(64)}`;
    await openMenu([], async (toggle) => assert.equal(toggle("Following"), null, "nobody to follow, nothing to switch"));
    await openMenu([friend], async (toggle) => {
      assert.deepEqual([on(toggle("All traders")), on(toggle("Following"))], ["false", "false"], "other people's trades wait to be asked for");
      await act(async () => toggle("Following")!.click());
      await act(async () => toggle("All traders")!.click());
      await act(async () => toggle("All traders")!.click());
      assert.deepEqual([on(toggle("All traders")), on(toggle("Following"))], ["false", "true"]);
      await act(async () => toggle("Following")!.click());
    });
    assert.deepEqual([saved("wallet-tags"), saved("followed-trades")], ["hidden", "hidden"]);
    await openMenu([friend], async (toggle) => assert.equal(on(toggle("Following")), "false", "and so it stays on the next visit"));
  } finally {
    for (const key of ["wallet-tags", "followed-trades"]) window.localStorage.removeItem("blast.coin-chart." + key);
  }
});

test("a chart without the Overlays menu, which holds the Following switch, looks for nobody the viewer follows", async (t) => {
  const { ChartCoin } = await import("../../charts/kline/chart-coin.ts");
  const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
  const { SocialAccountContext } = await import("#web/components/social/use-social-account.ts");
  const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");
  const { SOCIAL_FOLLOWING_WALLETS_PATH } = await import("@blast/core/modules/social/contracts/buy-alerts.ts");
  const at = 1_790_337_600_000;
  const candle = { bucketStart: at, open: "2", high: "2", low: "2", close: "2", volumeQuote: 20n, volumeMeme: 10n, volumeUsd: null, buys: 1, sells: 0, trades: 1 };
  const controls = { interval: "5m", range: "all" } as const;
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    asked.push(String(input));
    return Response.json({ wallets: [], people: [] });
  });
  const reads = async (keepContext: boolean) => {
    asked.length = 0;
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    const client = createTestQueryClient();
    await act(async () => root.render(withQueryClient(client, <AppRouterContext value={{ push() {} } as never}>
      <SocialViewerProvider signedIn getAccessToken={async () => "token"}><SocialAccountContext value={{ status: "ready", account: { account_id: "viewer", callsign: "maralin", avatar_url: null, wallets: [] }, refresh() {} } as never}>
        <WalletTradesProvider deployer={null}><ChartCoin value="demo">
          <ChartView compact keepContext={keepContext}
            source={{ expected: null, curvePoolKey: "blast_curve:0x1", venuePoolKey: null, migration: null, symbol: "PIP", quoteSymbol: "SUI", memeDecimals: 9, quoteDecimals: 9 }}
            state={{ key: "5m|all", curve: {
              state: "available", data: { poolKey: "blast_curve:0x1", source: "curve", venue: "blast_curve", interval: "5m", migration: null, candles: [candle], truncated: false },
              provenance: { source: "blast-infra", network: "localnet", deployment: "fixture", checkpoint: 1, timestampMs: at, observedAt: at, lagMs: 0 },
            }, venue: null, migration: null }}
            controls={controls} request={chartRequest(controls, at + 60_000)} hidden={[]} pending={false}
            onControls={() => {}} onToggle={() => {}} onRefresh={() => {}} />
        </ChartCoin></WalletTradesProvider>
      </SocialAccountContext></SocialViewerProvider>
    </AppRouterContext>)));
    await waitFor(() => container.querySelector("[data-kline-plot]"), "the plot");
    await act(async () => settleQueries(client));
    const menu = container.querySelector('[aria-label="Overlays"]') !== null;
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    return { menu, following: asked.some((path) => path.startsWith(SOCIAL_FOLLOWING_WALLETS_PATH)) };
  };
  assert.deepEqual(await reads(true), { menu: true, following: true });
  assert.deepEqual(await reads(false), { menu: false, following: false });
});

test("phone overlays ignore desktop graduation, allow individual lines and reset to bare candles", async (t) => {
  window.localStorage.setItem("blast.coin-chart.key-graduation", "shown");
  const original = window.matchMedia;
  t.mock.method(window, "matchMedia", (query: string) => ({ ...original(query), matches: query.includes("760px") }));
  const { ChartCoin, CoinPageRanges } = await import("../../charts/kline/chart-coin.ts");
  const { AllTimeHigh } = await import("./use-all-time-high.ts");
  const { GraduationLevel, OrderLevels } = await import("../../charts/kline/key-levels.ts");
  const controls = { interval: "5m", range: "all" } as const;
  const container = document.body.appendChild(document.createElement("div"));
  container.setAttribute("data-blast-ui", "");
  const root = createRoot(container);
  try {
    await act(async () => root.render(<AppRouterContext value={{ push() {} } as never}>
      <WalletTradesProvider deployer="0x1"><ChartCoin value="demo"><CoinPageRanges value={{}}>
        <AllTimeHigh value={{ price: "2", usd: null }}><GraduationLevel value={{ price: "3", target: null }}><OrderLevels value={[{ id: "orders", price: "1", label: "Buy" }]}>
        <ChartView compact keepContext
          source={{ expected: null, curvePoolKey: "blast_curve:0x1", venuePoolKey: null, migration: null, symbol: "PIP", quoteSymbol: "SUI", memeDecimals: 9, quoteDecimals: 9 }}
          state={{ key: "5m|all", curve: { state: "loading" }, venue: null, migration: null }}
          controls={controls} request={chartRequest(controls, 1_790_341_260_000)} hidden={[]} pending={false}
          onControls={() => {}} onToggle={() => {}} onRefresh={() => {}} />
        </OrderLevels></GraduationLevel></AllTimeHigh>
      </CoinPageRanges></ChartCoin></WalletTradesProvider>
    </AppRouterContext>));
    assert.equal(container.querySelector('[aria-label="Overlays"]'), null, "a phone has them in its settings, not in a menu of their own");
    const panel = await openSettings(container);
    assert.equal(panel.querySelector('[role="switch"]'), null, "the first step has no layers");
    await pressIn(panel, "Trades on candlesNone");
    for (const name of ["Dev", "All traders", "Smart Money", "Whale", "Your trades", "Chart high", "Graduation", "Your limits"]) {
      assert.equal(panel.querySelector(`[role="switch"][aria-label="${name}"]`)?.getAttribute("aria-checked"), "false", name);
    }
    const graduation = panel.querySelector<HTMLButtonElement>('[role="switch"][aria-label="Graduation"]')!;
    await act(async () => graduation.click());
    assert.equal(graduation.getAttribute("aria-checked"), "true");
    assert.equal(window.localStorage.getItem("blast.coin-chart.phone-key-graduation"), "shown");
    const reset = [...panel.querySelectorAll("button")].find(button => button.textContent === "Reset")!;
    await act(async () => reset.click());
    assert.equal(graduation.getAttribute("aria-checked"), "false");
    assert.equal(window.localStorage.getItem("blast.coin-chart.key-graduation"), "shown");
    const sections = [...panel.querySelectorAll("h3")].map(heading => heading.firstChild?.textContent);
    assert.deepEqual(sections, ["Trade size", "Who", "Lines"]);
    const shown = [...panel.querySelectorAll('[role="switch"]')].map(control => control.getAttribute("aria-label"));
    assert.deepEqual(shown, ["Your trades", "Dev", "Smart Money", "Whale", "All traders", "Chart high", "Graduation", "Your limits"],
      "whose trades, then the lines this coin has: nothing to say how, and no one to follow for a visitor");
    await pressIn(panel, "What the marks mean");
    assert.match(panel.textContent ?? "", /Dev buys and sells/);
    assert.equal(panel.querySelector('[role="switch"]'), null, "the guide stands alone");
    await pressIn(panel, /^Back/);
    await pressIn(panel, "Dev");
    assert.equal(window.localStorage.getItem("blast.coin-chart.dev-trades"), "shown");
    await pressIn(panel, /^Back/);
    assert.match(panel.textContent ?? "", /Trades on candlesDev/, "the first step names whose trades are on");
  } finally {
    await act(async () => root.unmount());
    container.remove();
    for (const key of ["own-trades", "key-ath", "key-graduation", "phone-key-graduation", "key-entry", "key-orders", "dev-trades", "wallet-tags", "followed-trades", "large-trades", "smart-money", "min-trade"]) {
      window.localStorage.removeItem("blast.coin-chart." + key);
    }
  }
});

test("a streamed chart hydrates after the outer terminal has selected the phone toolbar", async () => {
  const { CoinPageRanges, CoinChartToolsOpen } = await import("../../blast-ui/blocks/coin/coin-returns.ts");
  const controls = { interval: "5m", range: "all" } as const;
  const chart = (panel: boolean | null) => <AppRouterContext value={{ push() {} } as never}>
    <CoinChartToolsOpen value={panel}>
      <CoinPageRanges value={{}}>
        <ChartView compact
          source={{ expected: null, curvePoolKey: "blast_curve:0x1", venuePoolKey: null, migration: null, symbol: "PIP", quoteSymbol: "SUI", memeDecimals: 9, quoteDecimals: 9 }}
          state={{ key: "5m|all", curve: { state: "loading" }, venue: null, migration: null }}
          controls={controls} request={chartRequest(controls, 1_790_341_260_000)} hidden={[]} pending={false}
          onControls={() => {}} onToggle={() => {}} onRefresh={() => {}} />
      </CoinPageRanges>
    </CoinChartToolsOpen>
  </AppRouterContext>;
  const container = document.body.appendChild(document.createElement("div"));
  container.innerHTML = renderToString(chart(null));
  const frame = container.querySelector("[data-compact-chart]");
  const errors: unknown[] = [];
  let root: ReturnType<typeof hydrateRoot> | undefined;
  try {
    await act(async () => {
      root = hydrateRoot(container, chart(false), { onRecoverableError: error => errors.push(error) });
    });
    assert.deepEqual(errors, []);
    assert.ok(frame && frame === container.querySelector("[data-compact-chart]"));
    assert.ok(frame.querySelector('[data-coin-panel="closed"] [data-phone-tools]'));
    await act(async () => root?.render(chart(true)));
    assert.ok(frame.querySelector('[data-coin-panel="open"] [data-interval-menu]'));
  } finally {
    await act(async () => root?.unmount());
    container.remove();
  }
});

test("only a desktop plot holds room for the saved RSI pane while it loads: a narrow terminal draws none", async () => {
  const { CompactChartLoading } = await import("./ChartView.tsx");
  const { CoinPageRanges, CoinChartToolsOpen } = await import("../../blast-ui/blocks/coin/coin-returns.ts");
  window.localStorage.setItem("blast.coin-chart.indicators", "RSI");
  const container = document.body.appendChild(document.createElement("div"));
  try {
    for (const [tools, panes] of [[null, "1"], [false, null]] as const) {
      const root = createRoot(container);
      await act(async () => root.render(<CoinChartToolsOpen value={tools}><CoinPageRanges value={{}}>
        <CompactChartLoading controls={{ interval: "5m", range: "all" }} />
      </CoinPageRanges></CoinChartToolsOpen>));
      assert.equal(container.querySelector("[data-chart-skeleton]")!.getAttribute("data-indicator-panes"), panes);
      await act(async () => root.unmount());
    }
  } finally {
    container.remove();
    window.localStorage.removeItem("blast.coin-chart.indicators");
  }
});

test("a phone's sizes, changes and settings stand under its plot, and each does one thing", async (t) => {
  const original = window.matchMedia;
  t.mock.method(window, "matchMedia", (query: string) => ({ ...original(query), matches: query.includes("760px") }));
  const picked: unknown[] = [];
  const { CoinPageRanges, PhoneFlowWindow } = await import("#web/components/blast-ui/blocks/coin/coin-returns.ts");
  let flow = "";
  const flowWindow = { window: "24h", pick: (next: string) => { flow = next; } } as const;
  const container = document.body.appendChild(document.createElement("div"));
  container.setAttribute("data-blast-ui", "");
  const root = createRoot(container);
  try {
    const render = (controls: import("./chart-model.ts").ChartControls) => act(async () => root.render(<AppRouterContext value={{ push() {} } as never}>
      <PhoneFlowWindow value={flowWindow}><CoinPageRanges value={{ "5m": 12, "1h": 310, "6h": -720, "24h": 1_240_000 }}>
        <ChartView compact livePreset
          source={{ expected: null, curvePoolKey: "blast_curve:0x1", venuePoolKey: null, migration: null, symbol: "PIP", quoteSymbol: "SUI", memeDecimals: 9, quoteDecimals: 9 }}
          state={{ key: chartKey(controls), curve: { state: "loading" }, venue: null, migration: null }}
          controls={controls} request={chartRequest(controls, 1_790_341_260_000)} hidden={[]} pending={false}
          onControls={choice => picked.push(choice)} onToggle={() => {}} onRefresh={() => {}} />
      </CoinPageRanges></PhoneFlowWindow>
    </AppRouterContext>));
    await render({ interval: "5m", range: "all" });
    const row = container.querySelector<HTMLElement>("[data-phone-chart-row]")!;
    assert.equal(container.querySelector("[data-phone-tools]"), null, "nothing stands over the plot");
    assert.deepEqual([...row.querySelectorAll('[role="group"] button')].filter(size => size.getAttribute("data-room") === "always").map(size => size.textContent), ["1s", "1m", "5m", "1h", "1D"]);

    const changes = [...container.querySelectorAll<HTMLButtonElement>("[data-return-window]")];
    assert.deepEqual(changes.map(change => change.textContent), ["5m+0.12%", "1h+3.10%", "6h−7.20%", "1D+12K%", "1W", "1M", "All"]);
    for (const change of changes) await act(async () => change.click());
    assert.deepEqual(picked.splice(0), [
      { range: "live", interval: "1s" }, { range: "1h", interval: "1m" }, { range: "6h", interval: "5m" },
      { range: "24h", interval: "5m" }, { range: "7d", interval: "1h" }, { range: "30d", interval: "4h" },
    ], "the one shown already only goes back to its place");

    await pressIn(row, "Candle interval: 5m");
    const sizes = await waitFor(() => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Candle interval"]'), "every size");
    await pressIn(sizes, /^Show 90 days/);
    assert.deepEqual(picked.splice(0), [{ range: "90d", interval: "12h" }], "the longest ranges are with the sizes");

    window.localStorage.setItem("blast.coin-chart.indicators", "RSI");
    const sheet = await openSettings(container);
    assert.deepEqual([...sheet.querySelectorAll("h3")].map(title => title.textContent), ["Candles", "Scale"]);
    await pressIn(sheet, "IndicatorsNone");
    const switches = [...sheet.querySelectorAll<HTMLElement>('[role="switch"]')];
    assert.deepEqual(switches.map(item => item.getAttribute("aria-label")?.split(".")[0]), ["Moving average", "EMA", "Bollinger bands", "VWAP"], "only those on the price");
    assert.ok(switches.every(item => item.getAttribute("aria-checked") === "false"), "all off until picked");
    await act(async () => switches[2]!.click());
    assert.equal(window.localStorage.getItem("blast.coin-chart.phone-indicators"), "BOLL");
    assert.equal(window.localStorage.getItem("blast.coin-chart.indicators"), "RSI", "the desktop's own list stays");
    await pressIn(sheet, /^Back/);
    assert.match(sheet.textContent ?? "", /Indicators1 on/);
    assert.equal(document.activeElement?.getAttribute("data-step"), "indicators", "the keyboard is back where it left");
    window.localStorage.setItem("blast.coin-chart.scale", "percent");
    await act(async () => sheet.querySelector<HTMLElement>('[aria-label="Logarithmic scale"]')!.click());
    assert.deepEqual(["scale", "phone-scale"].map(name => window.localStorage.getItem(`blast.coin-chart.${name}`)), ["percent", "log"], "the desktop's own scale stays");

    await render({ range: "24h", interval: "15m" });
    const pressed = () => container.querySelector('[data-return-window][aria-pressed="true"]')?.getAttribute("data-return-window");
    assert.equal(pressed(), "24h", "another candle size keeps the day in use");
    await render({ range: "live", interval: "1s" });
    assert.equal(pressed(), "live");
    assert.deepEqual(picked, []);
    // The buys and sells are of the time the chart shows, also when it opened there or came to it another way.
    for (const [range, shown] of [["live", "5m"], ["1h", "1h"], ["90d", "24h"], ["6h", "6h"], ["all", "24h"]] as const) {
      await render({ range, interval: range === "live" ? "1s" : "5m" });
      assert.equal(flow, shown, range);
    }
  } finally {
    for (const name of ["indicators", "phone-indicators", "scale", "phone-scale"]) window.localStorage.removeItem(`blast.coin-chart.${name}`);
    await act(async () => root.unmount());
    container.remove();
  }
});

test("a desktop row has the common sizes and a menu of all twelve, and switches between live and history", async (t) => {
  const original = window.matchMedia;
  t.mock.method(window, "matchMedia", (query: string) => ({ ...original(query), matches: false }));
  const { CoinPageRanges } = await import("../../charts/kline/chart-coin.ts");
  const picked: unknown[] = [];
  const container = document.body.appendChild(document.createElement("div"));
  container.setAttribute("data-blast-ui", "");
  const root = createRoot(container);
  const render = (controls: { interval: "1s" | "1m"; range: "live" | "1h" }) => act(async () => root.render(<AppRouterContext value={{ push() {} } as never}>
    <CoinPageRanges value={{}}>
      <ChartView compact livePreset
        source={{ expected: null, curvePoolKey: "blast_curve:0x1", venuePoolKey: null, migration: null, symbol: "PIP", quoteSymbol: "SUI", memeDecimals: 9, quoteDecimals: 9 }}
        state={{ key: `${controls.interval}|${controls.range}`, curve: { state: "loading" }, venue: null, migration: null }}
        controls={controls} request={chartRequest(controls, 1_790_341_260_000)} hidden={[]} pending={false}
        onControls={(choice, exact) => picked.push([choice, exact])} onToggle={() => {}} onRefresh={() => {}} />
    </CoinPageRanges>
  </AppRouterContext>));
  const trigger = () => container.querySelector<HTMLButtonElement>("[data-interval-menu]")!;
  const row = () => [...container.querySelectorAll<HTMLButtonElement>("[data-range-tools] [data-interval-choices] button")];
  const pick = async (size: string) => {
    await act(async () => trigger().click());
    const menu = document.querySelector('[role="dialog"][aria-label="Candle interval"]')!;
    const items = [...menu.querySelectorAll<HTMLButtonElement>("[data-interval-choices] button")];
    assert.deepEqual(items.map(item => item.textContent), ["1s", "15s", "30s", "1m", "5m", "15m", "30m", "1h", "4h", "12h", "1D", "1W"]);
    assert.equal(items.find(item => item.getAttribute("aria-pressed") === "true")?.textContent, trigger().textContent);
    await act(async () => items.find(item => item.textContent === size)!.click());
  };
  try {
    await render({ range: "1h", interval: "1m" });
    assert.equal(container.querySelectorAll("[data-interval-menu]").length, 1);
    assert.equal(container.querySelectorAll('[aria-label^="1s Live"], [aria-label^="Chart range and interval"]').length, 0);
    assert.deepEqual(row().map(item => item.textContent), ["1s", "15s", "1m", "5m", "15m", "1h", "4h", "1D"], "the common sizes are one tap away");
    assert.deepEqual(row().filter(item => item.getAttribute("aria-pressed") === "true").map(item => item.textContent), ["1m"]);
    await act(async () => row().at(-1)!.click());
    assert.deepEqual(picked.pop(), [{ range: "all", interval: "1d" }, true]);
    assert.equal(trigger().textContent, "1m");
    const toolbar = [...container.querySelectorAll("[data-range-tools] button")];
    assert.deepEqual(toolbar.slice(row().length, row().length + 3).map(item => item.getAttribute("aria-label")?.split(":")[0]), ["Candle interval", "Chart style", "Indicators"]);
    const style = () => container.querySelector('[aria-label^="Chart style:"]')?.getAttribute("aria-label");
    assert.equal(style(), "Chart style: Candles");
    await pick("1h");
    assert.deepEqual(picked.pop(), [{ range: "all", interval: "1h" }, true]);
    await pick("1s");
    assert.deepEqual(picked.pop(), [{ interval: "1s", range: "live" }, true]);
    await render({ range: "live", interval: "1s" });
    assert.equal(trigger().textContent, "1s");
    assert.equal(style(), "Chart style: Heikin Ashi");
    await pick("30s");
    assert.deepEqual(picked.pop(), [{ range: "all", interval: "30s" }, true]);
    await pick("5m");
    assert.deepEqual(picked.pop(), [{ range: "all", interval: "5m" }, true]);
    const day = container.querySelector<HTMLButtonElement>('[data-return-window="24h"]')!;
    assert.match(day.getAttribute("aria-label")!, /1 day.*5-minute candles/);
    await act(async () => day.click());
    assert.deepEqual(picked.pop(), [{ range: "24h", interval: "5m" }, true]);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

test("turning a phone gives the chart in view the whole screen with its drawing tools, and turning back returns to the page", async (t) => {
  const original = window.matchMedia;
  let turned = false;
  const listeners = new Set<() => void>();
  t.mock.method(window, "matchMedia", (query: string) => ({ ...original(query),
    matches: query.includes("landscape") ? turned : query.includes("760px") ? !turned : false,
    addEventListener: (_: string, listener: () => void) => listeners.add(listener), removeEventListener: (_: string, listener: () => void) => listeners.delete(listener) }));
  const turn = (next: boolean) => act(async () => { turned = next; for (const listener of [...listeners]) listener(); });
  const { ChartCoin, CoinPageRanges } = await import("../../charts/kline/chart-coin.ts");
  const controls = { interval: "5m", range: "all" } as const;
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  try {
    await act(async () => root.render(<AppRouterContext value={{ push() {} } as never}><ChartCoin value="0x1::pip::PIP"><CoinPageRanges value={{}}>
      <ChartView compact
        source={{ expected: null, curvePoolKey: "blast_curve:0x1", venuePoolKey: null, migration: null, symbol: "PIP", quoteSymbol: "SUI", memeDecimals: 9, quoteDecimals: 9 }}
        state={{ key: "5m|all", curve: { state: "loading" }, venue: null, migration: null }}
        controls={controls} request={chartRequest(controls, 1_790_341_260_000)} hidden={[]} pending={false}
        onControls={() => {}} onToggle={() => {}} onRefresh={() => {}} />
    </CoinPageRanges></ChartCoin></AppRouterContext>));
    const dialog = container.querySelector("dialog")!;
    dialog.showModal = () => { dialog.open = true; };
    // A browser tells of it in a task of its own.
    dialog.close = () => { if (dialog.open) { dialog.open = false; queueMicrotask(() => dialog.dispatchEvent(new Event("close"))); } };
    const frame = container.querySelector<HTMLElement>("[data-compact-chart]")!;
    let top = 900;
    frame.querySelector("[data-plot-stage]")!.getBoundingClientRect = () => ({ top, bottom: top + 300, left: 0, width: 300, height: 300 }) as DOMRect;
    await turn(true);
    assert.equal(dialog.open, false, "a chart scrolled out of sight stays");
    await turn(false);
    top = 100;
    let over: Element = document.body;
    document.elementFromPoint = () => over;
    await turn(true);
    assert.equal(dialog.open, false, "a chart under the open table stays");
    over = frame;
    await turn(false);
    container.setAttribute("inert", "");
    await turn(true);
    assert.equal(dialog.open, false, "a loading picture stays");
    container.removeAttribute("inert");
    await turn(false);
    top = 100;
    const card = document.body.appendChild(Object.assign(document.createElement("div"), { role: "dialog" }));
    card.setAttribute("role", "dialog");
    await turn(true);
    assert.equal(dialog.open, false, "the Buy form is not covered");
    card.remove();
    await turn(false);
    await turn(true);
    assert.equal(dialog.open, true);
    const head = dialog.querySelector<HTMLElement>("[data-full-chart-head]")!;
    assert.match(head.textContent ?? "", /^\$PIP/);
    assert.equal(dialog.querySelectorAll("[data-phone-chart-row]").length, 1);
    assert.equal(!!dialog.querySelector("[data-phone-draw]"), false);
    await pressIn(head, "Draw");
    const tools = dialog.querySelector<HTMLElement>("[data-phone-draw]")!;
    assert.deepEqual([...tools.querySelectorAll("button")].map(button => [button.getAttribute("aria-label"), button.disabled]),
      [["Price line", false], ["Trend line", false], ["Measure", false], ["Undo", true], ["Redo", true], ["Remove this drawing", true]]);
    await turn(false);
    assert.equal(dialog.open, false);
    assert.equal(!!container.querySelector("[data-full-chart-head], [data-phone-draw]"), false);
    await pressIn(container, "Full screen");
    await turn(true);
    await turn(false);
    assert.equal(dialog.open, true, "one opened by hand stays");
    await pressIn(container, "Exit full screen");
    await turn(true);
    await pressIn(container, "Exit full screen");
    await pressIn(container, "Full screen");
    await turn(false);
    assert.equal(dialog.open, true, "also when turning had opened the one before it");
    assert.equal(!!dialog.querySelector("[data-phone-draw]"), false, "the tools were put away");
  } finally {
    Reflect.deleteProperty(document, "elementFromPoint");
    await act(async () => root.unmount());
    container.remove();
  }
});

test("the Coin chart moves its existing plot in and out of full screen and can unmount there", async () => {
  const { CoinPageRanges } = await import("../../charts/kline/chart-coin.ts");
  const controls = { interval: "5m", range: "all" } as const;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<AppRouterContext value={{ push() {} } as never}>
      <CoinPageRanges value={{}}>
        <ChartView compact
          source={{ expected: null, curvePoolKey: "blast_curve:0x1", venuePoolKey: null, migration: null, symbol: "PIP", quoteSymbol: "SUI", memeDecimals: 9, quoteDecimals: 9 }}
          state={{ key: "5m|all", curve: { state: "loading" }, venue: null, migration: null }}
          controls={controls} request={chartRequest(controls, 1_790_341_260_000)} hidden={[]} pending={false}
          onControls={() => {}} onToggle={() => {}} onRefresh={() => {}} />
      </CoinPageRanges>
    </AppRouterContext>));
    const dialog = container.querySelector("dialog")!;
    const frame = container.querySelector("[data-compact-chart]")!;
    const trigger = container.querySelector<HTMLButtonElement>('[aria-label="Full screen"]')!;
    const parent = frame.parentElement;
    // jsdom does not implement the browser's top layer.
    dialog.showModal = () => { dialog.open = true; };
    dialog.close = () => { dialog.open = false; };
    await act(async () => trigger.click());
    assert.equal(dialog.open, true);
    assert.equal(dialog.querySelector("[data-compact-chart]"), frame);
    assert.equal(trigger.getAttribute("aria-label"), "Exit full screen");
    await act(async () => trigger.click());
    assert.equal(dialog.open, false);
    assert.equal(frame.parentElement, parent);
    await act(async () => trigger.click());
    assert.equal(dialog.open, true);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

test("Coin keeps range controls usable while history changes and clears the skeleton on an empty answer", async () => {
  const { CoinPageRanges } = await import("../../charts/kline/chart-coin.ts");
  const { chartKey } = await import("./chart-model.ts");
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const now = 1_790_341_260_000;
  const provenance = { source: "blast-infra", network: "localnet", deployment: "fixture", checkpoint: 1, timestampMs: now, observedAt: now, lagMs: 0 } as const;
  let controls: import("./chart-model.ts").ChartControls = { interval: "5m", range: "all" };
  const render = (loading: boolean) => act(async () => root.render(
    <AppRouterContext value={{ push() {} } as never}>
      <CoinPageRanges value={{}}>
        <ChartView compact
          source={{ expected: null, curvePoolKey: "blast_curve:0x1", venuePoolKey: null, migration: null, symbol: "PIP", quoteSymbol: "SUI", memeDecimals: 9, quoteDecimals: 9 }}
          state={{ key: chartKey(controls), curve: loading ? { state: "loading" } : { state: "empty", provenance }, venue: null, migration: null }}
          controls={controls} request={chartRequest(controls, now)} hidden={[]} pending={false}
          onControls={next => { controls = next; }} onToggle={() => {}} onRefresh={() => {}} />
      </CoinPageRanges>
    </AppRouterContext>,
  ));
  try {
    await render(false);
    assert.ok(container.querySelector("[data-empty-history]"));
    assert.equal(container.querySelector("[data-coin-returns]"), null);
    assert.match(container.textContent!, /No chart history yet/);
    await render(true);
    const strip = container.querySelector("[data-coin-returns]")!;
    assert.match(strip.querySelector('[data-return-window="all"]')!.getAttribute("aria-label")!, /^Show All/);
    for (const range of ["7d", "24h", "90d", "365d"]) {
      const tile = strip.querySelector<HTMLButtonElement>(`[data-return-window="${range}"]`)!;
      await act(async () => { tile.focus(); tile.click(); });
      await render(true);
      assert.equal(controls.range, range);
      assert.equal(document.activeElement, tile);
      assert.equal(tile.getAttribute("aria-pressed"), "true");
      assert.ok(container.querySelector('[aria-label="Loading price history"][aria-busy="true"] [data-chart-skeleton]'));
      assert.doesNotMatch(container.textContent!, /Quiet in this range/);
    }
    await render(false);
    assert.equal(container.querySelector("[data-chart-skeleton]"), null);
    assert.match(container.textContent!, /No trades in this range/);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

test("seconds follow a trader across coins until a history shortcut or another candle size takes over", async t => {
  const { preferredChartControls, choseAllInterval, LIVE_CHART_CONTROLS } = await import("./chart-model.ts");
  const { saveChartControls } = await import("./chart-preferences.ts");
  const key = "blast.coin-chart.controls";
  const initial = { interval: "4h", range: "all" } as const;
  const day = { interval: "5m", range: "24h" } as const;
  const saved = () => dom.window.localStorage.getItem(key) ?? "";
  const open = (query = "", livePreset = true) => preferredChartControls(saved(), query, initial, "other", false, livePreset);
  dom.window.localStorage.removeItem(key);
  t.after(() => dom.window.localStorage.removeItem(key));
  for (const interval of ["15s", "30s"] as const) {
    const next = { range: "all", interval } as const;
    saveChartControls(initial, next, "picked", true);
    assert.deepEqual(open(), next);
    assert.equal(choseAllInterval(saved(), "", "other"), true);
    assert.deepEqual(open("?range=24h"), day);
    assert.deepEqual(open("?interval=1m"), { range: "all", interval: "1m" });
    assert.equal(choseAllInterval(saved(), "?range=all", "other"), false);
  }
  saveChartControls(initial, LIVE_CHART_CONTROLS, "picked", true);
  assert.deepEqual(open(), LIVE_CHART_CONTROLS);
  assert.deepEqual(open("", false), initial);
  assert.deepEqual(open("?range=24h"), day);
  saveChartControls(LIVE_CHART_CONTROLS, day, "picked", true);
  assert.deepEqual(open(), day);
});

test("pool candle charts do not pad time between trades on seconds charts", async t => {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  const from = 1_790_337_600_000;
  const to = from + 600_000;
  for (const interval of ["1s", "15s", "30s"] as const) {
    const page = { poolKey: "blast_curve:0x1", source: "curve" as const, venue: "blast_curve" as const, interval, migration: null,
      candles: [from, to].map(bucketStart => ({ bucketStart, open: "2", high: "2", low: "2", close: "2", volumeQuote: 20n, volumeMeme: 10n, volumeUsd: null, buys: 1, sells: 0, trades: 1 })) };
    await act(async () => root.render(<PoolCandleChart rollingWindow={interval === "1s"} from={from} to={to} memeDecimals={9}
      quoteDecimals={9} quoteSymbol="SUI" sources={[{ source: "curve", page }]} />));
    const series = container.querySelector("[data-points]")!;
    assert.equal(series.getAttribute("data-extra-slots"), "0");
    assert.equal(series.getAttribute("data-points")!.split(",").length, 2);
  }
});
