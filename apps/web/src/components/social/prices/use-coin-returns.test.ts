import assert from "node:assert/strict";
import test from "node:test";
import type { ChartPriceRead } from "#web/components/launchpad/chart/chart-live-price.ts";
import { liveUsdPrice } from "./use-coin-returns.ts";

const UNITS = { memeDecimals: 6, quoteDecimals: 6 };
const READ: ChartPriceRead = {
  provenance: { source: "blast-infra", network: "mainnet", deployment: null, checkpoint: 9, timestampMs: 1, observedAt: 1, lagMs: 0 },
  poolKey: "bluefin:0x1", cursor: null, price: "0.002",
};

// This fails if a price or rate from before a tab was away moves the period tiles as if it were the price now.
test("only a confirmed price at a current rate is the live dollar price", () => {
  assert.equal(liveUsdPrice(UNITS, { rate: "2" }, READ)?.usd, "0.004");
  assert.equal(liveUsdPrice(UNITS, { rate: "2", late: true }, READ), null);
  assert.equal(liveUsdPrice(UNITS, { rate: "2" }, { ...READ, behindFence: true }), null);
});
