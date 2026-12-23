import assert from "node:assert/strict";
import test from "node:test";
import { paymentStatus } from "./payment-status";
import type { TradeQuoteSnapshot } from "../trade/trade-quotes.ts";
import { fixtureQuote } from "../../../../test/fixtures/social/coins/swap-fixture.ts";
import { FIXTURE_COINS } from "../../../../test/fixtures/social/coins/coins-fixture-model.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

const request = { in_coin: SUI_COIN_TYPE, out_coin: USDC_COIN_TYPE, side: "sell", amount_in: "1000000000", slippage_bps: 50 } as const;
const quote = fixtureQuote(request, FIXTURE_COINS, { quote: "ok", trade: "ok", signedIn: true, fee: "sponsored" }, 1000);
const snapshot: TradeQuoteSnapshot = { key: "request", loading: false, error: null, quote, shown: null };
test("payment paths distinguish provider failure, no route, balance, expiry and submission", () => {
  assert.equal(paymentStatus({ ...snapshot, key: null }, request, 1000), "idle");
  assert.equal(paymentStatus({ ...snapshot, loading: true }, request, 1000), "quoting");
  assert.equal(paymentStatus(snapshot, request, 1000), "ready");
  assert.equal(paymentStatus(snapshot, request, 1000, true), "submitting");
  assert.equal(paymentStatus({ ...snapshot, error: { code: "service_unavailable" } }, request, 1000), "temporary-error");
  assert.equal(paymentStatus({ ...snapshot, quote: { ...quote, unavailable_reason: "no_pool" } }, request, 1000), "no-route");
  assert.equal(paymentStatus({ ...snapshot, quote: { ...quote, unavailable_reason: "not_tradable" } }, request, 1000), "unsupported");
  assert.equal(paymentStatus({ ...snapshot, quote: { ...quote, offer_refused: "insufficient_balance" } }, request, 1000), "insufficient-balance");
  assert.equal(paymentStatus(snapshot, request, quote.expires_at_ms!), "expired");
});

test("an offer pays only for what was asked", () => {
  const status = (change: Partial<typeof quote>) => paymentStatus({ ...snapshot, quote: { ...quote, ...change } }, request, 1000);
  assert.equal(status({ in_coin: `0x${"2".padStart(64, "0")}::sui::SUI` }), "ready", "the long form of the same coin");
  assert.equal(status({ amount_in: null }), "temporary-error");
  assert.equal(status({ amount_in: "1000000001" }), "temporary-error");
  assert.equal(status({ out_coin: SUI_COIN_TYPE }), "temporary-error");
  assert.equal(status({ side: "buy" }), "temporary-error");
  assert.equal(status({ slippage_bps: 500 }), "temporary-error");
  assert.equal(paymentStatus(snapshot, null, 1000), "temporary-error");
});
