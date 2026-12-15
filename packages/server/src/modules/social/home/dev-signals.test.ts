import assert from "node:assert/strict";
import test from "node:test";
import { assertReadOnlyStatement } from "@blast/core/modules/database/transaction.ts";
import { DEV_SIGNALS_SQL, parseChartTradesQuery } from "./chart-trades.ts";
import { homeChartTradesPageSchema } from "@blast/core/modules/social/contracts/home-schemas.ts";

test("creator signals pass the runtime read-only database guard", () => {
  assert.doesNotThrow(() => assertReadOnlyStatement(DEV_SIGNALS_SQL));
});

const coin = "0x" + "1".repeat(64) + "::token::TOKEN";
const query = (end: string) => new URLSearchParams("coin=" + encodeURIComponent(coin) + "&from_ms=10&to_ms=50" + end);
test("signals are opt-in and limited to the creator read", () => {
  assert.equal(parseChartTradesQuery(query("&creator=1&signals=1")).signals, true);
  assert.equal(parseChartTradesQuery(query("&creator=1")).signals, undefined);
  assert.throws(() => parseChartTradesQuery(query("&signals=1")));
  assert.throws(() => parseChartTradesQuery(query("&creator=1&signals=1"), true));
});
test("the strict chart wire accepts old pages, separate vesting and outgoing transfers", () => {
  const page = { coin_type: coin, from_ms: 10, to_ms: 50, min_usd: null, trades: [],
    truncated: false, as_of: { checkpoint: 9, timestamp_ms: 50, lag_ms: 0 } };
  const signal = { kind: "vest", timestamp_ms: 35, digest: "A".repeat(43), schedule_id: "0x" + "2".repeat(64) };
  assert.deepEqual(homeChartTradesPageSchema.parse(page), page);
  const signals = [signal, { ...signal, kind: "transfer", schedule_id: null }];
  assert.deepEqual(homeChartTradesPageSchema.parse({ ...page, signals }).signals, signals);
  assert.throws(() => homeChartTradesPageSchema.parse({ ...page, signals: [{ ...signal, schedule_id: "../bad" }] }));
});
