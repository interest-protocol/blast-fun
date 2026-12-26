import assert from "node:assert/strict";
import test from "node:test";

import { claimOwnTrade, dropOwnTrade, forgetOwnTrades, mayBeOwnCommitment, sendOwnCommitment, takeOwnTrade } from "./own-trades.ts";

const CAT = "0x2a::cat::CAT";
const TX = "43:1";
const LATER_TX = "44:7";

test("a receipt claims the next transaction reported on that coin and side", () => {
  forgetOwnTrades();
  claimOwnTrade("quick-buy:1", CAT, "buy");
  assert.equal(takeOwnTrade(CAT, "buy", TX), true, "the viewer just bought this coin");
  assert.equal(takeOwnTrade(CAT, "buy", LATER_TX), false, "one receipt covers one trade, so the next buy is somebody else's");
});

test("a claimed transaction stays the viewer's however its parts are reported", () => {
  forgetOwnTrades();
  claimOwnTrade("quick-buy:2", CAT, "buy");
  assert.equal(takeOwnTrade(CAT, "buy", TX), true);
  assert.equal(takeOwnTrade(CAT, "buy", TX), true, "a hint that names no quote coin is the same transaction");
});

test("a receipt shown twice for one trade is still one claim", () => {
  forgetOwnTrades();
  claimOwnTrade("sell:1", CAT, "sell");
  claimOwnTrade("sell:1", CAT, "sell");
  assert.equal(takeOwnTrade(CAT, "sell", TX), true);
  assert.equal(takeOwnTrade(CAT, "sell", LATER_TX), false, "the pending and the confirmed receipt are the same sale");
});

test("a receipt that already matched is not armed again by its confirmation", () => {
  forgetOwnTrades();
  claimOwnTrade("swap:3", CAT, "buy");
  assert.equal(takeOwnTrade(CAT, "buy", TX), true, "the pending receipt matched the viewer's own buy");
  claimOwnTrade("swap:3", CAT, "buy");
  assert.equal(takeOwnTrade(CAT, "buy", LATER_TX), false, "the confirmation is the same trade, so it claims nothing new");
  assert.equal(takeOwnTrade(CAT, "buy", TX), true, "and the trade it did match is still the viewer's");
});

test("a claim is for one coin and one side", () => {
  forgetOwnTrades();
  claimOwnTrade("quick-buy:4", CAT, "buy");
  assert.equal(takeOwnTrade("0x2a::dog::DOG", "buy", TX), false, "another coin");
  assert.equal(takeOwnTrade(CAT, "sell", TX), false, "the other direction");
  assert.equal(takeOwnTrade(CAT, "buy", TX), true);
});

test("the coin type is matched however it is written", () => {
  forgetOwnTrades();
  claimOwnTrade("quick-buy:5", "0x2::sui::SUI", "buy");
  assert.equal(takeOwnTrade(`0x${"0".repeat(63)}2::sui::SUI`, "buy", TX), true, "the feed's canonical form is the same coin");
});

test("a claim no report arrived for stops holding after its window", () => {
  forgetOwnTrades();
  const atMs = Date.now();
  claimOwnTrade("quick-buy:6", CAT, "buy", atMs);
  assert.equal(takeOwnTrade(CAT, "buy", TX, atMs + 61_000), false, "a trade this late is not the one the viewer made");
});

test("two buys of one coin take one receipt each", () => {
  forgetOwnTrades();
  claimOwnTrade("quick-buy:7", CAT, "buy");
  claimOwnTrade("quick-buy:8", CAT, "buy");
  assert.deepEqual(
    [takeOwnTrade(CAT, "buy", TX), takeOwnTrade(CAT, "buy", LATER_TX), takeOwnTrade(CAT, "buy", "45:2")],
    [true, true, false],
    "the viewer bought twice, so the third report is another trader's",
  );
});

test("a trade that failed on Sui leaves the next trader's on the tape", () => {
  forgetOwnTrades();
  claimOwnTrade("trade:a", CAT, "buy", 0);
  dropOwnTrade("trade:a");
  assert.equal(takeOwnTrade(CAT, "buy", TX, 1), false);
});

test("a commitment on a sale may be the viewer's while theirs is sent and for half a minute after, even a failed one", async () => {
  forgetOwnTrades();
  assert.equal(mayBeOwnCommitment("sale"), false);
  await assert.rejects(sendOwnCommitment("sale", async () => {
    assert.equal(mayBeOwnCommitment("sale", Date.now() + 600_000), true, "however long the wallet takes");
    assert.equal(mayBeOwnCommitment("another sale"), false);
    throw new Error("The answer was lost");
  }), /lost/);
  assert.equal(mayBeOwnCommitment("sale"), true, "it may still have landed");
  assert.equal(mayBeOwnCommitment("sale", Date.now() + 31_000), false);
});
