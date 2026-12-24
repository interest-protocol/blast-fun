import assert from "node:assert/strict";
import test from "node:test";
import { canPublish, DAY_MS, meetsPayoutMinimum, payoutDue } from "./budget.ts";
import { frozen } from "../../../test/fixtures/modules/vault-rewards/rewards.ts";

test("the budget sums fractional USD from both fees including Meme-only funds", () => {
  const quote = { numerator: "199", denominator: "2", evidence: {} };
  const meme = { numerator: "2", denominator: "8", evidence: {} };
  assert.equal(meetsPayoutMinimum(1n, quote, 100, 2n, meme), true);
  assert.equal(meetsPayoutMinimum(1n, quote, 100, 1n, meme), false);
  assert.equal(meetsPayoutMinimum(0n, quote, 100, 500n, meme), true);
  assert.equal(meetsPayoutMinimum(1n, null, 100, 500n, meme), false);
  assert.equal(meetsPayoutMinimum(1n, quote, 100), false);
  assert.equal(meetsPayoutMinimum(2n, { numerator: "50", denominator: "1", evidence: {} }, 100), true);
});

test("one platform threshold includes exactly $100 net of gas, regardless of cohort size", () => {
  const cent = { numerator: "1", denominator: "100", evidence: {} };
  const plan = { ...frozen, payoutPolicy: "weekly-or-usd" as const, qualifiers: 501, payoutAnchorMs: "0",
    endMs: DAY_MS.toString(), grossMeme: "5000", grossQuote: "5100", reserve: "100", memePrice: cent, quotePrice: cent };
  assert.equal(canPublish(plan), true);
  assert.equal(canPublish({ ...plan, grossQuote: "5099" }), false);
  assert.equal(canPublish({ ...plan, payoutPolicy: "no-minimum" }), false);
  assert.equal(canPublish({ ...plan, payoutAnchorMs: undefined }), false);
  assert.equal(canPublish({ ...plan, memePrice: null }), false);
});

test("seven days releases a positive balance, even if only one asset accrued", () => {
  const cent = { numerator: "1", denominator: "100", evidence: {} };
  const due = { payoutAnchorMs: "1", endMs: String(7n * DAY_MS + 1n), grossMeme: "0",
    grossQuote: "1", reserve: "0", memePrice: cent, quotePrice: cent };
  assert.equal(payoutDue({ ...due, endMs: String(7n * DAY_MS) }), false);
  assert.equal(payoutDue(due), true);
  assert.equal(payoutDue({ ...due, grossQuote: "12", reserve: "1", quotePrice: null }), false);
  assert.equal(payoutDue({ ...due, grossMeme: "1", grossQuote: "0", quotePrice: null }), true);
  assert.equal(payoutDue({ ...due, grossQuote: "0" }), false);
  assert.equal(payoutDue({ ...due, memePrice: null }), false);
});
