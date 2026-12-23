import assert from "node:assert/strict";
import test from "node:test";

import type { CoinNameRecord } from "@blast/core/modules/social/contracts/coin-names.ts";

import { coinNameRefusal } from "./coin-names-client.ts";
import { coinNameOutcome } from "./coin-name-flow.ts";

const order = (state: CoinNameRecord["state"]): CoinNameRecord => ({
  order_id: "00000000-0000-4000-8000-000000000000", coin_key: `0x${"c3".repeat(32)}`, name: "x69", state,
  price_units: "50000000", price_version: "2026-12-18", days: 365, digest: null, started_at_ms: null, ends_at_ms: null, revoked_reason: null,
});

test("only a paid order is a bought name; a held one is checked, never paid twice", () => {
  assert.deepEqual(coinNameOutcome(order("paid"), "x69", "X69"), { bought: order("paid") });
  const held = coinNameOutcome(order("held"), "x69", "X69");
  assert.ok("error" in held && held.next === "check" && held.error.includes("You won’t pay twice") && held.error.includes("coin_name_pending"));
  const expired = coinNameOutcome(order("expired"), "x69", "X69");
  assert.ok("error" in expired && expired.next === "retry" && expired.error.includes("coin_name_not_paid"));
});

/** What the button says for a refusal, and the line above it. */
const said = (reason: Parameters<typeof coinNameRefusal>[0]) => {
  const { text, next } = coinNameRefusal(reason, "x69army", "x69");
  return [typeof next === "string" ? next : next.reason, text];
};

test("the button says why, and the line above says what to do", () => {
  assert.deepEqual(said("not_ticker"), ["Start with x69", "A name starts with the coin’s ticker."]);
  assert.deepEqual(said("name_taken"), ["Name is taken", "Try another ending."]);
  assert.deepEqual(said("cannot_pay"), ["Not enough USDC", "Add USDC to your Blast wallet."]);
  assert.deepEqual(said("reserved"), ["Name is reserved", "Try another ending."]);
});

test("a payment that lost its name says a refund is coming, and one still confirming never reads as failed", () => {
  const taken = coinNameOutcome({ status: "refused", reason: "paid_name_taken" }, "x69", "X69");
  assert.ok("error" in taken && taken.error.includes("We’ll refund you") && taken.error.includes("coin_name_paid_name_taken"));
  const pending = coinNameOutcome({ status: "refused", reason: "payment_pending" }, "x69", "X69");
  assert.ok("error" in pending && pending.error.includes("you won’t pay twice") && !pending.error.includes("didn’t go through"));
});
