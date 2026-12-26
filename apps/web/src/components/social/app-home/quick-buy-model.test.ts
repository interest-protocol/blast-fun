import assert from "node:assert/strict";
import test from "node:test";

import { SOCIAL_TRADE_BASE_COINS } from "@blast/core/modules/social/contracts/trades.ts";

import type { RowBuy } from "./phone-home-model.ts";
import { homeSlippage, swapQuoteRequest } from "./quick-buy-model.ts";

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
