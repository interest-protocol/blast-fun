import assert from "node:assert/strict";
import test from "node:test";
import { IntervalPrefetch, neighbourControls, PREFETCH_FRESH_MS } from "./interval-prefetch.ts";
import { chartKey, type ChartControls } from "./chart-model.ts";
import type { ChartSnapshot } from "./chart-client.ts";

const snapshot = (controls: ChartControls, readAt: number): ChartSnapshot => ({ key: chartKey(controls), readAt, pools: [] });

test("the neighbours are the intervals beside the shown one in its range", () => {
  assert.deepEqual(neighbourControls({ range: "all", interval: "15m" }).map((one) => one.interval), ["5m", "1h"]);
  assert.deepEqual(neighbourControls({ range: "all", interval: "1m" }).map((one) => one.interval), ["5m"]);
  assert.deepEqual(neighbourControls({ range: "live", interval: "1s" }), [], "Live reads a tape, not candles");
});

test("each neighbour is read once while fresh, and a taken snapshot seeds the chart only once", async () => {
  const prefetch = new IntervalPrefetch();
  const asked: string[] = [];
  const read = async (next: ChartControls, now: number) => { asked.push(next.interval); return snapshot(next, now); };
  prefetch.warm({ range: "all", interval: "15m" }, read, 1_000);
  prefetch.warm({ range: "all", interval: "15m" }, read, 1_500);
  await Promise.resolve(); await Promise.resolve();
  assert.deepEqual(asked, ["5m", "1h"], "a second warm while the reads are fresh asks nothing");
  assert.equal(prefetch.take({ range: "all", interval: "5m" }, 2_000)?.readAt, 1_000);
  assert.equal(prefetch.take({ range: "all", interval: "5m" }, 2_000), undefined, "taken once");
});

test("a stale or failed read never stands in for a fresh one", async () => {
  const prefetch = new IntervalPrefetch();
  prefetch.warm({ range: "all", interval: "15m" }, async (next, now) => {
    if (next.interval === "5m") throw new Error("down");
    return snapshot(next, now);
  }, 0);
  await Promise.resolve(); await Promise.resolve();
  assert.equal(prefetch.take({ range: "all", interval: "5m" }, 1), undefined);
  assert.equal(prefetch.take({ range: "all", interval: "1h" }, PREFETCH_FRESH_MS), undefined, "too old to show");
});
