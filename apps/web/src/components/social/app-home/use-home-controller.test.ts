import assert from "node:assert/strict";
import test from "node:test";

import { NO_QUICK_BUYS, quickBuyReducer, quickBuyStep } from "./use-home-controller.ts";

test("quick buy: signed out signs in; one buy per coin in flight; success counts once, failure frees it", () => {
  assert.equal(quickBuyStep({ signedIn: false, busy: false }), "signIn");
  assert.equal(quickBuyStep({ signedIn: true, busy: true }), "wait");
  assert.equal(quickBuyStep({ signedIn: true, busy: false }), "buy");

  const busy = quickBuyReducer(NO_QUICK_BUYS, { type: "start", key: "a" });
  assert.equal(quickBuyReducer(busy, { type: "start", key: "a" }), busy, "a second tap while busy changes nothing");
  const both = quickBuyReducer(busy, { type: "start", key: "b" });
  const landed = quickBuyReducer(both, { type: "success", key: "a" });
  assert.deepEqual([...landed.busy], ["b"]);
  assert.equal(landed.bought.get("a"), 1);
  assert.equal(quickBuyReducer(landed, { type: "success", key: "a" }), landed, "an answer for a coin not in flight is ignored");
  const failed = quickBuyReducer(landed, { type: "failure", key: "b" });
  assert.deepEqual([...failed.busy], []);
  assert.equal(failed.bought.has("b"), false);
});
