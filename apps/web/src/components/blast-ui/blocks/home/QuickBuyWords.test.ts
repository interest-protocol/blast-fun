import assert from "node:assert/strict";
import test from "node:test";

import { quickBuyLabel as desktopLabel, quickBuyTip } from "./desktop/coin.ts";
import { quickBuyLabel as phoneLabel } from "./phone/coin.ts";

/*
 * A bolt that cannot buy used to say only "not enough USDC", which left a reader to go and look the
 * figure up, and a reader using their eyes nothing at all: the button simply dimmed. Both sheets say
 * what the wallet holds now, and the same sentence is the button's tooltip.
 */

test("a bolt that can buy names the amount and the coin", () => {
  assert.equal(phoneLabel({ amount: "10", coin: "SUI", enough: true, held: "140.10", signs: true }, "Dune"), "Quick buy 10 SUI of Dune");
  assert.equal(desktopLabel({ amount: "10", coin: "SUI", enough: true, held: "140.10", signs: true }, "Dune"), "Quick buy 10 SUI of Dune");
});

test("a bolt that cannot buy says what the wallet holds", () => {
  assert.equal(phoneLabel({ amount: "5", coin: "USDC", enough: false, held: "0.09", signs: true }, "Stone Cut"),
    "You have 0.09 USDC, this buy needs 5. Change amount");
  assert.equal(desktopLabel({ amount: "5", coin: "USDC", enough: false, held: "0.09", signs: true }, "Stone Cut"),
    "You have 0.09 USDC, this buy needs 5");
});

test("a bolt short of its coin that may pay with another coin says so, and what the wallet holds", () => {
  assert.equal(phoneLabel({ amount: "5", coin: "SUI", enough: false, routes: true, held: "0.40", signs: true }, "Dune"),
    "Quick buy 5 SUI of Dune, paid with another coin. You have 0.40 SUI.");
  assert.equal(desktopLabel({ amount: "5", coin: "SUI", enough: false, routes: true, held: "0.40", signs: true }, "Dune"),
    "Quick buy 5 SUI of Dune, paid with another coin. You have 0.40 SUI");
  assert.deepEqual(quickBuyTip({ amount: "5", coin: "SUI", enough: false, routes: true, signs: true }, false), { say: "Buy 5 SUI in one tap, paid with another coin" });
});

test("without a balance read it says only that the wallet is short", () => {
  assert.equal(phoneLabel({ amount: "5", coin: "USDC", enough: false, held: null, signs: true }, "Stone Cut"),
    "Not enough USDC to quick buy 5 USDC of Stone Cut. Change amount");
  assert.equal(desktopLabel({ amount: "5", coin: "USDC", enough: false, signs: true }, "Stone Cut"),
    "Not enough USDC to quick buy 5 USDC of Stone Cut");
  assert.equal(desktopLabel({ amount: null, coin: "SUI", enough: true, signs: true }, "Dune"), "Quick buy: set an amount first");
});

/*
 * The desktop ⚡'s hover tip says what one tap does from the live amount and coin, and when it
 * cannot buy, the next move. The Shift line shows only where Shift opens the buy dialog.
 */
test("the desktop tip names the tap, the amount and the coin", () => {
  assert.deepEqual(quickBuyTip({ amount: "5", coin: "SUI", enough: true, signs: true }, true),
    { say: "Buy 5 SUI in one tap", hint: "Shift-click to set the amount" });
  assert.deepEqual(quickBuyTip({ amount: "2.5", coin: "USDC", enough: true, signs: true }, false), { say: "Buy 2.5 USDC in one tap" });
});

test("a desktop tip that cannot buy says the next move", () => {
  assert.deepEqual(quickBuyTip({ amount: "5", coin: "SUI", enough: false, signs: true }, true),
    { say: "Top up SUI to buy 5 SUI", hint: "Shift-click to set the amount" });
  assert.deepEqual(quickBuyTip({ amount: null, coin: "USDC", enough: true, signs: true }, true), { say: "Set an amount to buy in one tap" });
});

/* An open presale's ⚡ opens the join sheet (Shift too), so its tip says join and has no Shift line. */
test("a presale ⚡'s tip says join, not one tap", () => {
  assert.deepEqual(quickBuyTip({ amount: "5", coin: "SUI", enough: true, signs: false }, true), { say: "Buy 5 SUI · Review the presale" });
  assert.deepEqual(quickBuyTip({ amount: "5", coin: "SUI", enough: false, signs: false }, true), { say: "Top up SUI to join with 5 SUI" });
});

test("desktop and phone announce the presale, effective amount and wallet currency", () => {
  const ready = { amount: "2.5", coin: "USDC", enough: true, signs: false } as const;
  const short = { amount: "5", coin: "SUI", enough: false, signs: false } as const;

  assert.equal(desktopLabel(ready, "Dune"), "Buy 2.5 USDC · Review the Dune presale");
  assert.equal(phoneLabel(ready, "Dune"), "Buy 2.5 USDC · Review the Dune presale");
  assert.deepEqual(quickBuyTip(ready, true), { say: "Buy 2.5 USDC · Review the presale" });

  assert.equal(desktopLabel(short, "Stone Cut"), "Top up SUI to join the Stone Cut presale with 5 SUI");
  assert.equal(phoneLabel(short, "Stone Cut"), "Top up SUI to join the Stone Cut presale with 5 SUI");

  const unset = { ...ready, amount: null };
  assert.equal(desktopLabel(unset, "Dune"), "Set an amount to join the Dune presale");
  assert.deepEqual(quickBuyTip(unset, true), { say: "Set an amount to join the presale" });
});
