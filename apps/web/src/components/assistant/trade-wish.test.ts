import assert from "node:assert/strict";
import test from "node:test";

import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

import { decodeTradeAction, encodeTradeAction, tradeOpening } from "#web/components/social/coins/swap-model.ts";

import { wishedPayment, wishLabel, type TradePart } from "./trade-wish.ts";

const network = "sui:mainnet" as const;
const joey = { network, id: `0x${"ab".repeat(32)}::joey::JOEY` };
const sui = { network, id: "0x2::sui::SUI" };
const wish = (side: TradePart["side"], amount: TradePart["amount"]): TradePart => ({ kind: "trade", side, coin: joey, symbol: "JOEY", icon: null, amount });
const exact = (value: string, coin = sui, symbol = "SUI") => ({ kind: "exact" as const, value, coin, symbol });

test("a buy's button and the form it opens hold the same amount and coin", () => {
  const part = wish("buy", exact("5", sui, "not SUI"));
  assert.equal(wishLabel(part), "Buy JOEY for 5 SUI");
  const coin = { coin_type: joey.id, symbol: "JOEY", name: "Joey", decimals: 9, icon_url: null, usd_price: null, presale_id: null };
  const argument = encodeTradeAction({ side: "buy", coin, ...wishedPayment(part) });
  assert.equal(decodeTradeAction(argument)?.amount, "5");
  assert.equal(tradeOpening(argument)?.pair.in, "sui");
});

test("the button names no amount that the form would not hold", () => {
  for (const amount of [
    exact("1000", joey, "JOEY"), exact("0"), exact("-5"), exact("0.00000000001"),
    { kind: "percent", percent: 50 } as const, { kind: "open" } as const,
  ]) assert.equal(wishLabel(wish("buy", amount)), "Buy JOEY");
  assert.equal(wishLabel(wish("buy", exact("0.0000001", { network, id: USDC_COIN_TYPE }, "USDC"))), "Buy JOEY");
  assert.equal(wishLabel({ ...wish("buy", exact("5")), coin: sui, symbol: "SUI" }), "Buy SUI");
  assert.equal(wishLabel(wish("sell", exact("5"))), "Sell JOEY");
  assert.equal(wishLabel(wish("sell", { kind: "percent", percent: 50 })), "Sell JOEY");
});
