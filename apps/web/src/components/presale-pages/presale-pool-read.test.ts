import assert from "node:assert/strict";
import test from "node:test";

import type { ChartPriceRead } from "#web/components/launchpad/chart/chart-live-price.ts";
import { presaleDelayRead } from "./presale-pool-read.ts";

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
