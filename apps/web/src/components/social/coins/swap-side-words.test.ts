import assert from "node:assert/strict";
import test from "node:test";

import { flipLabel, sideInFocus, sideWords } from "./swap-side-words.ts";

/**
 * The words that name a trade's sides. Pinned here rather than only through a rendered screen,
 * because the case that matters most -- the universal swap, where neither side is a buy -- is
 * reached by a screen with no coin in focus, and a screen cannot show the absence of a word it was
 * never going to draw.
 */

test("a side is named only where one coin is the subject", () => {
  assert.equal(sideInFocus("kstl"), true, "a meme coin in focus is being bought or sold");
  assert.equal(sideInFocus(null), false, "the universal swap has no subject");
  // SUI for USDC is neither a buy nor a sell, whichever way round it is pointed.
  assert.equal(sideInFocus("sui"), false);
  assert.equal(sideInFocus("usdc"), false);
});

test("buying offers the sell, selling offers the buy, and a swap offers neither", () => {
  assert.deepEqual(sideWords("buy"), { payLabel: "You pay", flipWord: "Sell" });
  assert.deepEqual(sideWords("sell"), { payLabel: "You sell", flipWord: "Buy" });
  // No side to name: the pay side says "You pay" and the flip stays a wordless square.
  assert.deepEqual(sideWords(null), { payLabel: "You pay", flipWord: null });
  assert.equal(sideWords("trade").flipWord, null, "a swap with no side names none");
});

test("the spoken name carries the word printed on the button", () => {
  assert.equal(flipLabel("Sell", "USDC", "KSTL"), "Flip to sell KSTL", "buying KSTL, the flip sells it");
  assert.equal(flipLabel("Buy", "KSTL", "USDC"), "Flip to buy KSTL", "selling KSTL, the flip buys it");
  assert.match(flipLabel(null, "SUI", "USDC"), /^Flip: sell USDC for SUI instead$/);
  for (const word of ["Buy", "Sell"] as const) {
    assert.match(flipLabel(word, "KSTL", "USDC").toLowerCase(), new RegExp(word.toLowerCase()), `the name says "${word}"`);
  }
});
