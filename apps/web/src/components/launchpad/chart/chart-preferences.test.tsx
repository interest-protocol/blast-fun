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
const candle = (bucketStart: number, trades: number) => ({ bucketStart, trades });
const answered = (candles: ReturnType<typeof candle>[]) => ({ state: "available" as const, data: { candles: candles as never[] }, provenance: PROVENANCE });

type Hooks = Readonly<{ controls: ReturnType<typeof useCoinChartControls>; entry: ReturnType<typeof useEntryRange> }>;

function harness(t: test.TestContext) {
  const root = createRoot(dom.document.createElement("div"));
  t.after(async () => { await act(() => root.unmount()); });
  let hooks: Hooks | null = null;
  function Probe({ initial, seeded, launchAt }: Readonly<{ initial: ChartControls; seeded: boolean; launchAt?: number }>) {
    hooks = { controls: useCoinChartControls(true, initial, true, true, seeded, () => "1d"), entry: useEntryRange(launchAt) };
    return null;
  }
  return {
    render: (initial: ChartControls, seeded = true, launchAt?: number) => act(async () => root.render(<Probe initial={initial} seeded={seeded} launchAt={launchAt} />)),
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
  await chart.render(sixHours, true, now - 72 * HOUR);
  const quiet = [answered([candle(now - 48 * HOUR, 4), candle(now - HOUR, 1)])];
  assert.equal(chart.hooks.entry.step(sixHours, [{ state: "unavailable", reason: "down" }]), null, "a failed read waits");
  const step = chart.hooks.entry.step(sixHours, quiet);
  assert.equal(step?.range, "all", "then the quiet range steps");
  let auto: ChartControls | null = null;
  await act(async () => { auto = chart.hooks.controls.commit(step!, false); });
  assert.deepEqual(auto, { interval: "1d", range: "all" }, "on all history's own interval");
  assert.equal(chart.hooks.entry.step(sixHours, quiet), null, "once");

  const picked = harness(t);
  await picked.render(sixHours, true, now - 72 * HOUR);
  picked.hooks.entry.picked();
  assert.equal(picked.hooks.entry.step(sixHours, quiet), null, "the viewer's pick stands");

  dom.window.history.replaceState(null, "", "/coin/x?range=6h&interval=1h");
  const linked = harness(t);
  await linked.render(sixHours, true, now - 72 * HOUR);
  assert.equal(linked.hooks.entry.step(sixHours, quiet), null, "a linked range stays");

  dom.window.history.replaceState(null, "", "/coin/x?interval=1h");
  const interval = harness(t);
  await interval.render(sixHours, true, now - 72 * HOUR);
  const wide = interval.hooks.entry.step(sixHours, quiet)!;
  let committed: ChartControls | null = null;
  await act(async () => { committed = interval.hooks.controls.commit(wide, false); });
  assert.deepEqual(committed, { interval: "1h", range: "all" }, "the automatic step keeps a linked interval");
  assert.equal(dom.window.location.search, "?interval=1h", "and stays out of the URL");
});
