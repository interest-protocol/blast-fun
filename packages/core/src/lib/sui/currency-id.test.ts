import assert from "node:assert/strict";
import test from "node:test";

import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { sharedCurrencyId } from "@blast/core/lib/sui/currency-id.ts";

/** Both objects read on Sui mainnet, 2026-11-28. The Bridge compares them with Mayan's order before a wallet signs. */
test("the currency id of a coin follows from its type", () => {
  assert.equal(sharedCurrencyId(SUI_COIN_TYPE), "0xf256d3fb6a50eaa748d94335b34f2982fbc3b63ceec78cafaa29ebc9ebaf2bbc");
  assert.equal(sharedCurrencyId("0x2::sui::SUI"), sharedCurrencyId(SUI_COIN_TYPE), "the short spelling is the same coin");
  assert.equal(sharedCurrencyId(USDC_COIN_TYPE), "0x75cfbbf8c962d542e99a1d15731e6069f60a00db895407785b15d14f606f2b4a");
});
