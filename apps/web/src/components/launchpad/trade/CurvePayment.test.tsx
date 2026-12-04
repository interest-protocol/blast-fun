import assert from "node:assert/strict";
import test from "node:test";

import type { SocialTradeQuote } from "@blast/core/modules/social/contracts/trades.ts";
import type { WalletCoinView } from "#web/components/social/coins/coin-model.ts";
import { payCoinPrice, paymentFunding } from "./CurvePayment";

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

/**
 * 0175: the buy field's dollar presets need dollars per unit of the coin the
 * reader pays with. The curve's own quote coin carries no wallet price, so the
 * page's live quote rate prices it; a routed coin brings its own.
 */
const coin = (coinType: string, price: number | null): WalletCoinView => ({
  key: coinType, coinType, symbol: "C", name: "C", decimals: 9, atoms: 0n, amount: 0,
  price, value: null, iconUrl: null, round: true, presale: null,
});

test("0175: the curve's own quote coin is priced by the page's rate, a routed coin by its own", () => {
  const accepted = coin("0x2::sui::SUI", null);
  const routed = coin("0xabc::usdc::USDC", 1);
  assert.equal(payCoinPrice(accepted, accepted, "3.5"), 3.5, "the default pay coin, from the live rate");
  assert.equal(payCoinPrice(routed, accepted, "3.5"), 1, "a picked coin keeps its wallet price");
  assert.equal(payCoinPrice(accepted, accepted, null), null, "no rate read yet: the percent buttons stand in");
  assert.equal(payCoinPrice(accepted, accepted, "0"), null, "a zero rate buys nothing");
  assert.equal(payCoinPrice(accepted, accepted, "nope"), null);
  assert.equal(payCoinPrice(coin("0xdef::toad::TOAD", null), accepted, "3.5"), null, "a routed coin with no price");
  assert.equal(payCoinPrice(null, accepted, "3.5"), null);
});
