import assert from "node:assert/strict";
import test from "node:test";

import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { SUI_FEE_RESERVE_ATOMS, type WalletCoinView } from "#web/components/social/coins/coin-model.ts";
import { enterPrefillAmount, missingPayCoin, nextMissingPayCoin, prefillNotice, prefillReadFailed, readyAtoms, routedPayBalance } from "./CurvePayment";
import type { CurveTradeInput } from "./curve-adapter";

const sui = { coinType: SUI_COIN_TYPE } as WalletCoinView;
const usdc = { coinType: USDC_COIN_TYPE } as WalletCoinView;

test("the rail's pay balance is the routed coin's spendable balance, only while Buy pays by route", () => {
  const ready = { status: "ready", atoms: SUI_FEE_RESERVE_ATOMS + 5n } as const;
  assert.deepEqual(routedPayBalance(true, ready, sui), { status: "ready", atoms: 5n }, "SUI keeps its gas reserve");
  assert.deepEqual(routedPayBalance(true, { status: "ready", atoms: 7n }, usdc), { status: "ready", atoms: 7n });
  assert.equal(routedPayBalance(false, ready, sui), undefined, "paid directly");
  assert.equal(routedPayBalance(true, ready, null), undefined, "no coin yet");
  const loading = { status: "loading" } as const;
  assert.equal(routedPayBalance(true, loading, usdc), loading, "unread stays as read");
  assert.equal(readyAtoms({ status: "ready", atoms: 3n }), 3n);
  assert.equal(readyAtoms(loading), null);
});

test("the missing-coin words arm once Buy's amount is empty and go at the first amount typed after", () => {
  assert.equal(missingPayCoin(null), null);
  const fresh = missingPayCoin("DEEP is gone");
  assert.deepEqual(fresh, { text: "DEEP is gone", armed: false });
  assert.equal(nextMissingPayCoin(fresh, "5"), fresh, "the amount from before the words never counts as typed");
  const armed = nextMissingPayCoin(fresh, "");
  assert.deepEqual(armed, { text: "DEEP is gone", armed: true });
  assert.equal(nextMissingPayCoin(armed, ""), armed, "still empty: the same words");
  assert.equal(nextMissingPayCoin(armed, "1"), null, "typed: gone");
  assert.equal(nextMissingPayCoin(null, ""), null);
});

test("the prefill's notice: a failed read of the named coin with Try again, else the missing-coin words", () => {
  const retry = () => undefined;
  assert.equal(prefillReadFailed({ payKey: "deep", seq: 1 }, { status: "error" }), true);
  assert.equal(prefillReadFailed({ seq: 1 }, { status: "error" }), false, "no named coin: the read does not matter");
  assert.equal(prefillReadFailed({ payKey: "deep", seq: 1 }, { status: "ready" }), false);
  assert.equal(prefillReadFailed(undefined, { status: "error" }), false);
  assert.deepEqual(prefillNotice(true, { message: "Offline", retry }, null), { text: "Offline", retry });
  assert.deepEqual(prefillNotice(true, { retry }, { text: "gone", armed: false }), { text: "Your wallet could not load. Nothing changed.", retry });
  assert.deepEqual(prefillNotice(false, { message: "Offline", retry }, { text: "gone", armed: true }), { text: "gone" });
  assert.equal(prefillNotice(false, { retry }, null), null);
});

test("Home's amount enters Buy, its payment cleared, only while Buy can still be edited", () => {
  const input = { amount: "1", slippageBps: "100", payment: { quoteId: "q" } } as unknown as CurveTradeInput;
  for (const phase of ["editing", "blocked", "rejected", "failed"]) {
    const edits: CurveTradeInput[] = [];
    enterPrefillAmount({ getState: () => ({ phase, input }) as never, edit: (next) => void edits.push(next) }, "2.5");
    assert.deepEqual(edits, [{ ...input, amount: "2.5", payment: undefined }], phase);
  }
  for (const phase of ["signing", "submitted", "succeeded"]) {
    const edits: CurveTradeInput[] = [];
    enterPrefillAmount({ getState: () => ({ phase, input }) as never, edit: (next) => void edits.push(next) }, "2.5");
    assert.deepEqual(edits, [], phase);
  }
});
