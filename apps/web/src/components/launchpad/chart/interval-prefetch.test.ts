import assert from "node:assert/strict";
import test from "node:test";
import { IntervalPrefetch, neighbourControls, PREFETCH_FRESH_MS } from "./interval-prefetch.ts";
import type { ChartPoolRead } from "./chart-client.ts";

const page = (pool: string) => ({ page: { poolKey: pool }, section: { state: "available" } }) as unknown as ChartPoolRead;
const refused = { page: null, section: { state: "unavailable", reason: "down" } } as unknown as ChartPoolRead;
const hour = { range: "all", interval: "1h" } as const;

test("a menu's likeliest picks are the intervals beside the shown one in its range", () => {
  assert.deepEqual(neighbourControls({ range: "all", interval: "15m" }).map((one) => one.interval), ["5m", "1h"]);
  assert.deepEqual(neighbourControls({ range: "all", interval: "1m" }).map((one) => one.interval), ["5m"]);
  assert.deepEqual(neighbourControls({ range: "live", interval: "1s" }), [], "Live reads a tape, not candles");
});

test("reaching twice reads each pool once, and a press takes a read that is still on its way", async () => {
  const prefetch = new IntervalPrefetch();
  const asked: string[] = [];
  const gate = Promise.withResolvers<void>();
  const read = async (pool: string) => { asked.push(pool); await gate.promise; return page(pool); };
  prefetch.warm(hour, ["curve", "venue"], read, 1_000);
  prefetch.warm(hour, ["curve", "venue"], read, 1_500);
  assert.deepEqual(asked, ["curve", "venue"]);
  const taken = prefetch.take(hour, "curve", 2_000);
  assert.ok(taken, "the pending read is handed to the press");
  assert.equal(prefetch.take(hour, "curve", 2_000), null, "handed out once");
  assert.equal(prefetch.take({ range: "all", interval: "5m" }, "venue", 2_000), null, "another interval never takes it");
  gate.resolve();
  assert.equal((await taken)?.page?.poolKey, "curve");
});

test("an old, failed or refused early read never stands in for the press's own", async () => {
  const prefetch = new IntervalPrefetch();
  prefetch.warm(hour, ["old"], async () => page("old"), 0);
  assert.equal(prefetch.take(hour, "old", PREFETCH_FRESH_MS), null);
  prefetch.warm(hour, ["down"], async () => { throw new Error("down"); }, 0);
  prefetch.warm(hour, ["refused"], async () => refused, 0);
  assert.equal(await prefetch.take(hour, "down", 1), null);
  assert.equal(await prefetch.take(hour, "refused", 1), null);
});
