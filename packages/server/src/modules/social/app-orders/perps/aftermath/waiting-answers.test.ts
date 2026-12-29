import assert from "node:assert/strict";
import { test } from "node:test";

import { appWaitingQuoteRequestSchema, appWaitingTermsSchema } from "@blast/core/modules/social/contracts/app-perps-orders.ts";

import { priceFrom, refusalView, takeOutFrom, waitingTerms } from "./waiting-answers.ts";

const MARKET = `aftermath:0x${"a9".repeat(32)}`;

test("a typed price and amount become whole numbers, and nothing else gets through", () => {
  assert.deepEqual(["1.7", "0.000000001", "103250", "0", "0.0", "1.", "-1", "1e3", "1.0000000001"].map(priceFrom), [1_700_000_000n, 1n, 103_250_000_000_000n, null, null, null, null, null, null]);
  assert.deepEqual(["0.00", "0", "50.00", "0.001", ""].map(takeOutFrom), [0n, 0n, 50_000_000n, null, null]);
});

test("a limit order's terms fit the locked shape, with costs rounded up and money back rounded down", () => {
  const plan = { limit: 1_700_000_000n, size: 54_300_000_000n, value: 92_310_000n, fillsNow: 4_300_000_000n, feeIfTaken: 41_539n, feeIfWaited: -14_615n };
  const terms = waitingTerms({ mark: 1_820_000_000n }, plan, { mode: "standard" }, 20_000_000n, 1_799_017_220_000);
  assert.deepEqual(appWaitingTermsSchema.parse(terms), {
    mode: "standard", limit_price_usd: "1.7", distance_bps: -659, expires_at_ms: 1_799_017_220_000, held_usd: "20.00", fills_now_size: "4.3", waits_size: "50",
    fee_if_filled_now_usd: "0.05", fee_if_waited_usd: "-0.01",
  });
  assert.equal(waitingTerms({ mark: 1_820_000_000n }, { ...plan, feeIfWaited: -4_615n }, { mode: "standard" }, 0n, 1).fee_if_waited_usd, "0.00");
});

test("a refusal names the least money, never a cent too little", () => {
  assert.deepEqual(refusalView({ refused: "too_small", least: 1_000_001n }), { code: "too_small", least_usd: "1.01" });
  assert.deepEqual(refusalView({ refused: "too_many_waiting", most: 20 }), { code: "too_many_waiting", most: 20 });
  assert.deepEqual(refusalView({ refused: "stop_is_set" }), { code: "stop_is_set" });
});

test("a request names one action with exactly its own fields", () => {
  const open = { action: "limit_open", market_id: MARKET, direction: "long", spend_usd: "20.00", leverage: 5, limit_price_usd: "1.7000", mode: "standard", expires_in_s: 604_800 };
  const passes = (request: object) => appWaitingQuoteRequestSchema.safeParse(request).success;
  assert.ok(passes(open));
  assert.ok(passes({ action: "cancel_waiting", waiting_order_ids: [`${MARKET}:18446744073709551617`] }));
  assert.ok(passes({ action: "set_leverage", position_id: `aftermath:812:${MARKET.slice(10)}`, leverage: 10, take_out_usd: "0.00" }));
  assert.ok(!passes({ ...open, take_out_usd: "1.00" }));
  assert.ok(!passes({ ...open, leverage: 2.5 }));
  assert.ok(!passes({ action: "cancel_waiting", waiting_order_ids: [] }));
});
