import assert from "node:assert/strict";
import test from "node:test";

import { claimOwnTrade, forgetOwnTrades, takeOwnTrade } from "./own-trades.ts";

const CAT = "0x2a::cat::CAT";

test("a receipt claims the next report of that coin and side", () => {
  forgetOwnTrades();
  claimOwnTrade("quick-buy:1", CAT, "buy");
  assert.equal(takeOwnTrade(CAT, "buy"), true, "the viewer just bought this coin");
  assert.equal(takeOwnTrade(CAT, "buy"), false, "one receipt covers one trade, so the next buy is somebody else's");
});

test("a receipt shown twice for one trade is still one claim", () => {
  forgetOwnTrades();
  claimOwnTrade("sell:1", CAT, "sell");
  claimOwnTrade("sell:1", CAT, "sell");
  assert.equal(takeOwnTrade(CAT, "sell"), true);
  assert.equal(takeOwnTrade(CAT, "sell"), false, "the pending and the confirmed receipt are the same sale");
});

test("a claim is for one coin and one side", () => {
  forgetOwnTrades();
  claimOwnTrade("quick-buy:2", CAT, "buy");
  assert.equal(takeOwnTrade("0x2a::dog::DOG", "buy"), false, "another coin");
  assert.equal(takeOwnTrade(CAT, "sell"), false, "the other direction");
  assert.equal(takeOwnTrade(CAT, "buy"), true);
});

test("the coin type is matched however it is written", () => {
  forgetOwnTrades();
  claimOwnTrade("quick-buy:3", "0x2::sui::SUI", "buy");
  assert.equal(takeOwnTrade(`0x${"0".repeat(63)}2::sui::SUI`, "buy"), true, "the feed's canonical form is the same coin");
});

test("a claim no report arrived for stops holding after its window", () => {
  forgetOwnTrades();
  const atMs = Date.now();
  claimOwnTrade("quick-buy:4", CAT, "buy", atMs);
  assert.equal(takeOwnTrade(CAT, "buy", atMs + 61_000), false, "a trade this late is not the one the viewer made");
});
