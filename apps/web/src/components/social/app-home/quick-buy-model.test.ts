import assert from "node:assert/strict";
import test from "node:test";

import { SOCIAL_TRADE_BASE_COINS } from "@blast/core/modules/social/contracts/trades.ts";
import type { ActionState } from "#web/components/launchpad/transaction/action-machine.ts";

import type { RowBuy } from "./phone-home-model.ts";
import { curveKept, curveStep, homeSlippage, NOT_SENT, swapQuoteRequest } from "./quick-buy-model.ts";

const at = (phase: string, rest: Record<string, unknown> = {}) => ({ phase, input: {}, attempt: 1, ...rest }) as unknown as ActionState<unknown>;

test("curve step: waits while working, picks the wallet, finishes on the chain's word", () => {
  for (const phase of ["preflighting", "connecting", "signing", "reconciling"]) assert.deepEqual(curveStep(at(phase)), { kind: "wait" }, phase);
  assert.deepEqual(curveStep(at("choosing-signer")), { kind: "choose" });
  assert.deepEqual(curveStep(at("succeeded", { digest: "D" })), { kind: "done", digest: "D", sent: false });
  assert.deepEqual(curveStep(at("ambiguous", { digest: "D", message: "x" })), { kind: "done", digest: "D", sent: true }, "sent, not yet seen");
  assert.deepEqual(curveStep(at("rejected", { message: "You cancelled in your wallet." })), { kind: "cancelled", message: "You cancelled in your wallet." }, "a no in the wallet is a cancel, not a failure");
  assert.deepEqual(curveStep(at("failed", { message: "Out of gas. Code: gas_low." })), { kind: "failed", message: "Out of gas." }, "the code stays out of the toast");
  assert.deepEqual(curveStep(at("blocked", { block: { message: "The curve is full." } })), { kind: "failed", message: "The curve is full." });
  assert.equal(curveStep(at("review")).kind === "failed" && (curveStep(at("review")) as { review?: boolean }).review, true, "a changed review is cancelled, never signed");
  assert.deepEqual(curveStep(at("editing", { notice: null })), { kind: "failed", message: NOT_SENT }, "a submit that never started stops");
});

test("a buy that filled the curve says what the curve kept, and nothing where the tap's own amount is right", () => {
  const SUI = { decimals: 9, symbol: "SUI" };
  const bought = { kind: "Bought", quoteIn: 1_250_000_000n, quoteRefund: 750_000_000n, memeOutNet: 1n } as const;
  assert.equal(curveKept(bought, SUI), "1.25\u00a0SUI");
  assert.equal(curveKept({ ...bought, quoteRefund: 0n }, SUI), undefined, "it kept all of it");
  assert.equal(curveKept({ ...bought, paid: { atoms: 1n, decimals: 6, symbol: "USDC", landedAtoms: 1n } }, SUI), undefined, "paid through another coin");
  assert.equal(curveKept(bought, undefined), undefined);
  assert.equal(curveKept("unavailable", SUI), undefined);
  assert.equal(curveKept({ kind: "Sold", memeIn: 1n, quoteOutNet: 1n }, SUI), undefined);
});

test("swap quote: exactly the tap's amount in the pay coin, slippage kept in the quote's bounds", () => {
  const buy = (amount: string, pay: "sui" | "usdc", slippageBps?: number) =>
    ({ route: "swap", pay, amount, action: { side: "buy", coin: { coin_type: "0xa::c::C" }, slippageBps }, pill: { amount, coin: pay.toUpperCase(), enough: true } }) as unknown as RowBuy;
  assert.deepEqual(swapQuoteRequest(buy("1.5", "sui", 100)), { in_coin: SOCIAL_TRADE_BASE_COINS.sui, out_coin: "0xa::c::C", side: "buy", amount_in: "1500000000", slippage_bps: 100 });
  assert.equal(swapQuoteRequest(buy("5", "usdc", 1_000))?.slippage_bps, 500);
  assert.deepEqual([undefined, 0, 2.6, 1_000].map(homeSlippage), [100, 1, 3, 500], "curve buys and sells take the same bounds");
  assert.equal(swapQuoteRequest(buy("5", "usdc"))?.amount_in, "5000000");
  assert.equal(swapQuoteRequest(buy("0", "sui")), null);
  assert.equal(swapQuoteRequest(buy("x", "sui")), null);
});
