import assert from "node:assert/strict";
import test from "node:test";

import { coinNameIssue, coinNameRead, tickerStem } from "./coin-names.ts";

test("a name starts with the coin's own ticker and may add letters or digits after it", () => {
  assert.equal(coinNameIssue("x69", "X69"), null);
  assert.equal(coinNameIssue("x69army", "X69"), null);
  assert.equal(coinNameIssue("x69sui", "X69"), null);
  assert.equal(coinNameIssue("pepe", "X69"), "not_ticker");
  assert.equal(coinNameIssue("ax69", "X69"), "not_ticker");
  assert.equal(coinNameIssue("x6", "X69"), "not_ticker");
});

test("the ticker's letters and digits count, whatever else it carries", () => {
  assert.equal(tickerStem("$X-69"), "x69");
  assert.equal(coinNameIssue("x69", "$X-69"), null);
  assert.equal(coinNameIssue("x", "🚀"), "not_ticker");
});

test("only lowercase letters and digits, at most 20, never 0x", () => {
  assert.equal(coinNameIssue("X69", "X69"), "invalid");
  assert.equal(coinNameIssue("x69-army", "X69"), "invalid");
  assert.equal(coinNameIssue("x69" + "a".repeat(17), "X69"), null);
  assert.equal(coinNameIssue("x69" + "a".repeat(18), "X69"), "invalid");
  assert.equal(coinNameIssue("", "X69"), "invalid");
  assert.equal(coinNameIssue("0xabc", "0xabc"), "invalid");
});

test("major coins, brands and Blast's own words are reserved, and so is a coin whose ticker is one", () => {
  assert.equal(coinNameIssue("sui", "SUI"), "reserved");
  assert.equal(coinNameIssue("bitcoin", "BITCOIN"), "reserved");
  assert.equal(coinNameIssue("suidog", "SUI"), "reserved");
  assert.equal(coinNameIssue("admin", "ADMIN"), "reserved");
  assert.equal(coinNameIssue("blast", "BLAST"), "reserved");
  assert.equal(coinNameIssue("suidog", "SUIDOG"), null);
});

test("a listed coin keeps its own ticker when the word is reserved, and still cannot sound official", () => {
  for (const symbol of ["WAL", "SUI", "BLAST", "haSUI"]) assert.equal(coinNameIssue(tickerStem(symbol), symbol, true), null, symbol);
  assert.equal(coinNameIssue("walarmy", "WAL", true), null);
  assert.equal(coinNameIssue("walofficial", "WAL", true), "reserved");
  assert.equal(coinNameIssue("deepbook", "DEEP", true), "reserved");
  assert.equal(coinNameIssue("suilend", "SUI", true), "reserved");
  assert.equal(coinNameIssue("suitether", "SUI", true), "reserved", "another listed coin's ticker");
  assert.equal(coinNameIssue("suitether", "suiTETHER", true), null);
  assert.equal(coinNameIssue("walarmy", "WAL"), "reserved", "a coin that only copies the ticker");
});

test("slurs, profanity and sexual terms are refused, even glued to the ticker", () => {
  assert.equal(coinNameIssue("x69shit", "X69"), "blocked");
  assert.equal(coinNameIssue("x69porn", "X69"), "blocked");
  assert.equal(coinNameIssue("x69fuck", "X69"), "blocked");
  assert.equal(coinNameIssue("x69n1gger", "X69"), "blocked");
  assert.equal(coinNameIssue("cumcoin", "CUMCOIN"), "blocked");
  assert.equal(coinNameIssue("spicy", "SPICY"), null);
  assert.equal(coinNameIssue("grape", "GRAPE"), null);
});

test("a short ticker cannot spell a reserved name or an official-sounding one with the letters after it", () => {
  assert.equal(coinNameIssue("suiofficial", "S"), "reserved");
  assert.equal(coinNameIssue("suifoundation", "SU"), "reserved");
  assert.equal(coinNameIssue("btcofficial", "B"), "reserved");
  assert.equal(coinNameIssue("usdcsui", "U"), "reserved");
  assert.equal(coinNameIssue("binanceus", "BI"), "reserved");
  assert.equal(coinNameIssue("x69official", "X69"), "reserved");
  assert.equal(coinNameIssue("x69support", "X69"), "reserved");
  assert.equal(coinNameIssue("x69blast", "X69"), "reserved");
  // The ticker itself cannot carry the word either.
  assert.equal(coinNameIssue("blastteam", "BLASTTEAM"), "reserved");
  assert.equal(coinNameIssue("blastsupport", "BLASTSUPPORT"), "reserved");
  assert.equal(coinNameIssue("suiofficial", "SUIOFFICIAL"), "reserved");
  assert.equal(coinNameIssue("suifoundation", "SUIFOUNDATION"), "reserved");
  assert.equal(coinNameIssue("suinetwork", "SUINETWORK"), "reserved");
  assert.equal(coinNameIssue("x69team", "X69"), "reserved");
  assert.equal(coinNameIssue("x69steam", "X69"), null);
  assert.equal(coinNameIssue("suihelp", "SUIHELP"), "reserved");
  assert.equal(coinNameIssue("suitoken", "SUITOKEN"), "reserved");
  // A ticker that is itself the longer word keeps it, and ordinary endings pass.
  assert.equal(coinNameIssue("suix", "SUIX"), null);
  assert.equal(coinNameIssue("suixarmy", "SUIX"), null);
  assert.equal(coinNameIssue("bobby", "B"), null);
  assert.equal(coinNameIssue("x69army", "X69"), null);
});

test("glued slurs and digit stand-ins are refused", () => {
  for (const name of ["x69pedo", "x69rapist", "x69dick", "x69sex", "x69gook", "x69chink", "x695hit", "x69b17ch", "x69fuk", "x69fag", "x69cock"]) {
    assert.equal(coinNameIssue(name, "X69"), "blocked", name);
  }
});

test("a price in USDC, from a backend before names cost SUI, is never read as a sale, and the name still opens its coin", () => {
  const name = { name: "x69", coin_key: `0x${"a".repeat(64)}::x69::X69`, ends_at_ms: 1_800_000_000_000 };
  const old = { offer: { price_units: "1000000", price_version: "admin-2", days: 365 }, name };
  assert.deepEqual(coinNameRead.parse(old), { sale: null, offer: null, name });
});
