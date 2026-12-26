import assert from "node:assert/strict";
import test from "node:test";

import type { ChartPriceRead } from "#web/components/launchpad/chart/chart-live-price.ts";
import { heldToPool, presaleDelayRead } from "./presale-pool-read.ts";

// Fails if a quiet graduated sale says it is reconnecting for good, or a price from before the pool's last change goes unmarked.
test("a sale's price is late when it is from before the pool's last change, not when nothing traded since", () => {
  const at = (timestampMs: number | null) => ({ price: "2", provenance: { timestampMs } }) as unknown as ChartPriceRead;
  const held = (read: ChartPriceRead) => ({ ...read, behindFence: true }) as ChartPriceRead;
  const behind = (read: ChartPriceRead) => presaleDelayRead(read, held(read), 10)?.behindFence === true;
  assert.equal(behind(at(10)), false);
  assert.equal(behind(at(9)), true);
  assert.equal(behind(at(null)), true);
  assert.equal(behind(held(at(10))), true, "the chart's own mark still counts");
  assert.equal(presaleDelayRead(null, null, undefined), null);
});

// Fails if orders on a quiet graduated sale wait for the next trade after a change without one, or an old price passes as current.
test("the pool's own price confirms the same chart price past a change without a trade", () => {
  const read = (price: string | null, timestampMs: number, marks = {}) => ({ price, provenance: { timestampMs }, ...marks }) as unknown as ChartPriceRead;
  const waits = (chart: ChartPriceRead, price?: string | null) => heldToPool(chart, { as_of_ms: 10, price })?.behindFence === true;
  assert.equal(waits(read("2", 5), "2"), false);
  assert.equal(waits(read("2", 5), "2.1"), true, "a trade the chart has not shown");
  assert.equal(waits(read("2", 5), null), true, "a pool price nobody knows");
  assert.equal(waits(read("2", 5)), true, "a server that does not send it");
  assert.equal(waits(read("2", 11), "2.1"), false, "a trade after the market read");
  assert.equal(waits(read("2", 5, { behindFence: true }), "2"), true, "the chart's own mark stays");
  assert.equal(heldToPool(read("2", 5, { retained: true }), { as_of_ms: 10, price: "2" })?.retained, true);
  assert.equal(heldToPool(read(null, 5), { as_of_ms: 10, price: null }), null, "an absence from before the change is no answer");
});
