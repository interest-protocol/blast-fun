import assert from "node:assert/strict";
import test from "node:test";
import { exactDecimal } from "@blast/core/web/exact-amount.ts";
import { tradeDid, type TradeFacts } from "./trade-did.ts";

const fill = { usd: exactDecimal("100"), coins: exactDecimal("50") };
const facts = (part: Partial<TradeFacts>): TradeFacts => ({ action: null, soldBps: null, held: null, gainUsd: null, ...part });
const words = (part: Partial<TradeFacts>) => {
  const did = tradeDid(facts(part), fill);
  return did && [did.word, did.note, did.tone];
};

test("a trade says what it was to its wallet, and what is left at this trade's price", () => {
  assert.deepEqual(words({ action: "first_buy" }), ["First buy", null, undefined]);
  assert.deepEqual(words({ action: "buy_more", held: exactDecimal("600") }), ["Bought more", "holds $1.2K", undefined]);
  assert.deepEqual(words({ action: "sell_part", soldBps: 5_000, held: exactDecimal("50") }), ["Sold half", "holds $100", undefined]);
  assert.deepEqual(words({ action: "sell_part", soldBps: 9_999, held: exactDecimal("1") }), ["Sold 99%", "holds $2", undefined], "still holding never reads as sold out");
  assert.equal(words({ action: "sell_part", soldBps: 40 })?.[0], "Sold under 1%");
  assert.deepEqual(words({ action: "sell_all", gainUsd: "60" }), ["Sold all", "+$60 (+150%)", "up"]);
  assert.deepEqual(words({ action: "sell_all", gainUsd: "-100" }), ["Sold all", "−$100 (−50.0%)", "down"]);
  assert.deepEqual(words({ action: "sell_all", soldBps: 9_950, held: exactDecimal("3") }), ["Sold 99%", "holds $6", undefined], "a little left is not all");
});

test("a part that is not known is left out, and a trade with nothing known says nothing", () => {
  assert.deepEqual(words({ action: "sell_all" }), ["Sold all", null, undefined]);
  assert.deepEqual(words({ action: "sell_part", held: null }), ["Sold some", null, undefined]);
  assert.equal(tradeDid(null, fill), null);
});
