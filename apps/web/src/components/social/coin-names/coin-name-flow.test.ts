import assert from "node:assert/strict";
import test from "node:test";

import type { CoinNameRecord } from "@blast/core/modules/social/contracts/coin-names.ts";

import { coinNameIssueText, coinNameRefusalText } from "./coin-names-client.ts";
import { coinNameOutcome } from "./coin-name-flow.ts";

const order = (state: CoinNameRecord["state"]): CoinNameRecord => ({
  order_id: "00000000-0000-4000-8000-000000000000", coin_key: `0x${"c3".repeat(32)}`, name: "x69", state,
  price_units: "50000000", price_version: "2026-12-18", days: 365, digest: null, started_at_ms: null, ends_at_ms: null, revoked_reason: null,
});

test("only a paid order is a bought name; a held one asks to press Pay again without paying twice", () => {
  assert.deepEqual(coinNameOutcome(order("paid")), { bought: order("paid") });
  const held = coinNameOutcome(order("held"));
  assert.ok("error" in held && held.error.includes("you won’t pay twice") && held.error.includes("coin_name_pending"));
  const expired = coinNameOutcome(order("expired"));
  assert.ok("error" in expired && expired.error.includes("coin_name_not_paid"));
});

test("every refusal reads as one short sentence", () => {
  assert.equal(coinNameIssueText("not_ticker", "x69"), "Start with x69.");
  assert.equal(coinNameRefusalText("name_taken", "X69"), "Someone else has this name.");
  assert.equal(coinNameRefusalText("cannot_pay", "X69"), "Not enough USDC in your Blast wallet.");
  assert.equal(coinNameRefusalText("reserved", "X69"), "That name is reserved.");
});

test("a payment that lost its name says a refund is coming, and one still confirming never reads as failed", () => {
  const taken = coinNameOutcome({ status: "refused", reason: "paid_name_taken" }, "X69");
  assert.ok("error" in taken && taken.error.includes("We’ll refund you") && taken.error.includes("coin_name_paid_name_taken"));
  const pending = coinNameOutcome({ status: "refused", reason: "payment_pending" }, "X69");
  assert.ok("error" in pending && pending.error.includes("you won’t pay twice") && !pending.error.includes("didn’t go through"));
});
