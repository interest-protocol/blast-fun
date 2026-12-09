import assert from "node:assert/strict";
import test from "node:test";

import type { SocialTradeQuote } from "@blast/core/modules/social/contracts/trades.ts";
import { buyNoticeOf, nextBuyNotice, paymentFunding } from "./CurvePayment";

const quote = { min_out: "123" } as SocialTradeQuote;

test("a routed payment above the balance is still priced from the refused quote", () => {
  assert.equal(paymentFunding(true, "insufficient-balance", quote), "123");
  assert.equal(paymentFunding(true, "ready", quote), "123");
  for (const status of ["idle", "quoting", "temporary-error", "expired", "no-route"] as const) {
    assert.equal(paymentFunding(true, status, quote), null, status);
  }
  assert.equal(paymentFunding(true, "insufficient-balance", null), null);
  assert.equal(paymentFunding(false, "insufficient-balance", quote), undefined, "unrouted pays with the typed amount");
});

test("Sell holds only a notice Buy draws above its button, with the quote it was drawn from", () => {
  assert.equal(buyNoticeOf(true, false, "idle", null), null, "an idle route draws nothing, so nothing is held");
  assert.equal(buyNoticeOf(true, true, "ready", quote), null, "a ready route sits in the details");
  assert.equal(buyNoticeOf(false, false, "no-route", null), null, "paid directly");
  assert.deepEqual(buyNoticeOf(true, false, "no-route", quote), { status: "no-route", quote });
  const shown = { status: "quoting", quote: null } as const;
  assert.equal(nextBuyNotice(null, true, shown), shown, "Buy's notice is taken");
  assert.equal(nextBuyNotice(shown, false, null), shown, "Sell keeps it");
  assert.equal(nextBuyNotice(shown, true, { status: "quoting", quote }), shown, "same status: the first quote stays, so a fresh quote object never re-renders");
  assert.equal(nextBuyNotice(shown, true, null), null, "Buy's notice gone: nothing held");
  const short = (reason: "input" | "gas") => ({ status: "insufficient-balance", quote: { ...quote, balance_failure: { reason, coin_type: "0x2::sui::SUI", required_atoms: "2", available_atoms: "1" } } }) as const;
  const coinShort = short("input");
  assert.equal(nextBuyNotice(coinShort, true, short("input")), coinShort, "same wording: kept");
  const gasShort = short("gas");
  assert.equal(nextBuyNotice(coinShort, true, gasShort), gasShort, "short of gas instead of the coin: the held copy follows Buy's new wording");
});
