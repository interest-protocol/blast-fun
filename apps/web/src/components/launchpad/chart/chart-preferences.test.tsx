import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import type { Provenance } from "@blast/core/modules/launchpad-contract/read.ts";
import type { ChartControls } from "./chart-model.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useCoinChartControls, useEntryRange } = await import("./chart-preferences.ts");

const HOUR = 3_600_000;
const PROVENANCE = { source: "blast-infra", network: "localnet", deployment: "d", checkpoint: 1, timestampMs: 0, observedAt: 0, lagMs: 0 } as Provenance;
const candle = (bucketStart: number, trades: number) => ({ bucketStart, trades, volumeQuote: BigInt(trades) });
const answered = (candles: ReturnType<typeof candle>[]) => ({ state: "available" as const, data: { candles: candles as never[] }, provenance: PROVENANCE });

type Hooks = Readonly<{ controls: ReturnType<typeof useCoinChartControls>; entry: ReturnType<typeof useEntryRange> }>;

function harness(t: test.TestContext, native = true) {
  const root = createRoot(dom.document.createElement("div"));
  t.after(async () => { await act(() => root.unmount()); });
  let hooks: Hooks | null = null;
  function Probe({ initial, seeded }: Readonly<{ initial: ChartControls; seeded: boolean }>) {
    hooks = { controls: useCoinChartControls(true, initial, native, native, seeded, () => "1d"), entry: useEntryRange() };
    return null;
  }
  return {
    render: (initial: ChartControls, seeded = true) => act(async () => root.render(<Probe initial={initial} seeded={seeded} />)),
    get hooks(): Hooks { return hooks!; },
  };
}

test("a seeded chart keeps the controls it opened on when a refresh renders other ones", async (t) => {
  dom.window.history.replaceState(null, "", "/coin/x");
  const chart = harness(t);
  await chart.render({ interval: "1d", range: "all" });
  // A refresh's server render reads no chart: it names the saved range again.
  await chart.render({ interval: "15m", range: "24h" });
  assert.deepEqual(chart.hooks.controls.controls, { interval: "1d", range: "all" });
});

test("the entry steps a quiet range onto all history once, waiting out failed reads and never after a pick", async (t) => {
  dom.window.history.replaceState(null, "", "/coin/x");
  const chart = harness(t);
  const now = Date.now();
  const sixHours: ChartControls = { interval: "5m", range: "6h" };
  await chart.render(sixHours, true);
  const quiet = [answered([candle(now - 48 * HOUR, 4), candle(now - HOUR, 1)])];
  assert.equal(chart.hooks.entry.step(sixHours, [{ state: "unavailable", reason: "down" }]), null, "a failed read waits");
  const step = chart.hooks.entry.step(sixHours, quiet);
  assert.equal(step?.range, "all", "then the quiet range steps");
  let auto: ChartControls | null = null;
  await act(async () => { auto = chart.hooks.controls.commit(step!, false); });
  assert.deepEqual(auto, { interval: "1d", range: "all" }, "on all history's own interval");
  assert.equal(chart.hooks.entry.step(sixHours, quiet), null, "once");

  const picked = harness(t);
  await picked.render(sixHours, true);
  picked.hooks.entry.picked();
  assert.equal(picked.hooks.entry.step(sixHours, quiet), null, "the viewer's pick stands");

  dom.window.history.replaceState(null, "", "/coin/x?range=6h&interval=1h");
  const linked = harness(t);
  await linked.render(sixHours, true);
  assert.equal(linked.hooks.entry.step(sixHours, quiet), null, "a linked range stays");

  dom.window.history.replaceState(null, "", "/coin/x?interval=1h");
  const interval = harness(t);
  await interval.render(sixHours, true);
  const wide = interval.hooks.entry.step(sixHours, quiet)!;
  let committed: ChartControls | null = null;
  await act(async () => { committed = interval.hooks.controls.commit(wide, false); });
  assert.deepEqual(committed, { interval: "1h", range: "all" }, "the automatic step keeps a linked interval");
  assert.equal(dom.window.location.search, "?interval=1h", "and stays out of the URL");
});


test("a saved interval can adapt to this coin but a link or a new manual choice stays explicit", async (t) => {
  dom.window.history.replaceState(null, "", "/coin/x");
  dom.window.localStorage.setItem("blast.coin-chart.controls", "range=all&interval.all=15m");
  t.after(() => dom.window.localStorage.removeItem("blast.coin-chart.controls"));
  const chart = harness(t);
  await chart.render({ range: "all", interval: "15m" }, false);
  assert.equal(chart.hooks.controls.chosen, false);
  await act(async () => chart.hooks.controls.applyAuto({ range: "all", interval: "1d" }));
  assert.equal(chart.hooks.controls.controls.interval, "1d");
  assert.equal(dom.window.location.search, "");
  assert.equal(dom.window.localStorage.getItem("blast.coin-chart.controls"), "range=all&interval.all=15m");
  await act(async () => { chart.hooks.controls.commit({ range: "all", interval: "1h" }); });
  assert.equal(chart.hooks.controls.chosen, true);
  assert.equal(chart.hooks.controls.controls.interval, "1h");
  const linked = harness(t);
  await linked.render({ range: "all", interval: "1h" });
  assert.equal(linked.hooks.controls.chosen, true);
});

test("an interval picked on its button leaves Live at that interval; a range tile from Live restores the range's own", async (t) => {
  dom.window.history.replaceState(null, "", "/coin/x");
  dom.window.localStorage.setItem("blast.coin-chart.controls", "range=all&interval.all=4h");
  t.after(() => dom.window.localStorage.removeItem("blast.coin-chart.controls"));
  const live = harness(t);
  await live.render({ range: "live", interval: "1s" });
  await act(async () => { live.hooks.controls.commit({ range: "all", interval: "5m" }, true, undefined, true); });
  assert.deepEqual(live.hooks.controls.controls, { range: "all", interval: "5m" }, "the picked interval, not All's saved 4h");

  const tile = harness(t);
  await tile.render({ range: "live", interval: "1s" });
  await act(async () => { tile.hooks.controls.commit({ range: "all", interval: "15m" }); });
  assert.deepEqual(tile.hooks.controls.controls, { range: "all", interval: "4h" }, "a range pick still restores All's saved interval");
});

test("Launch restores the visible overview after zooming without saving it for other coins", async (t) => {
  dom.window.history.replaceState(null, "", "/coin/x");
  dom.window.localStorage.removeItem("blast.coin-chart.controls");
  t.after(() => dom.window.localStorage.removeItem("blast.coin-chart.controls"));
  const chart = harness(t);
  await chart.render({ range: "all", interval: "1h" });
  await act(async () => { chart.hooks.controls.commit({ range: "6h", interval: "5m" }, true, { range: "all", interval: "4h" }); });
  await act(async () => { chart.hooks.controls.commit({ range: "all", interval: "15m" }); });
  assert.deepEqual(chart.hooks.controls.controls, { range: "all", interval: "4h" });
  assert.equal(new URLSearchParams(dom.window.localStorage.getItem("blast.coin-chart.controls") ?? "").has("interval.all"), false);
});

test("an explicit pool interval saves even when it matches the fetch beneath the overview", async t => {
  const key = "blast.coin-chart.controls";
  const { history, location, localStorage } = dom.window;
  const url = location.href;
  const blastListContent = { "coin-activity:launch": "trades" };
  history.replaceState({ blastListContent }, "", "/coin/legacy");
  t.after(() => { history.replaceState(null, "", url); localStorage.removeItem(key); });
  const chart = harness(t, false);
  const initial = { interval: "15m", range: "all" } as const;
  await chart.render(initial, false);
  await act(async () => { chart.hooks.controls.commit(initial, true, { interval: "4h", range: "all" }); });
  assert.equal(new URLSearchParams(localStorage.getItem(key) ?? "").get("interval"), "15m");
  assert.deepEqual(history.state.blastListContent, blastListContent);
});

test("switching a pool range restores its fitted Launch without pinning an interval on the next coin", async t => {
  const key = "blast.coin-chart.controls";
  const { history, location, localStorage } = dom.window;
  const url = location.href;
  history.replaceState(null, "", "/coin/legacy");
  t.after(() => { history.replaceState(null, "", url); localStorage.removeItem(key); });
  const chart = harness(t, false);
  const initial = { interval: "15m", range: "all" } as const;
  const fitted = { interval: "4h", range: "all" } as const;
  await chart.render(initial, false);
  await act(async () => { chart.hooks.controls.commit({ range: "24h", interval: "15m" }, true, fitted); });
  await act(async () => { chart.hooks.controls.commit(initial); });
  assert.deepEqual(chart.hooks.controls.controls, fitted);
  assert.equal(new URLSearchParams(localStorage.getItem(key) ?? "").has("interval"), false);
  history.replaceState(null, "", "/coin/next");
  const next = harness(t, false);
  await next.render(initial, false);
  assert.equal(next.hooks.controls.chosen, false);
});

test("a pool opening on All fits its own launch even after a different saved interval", async t => {
  const key = "blast.coin-chart.controls";
  const { history, location, localStorage } = dom.window;
  const url = location.href;
  history.replaceState(null, "", "/presale/listed");
  localStorage.setItem(key, "range=24h&interval=15m");
  t.after(() => { history.replaceState(null, "", url); localStorage.removeItem(key); });
  const chart = harness(t, false);
  const initial = { interval: "1m", range: "all" } as const;
  await chart.render(initial, false);
  assert.deepEqual(chart.hooks.controls.controls, initial);
  assert.equal(chart.hooks.controls.chosen, false);
  history.replaceState(null, "", "/presale/listed?interval=4h&range=all");
  const linked = harness(t, false);
  await linked.render(initial, false);
  assert.equal(linked.hooks.controls.chosen, true);
  assert.equal(linked.hooks.controls.controls.interval, "4h");
});
