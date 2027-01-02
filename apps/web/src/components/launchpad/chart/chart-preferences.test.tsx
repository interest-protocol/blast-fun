import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import type { Provenance } from "@blast/core/modules/launchpad-contract/read.ts";
import { coinChoice, type ChartControls } from "./chart-model.ts";

const dom = installTestDom();
const { act } = await import("react");
const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
const { createRoot } = await import("react-dom/client");
const { useCoinChartControls, useEntryRange, useOutdatedChart } = await import("./chart-preferences.ts");

const HOUR = 3_600_000;
const PROVENANCE = { source: "blast-infra", network: "localnet", deployment: "d", checkpoint: 1, timestampMs: 0, observedAt: 0, lagMs: 0 } as Provenance;
const candle = (bucketStart: number, trades: number) => ({ bucketStart, trades, volumeQuote: BigInt(trades) });
const answered = (candles: ReturnType<typeof candle>[]) => ({ state: "available" as const, data: { candles: candles as never[] }, provenance: PROVENANCE });

type Hooks = Readonly<{ controls: ReturnType<typeof useCoinChartControls>; entry: ReturnType<typeof useEntryRange> }>;

function harness(t: test.TestContext, native = true, coin = "blast_curve:0xcoin") {
  const root = createRoot(dom.document.createElement("div"));
  t.after(async () => { await act(() => root.unmount()); });
  let hooks: Hooks | null = null;
  function Probe({ initial, seeded }: Readonly<{ initial: ChartControls; seeded: boolean }>) {
    hooks = { controls: useCoinChartControls(true, coin, initial, native, native, seeded, () => "1d"), entry: useEntryRange() };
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

  const tile = harness(t, true, "blast_curve:0xother");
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
  assert.equal(coinChoice(localStorage.getItem(key) ?? "", "blast_curve:0xcoin")?.interval, "15m");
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
  const next = harness(t, false, "cetus:0xnext");
  await next.render(initial, false);
  assert.equal(next.hooks.controls.chosen, false);
});

test("a pool opens on the viewer's latest range, and a link still wins", async t => {
  const key = "blast.coin-chart.controls";
  const { history, location, localStorage } = dom.window;
  const url = location.href;
  history.replaceState(null, "", "/presale/listed");
  localStorage.setItem(key, "range=24h&interval=15m");
  t.after(() => { history.replaceState(null, "", url); localStorage.removeItem(key); });
  const chart = harness(t, false);
  const initial = { interval: "1m", range: "all" } as const;
  await chart.render(initial, false);
  assert.deepEqual(chart.hooks.controls.controls, { interval: "15m", range: "24h" });
  assert.equal(chart.hooks.controls.chosen, false);
  history.replaceState(null, "", "/presale/listed?interval=4h&range=all");
  const linked = harness(t, false);
  await linked.render(initial, false);
  assert.equal(linked.hooks.controls.chosen, true);
  assert.equal(linked.hooks.controls.controls.interval, "4h");
});

test("a press is kept for its coin and leads other coins; a quiet coin's automatic range keeps the choice", async t => {
  const key = "blast.coin-chart.controls";
  const all = { range: "all", interval: "15m" } as const;
  t.after(() => { dom.window.localStorage.removeItem(key); dom.window.history.replaceState(null, "", "/"); });
  const visit = async (coin: string) => {
    dom.window.history.replaceState(null, "", "/coin/x");
    const chart = harness(t, true, coin);
    await chart.render(all, false);
    return chart;
  };
  const press = async (chart: ReturnType<typeof harness>, controls: ChartControls) => { await act(async () => { chart.hooks.controls.commit(controls); }); };
  await press(await visit("0xfirst"), { range: "24h", interval: "15m" });
  await press(await visit("0xsecond"), { range: "7d", interval: "1h" });
  assert.equal((await visit("0xfirst")).hooks.controls.controls.range, "24h");
  assert.equal((await visit("0xthird")).hooks.controls.controls.range, "7d");

  const quiet = await visit("0xfirst");
  await act(async () => { quiet.hooks.controls.commit(all, false); });
  assert.equal(quiet.hooks.controls.controls.range, "all");
  await press(quiet, { range: "all", interval: "1h" });
  assert.equal((await visit("0xfirst")).hooks.controls.controls.range, "24h", "a candle size on the automatic range keeps the chosen one");

  const unchosen = await visit("0xthird");
  await act(async () => { unchosen.hooks.controls.commit(all, false); });
  await press(unchosen, { range: "all", interval: "1h" });
  assert.equal((await visit("0xthird")).hooks.controls.controls.range, "7d", "nor does it choose all history for a coin with no choice");

  await press(await visit("0xsecond"), all);
  await press(await visit("0xsecond"), { range: "all", interval: "4h" });
  const second = await visit("0xsecond");
  assert.deepEqual(second.hooks.controls.controls, { range: "all", interval: "4h" });
  assert.equal(second.hooks.controls.chosen, true, "its candle size is not fitted again");
  assert.match(decodeURIComponent(dom.document.cookie), /coin\.0xsecond=all/, "the server's next first draw knows it");
});

test("a coin reached inside the app does not take the previous coin's range from the address", async t => {
  dom.window.localStorage.setItem("blast.coin-chart.controls", "range=24h&coin.0xnext=7d");
  dom.window.history.replaceState(null, "", "/coin/previous?interval=5m&range=24h");
  const root = createRoot(dom.document.createElement("div"));
  t.after(async () => { await act(() => root.unmount()); dom.window.localStorage.clear(); dom.window.history.replaceState(null, "", "/"); });
  let opened: ReturnType<typeof useCoinChartControls> | undefined;
  function Probe() { opened = useCoinChartControls(true, "0xnext", { range: "all", interval: "15m" }); return null; }
  await act(async () => root.render(<PathnameContext value="/coin/next"><Probe /></PathnameContext>));
  assert.equal(opened?.controls.range, "7d");
  assert.equal(opened?.chosen, false);
});

test("a coin page the router kept from before a choice does not bring the old range back", async t => {
  const key = "blast.coin-chart.controls";
  t.after(() => dom.window.localStorage.removeItem(key));
  dom.window.history.replaceState(null, "", "/coin/x");
  const outdated = async (requested: ChartControls) => {
    const root = createRoot(dom.document.createElement("div"));
    let result: boolean | undefined;
    function Probe() { result = useOutdatedChart(requested, "0xcoin", true); return null; }
    await act(async () => root.render(<Probe />));
    await act(async () => root.unmount());
    return result;
  };
  assert.equal(await outdated({ range: "all", interval: "1d" }), false, "nothing saved");
  dom.window.localStorage.setItem(key, "range=6h&coin.0xcoin=24h");
  assert.equal(await outdated({ range: "all", interval: "1d" }), true);
  assert.equal(await outdated({ range: "24h", interval: "15m" }), false);
});

for (const native of [true, false]) test(`only automatic ranges can open closer on a ${native ? "launch" : "pool"} chart`, async t => {
  const url = dom.window.location.href;
  t.after(() => { dom.window.history.replaceState(null, "", url); dom.window.localStorage.removeItem("blast.coin-chart.controls"); });
  const controls = { range: "all", interval: "15m" } as const;
  for (const search of ["?range=all", "?interval=15m", ""]) {
    dom.window.history.replaceState(null, "", "/coin/x" + search);
    const chart = harness(t, native);
    await chart.render(controls);
    assert.equal(chart.hooks.controls.automatic, !search);
    if (!search) {
      await act(async () => { chart.hooks.controls.commit({ ...controls, interval: "1h" }, true, controls, true); });
      assert.equal(chart.hooks.controls.automatic, false);
      // The range pressed here, or on another coin, is remembered without a link.
      dom.window.history.replaceState(null, "", "/coin/x");
      const later = harness(t, native);
      await later.render(controls);
      assert.equal(later.hooks.controls.automatic, false);
    }
  }
});

test("the first pool read and the interactive chart both open on saved one-second candles", async t => {
  const { savedPoolControls } = await import("./chart-preferences.ts");
  const key = "blast.coin-chart.controls";
  dom.window.history.replaceState(null, "", "/coin/x");
  dom.window.localStorage.setItem(key, "range=365d&seconds=1s");
  t.after(() => dom.window.localStorage.removeItem(key));
  const live = { range: "live", interval: "1s" };
  const initial = { range: "all", interval: "15m" } as const;
  assert.deepEqual(savedPoolControls("pool", initial).controls, live);
  const chart = harness(t, true, "pool");
  await chart.render(initial, false);
  assert.deepEqual(chart.hooks.controls.controls, live);
});

for (const native of [true, false]) test(`seconds exit to overview or a saved manual candle on ${native ? "launch" : "pool"} charts`, async t => {
  const key = "blast.coin-chart.controls";
  dom.window.history.replaceState(null, "", "/coin/x");
  dom.window.localStorage.removeItem(key);
  t.after(() => dom.window.localStorage.removeItem(key));
  const chart = harness(t, native);
  const initial = { range: "all", interval: "4h" } as const;
  await chart.render(initial);
  const press = async (choice: ChartControls, exact = true) => act(async () => { chart.hooks.controls.commit(choice, true, undefined, exact); });
  const all = { range: "all", interval: "15m" } as const;
  for (const viaDay of [false, true]) {
    await press({ range: "all", interval: "30s" });
    if (viaDay) await press({ range: "24h", interval: "5m" });
    await press(all, false);
    assert.deepEqual(chart.hooks.controls.controls, initial);
    assert.equal(new URLSearchParams(dom.window.localStorage.getItem(key)!).has("seconds"), false);
  }
  await press({ range: "365d", interval: "1d" });
  await press({ range: "all", interval: "15s" });
  await press({ range: "all", interval: "1m" });
  assert.deepEqual(coinChoice(dom.window.localStorage.getItem(key)!, "blast_curve:0xcoin"), { range: "all", interval: "1m" });
});
