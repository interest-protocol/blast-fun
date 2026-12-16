import test from "node:test";
import assert from "node:assert/strict";
import { saleTrace } from "../../blast-ui/blocks/profile/sale-trace.ts";
import { closesBeforeSale, saleHourEnd } from "./sale-hour.ts";

const minute = 60_000;
const end = 120 * minute;
const price = (time: number, close = "1.25") => ({ bucketStart: time * minute, close });

test("the sale window preserves real minute spacing and excludes later trades even inside the sale minute", () => {
  assert.equal(saleHourEnd(end + 42_500), end);
  assert.equal(saleHourEnd(end), end);
  assert.deepEqual(closesBeforeSale([price(59), price(60), price(109), price(119, "2"), price(120), price(122)], end),
    [{ minute: 0, close: "1.25" }, { minute: 49, close: "1.25" }, { minute: 59, close: "2" }]);
});

test("one price or an unusable price never produces a made-up line", () => {
  for (const rows of [[], [price(100)], [price(85), price(90, "0")], [price(70), price(81, "Infinity")]]) {
    assert.equal(closesBeforeSale(rows, end), null);
  }
});

test("an outage remains retryable instead of becoming a permanent empty price history", async t => {
  const { saleHour } = await import("./sale-hour.ts");
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  await assert.rejects(saleHour("0x" + "a".repeat(64) + "::coin::A", end, new AbortController().signal), /unavailable/);
});

test("close changes smaller than one floating-point step remain visible and correctly described", () => {
  const trace = saleTrace([{ minute: 0, close: "1" }, { minute: 59, close: "1.00000000000000001" }]);
  assert.equal(trace?.direction, "Price up");
  assert.equal(trace?.first.y, 94);
  assert.equal(trace?.last.y, 10);
});

test("a stale 200 cannot establish that an hour has no history", async t => {
  const { saleHour } = await import("./sale-hour.ts");
  const now = Date.now();
  t.mock.method(globalThis, "fetch", async () => Response.json({
    provenance: { network: "mainnet", deployment_fingerprint: "a".repeat(64), checkpoint: 100,
      timestamp_ms: now - 3600000, observed_ms: now, lag_ms: 3600000 },
    interval: "1m", candles: [], migration: null,
  }));
  await assert.rejects(saleHour("0x" + "a".repeat(64) + "::coin::A", end, new AbortController().signal), /unavailable/);
});
