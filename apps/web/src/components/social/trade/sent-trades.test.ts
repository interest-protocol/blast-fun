import assert from "node:assert/strict";
import test from "node:test";

import { leaveOpenTrade, leftOpen } from "#web/components/launchpad/trade/open-trade.ts";

import { browserStorage } from "../../../../test/fixtures/social/trade/batch-fixtures.ts";
import { adoptSentTrades, anySentTrade, clearSentTrade, saveSentTrade, sentTrades, type SentTrade } from "./sent-trades.ts";

const DAY = 24 * 60 * 60_000;
const digest = (letter: string) => letter.repeat(43);
const sent = (letter: string, sentAt = Date.now()): SentTrade => ({
  digest: digest(letter), sentAt, sponsored: true, coins: [{ side: "buy", coin: "0xa::moon::MOON", symbol: "MOON", amount: "1 SUI" }], objects: [{ id: "0xc0", version: "7" }],
});

test("a trade sent before a reload is handed out once, and gone once it settled", (t) => {
  const old = sent("A");
  const kept = browserStorage(t, { "blast:sent-trades:0x1": JSON.stringify([old]), "blast:theme": "dark" });
  assert.equal(anySentTrade(), true);
  assert.deepEqual(adoptSentTrades("0x2"), [], "another wallet's stays its own");
  assert.deepEqual([adoptSentTrades("0x1"), adoptSentTrades("0x1")], [[old], []]);
  clearSentTrade("0x1", old);
  assert.deepEqual([anySentTrade(), Object.keys(kept)], [false, ["blast:theme"]]);
});

test("a trade this page sent is its own to follow, and the page after a reload finds it", (t) => {
  const kept = browserStorage(t);
  const [first, second] = [sent("B"), sent("C")];
  saveSentTrade("0x3", first);
  saveSentTrade("0x3", second);
  assert.deepEqual(adoptSentTrades("0x3"), []);
  assert.deepEqual(JSON.parse(kept["blast:sent-trades:0x3"]!), [first, second]);
});

test("a trade that can no longer run, or is not one, is left out", (t) => {
  const [young, old] = [sent("D", Date.now() - 2 * DAY), sent("E", Date.now() - 4 * DAY)];
  browserStorage(t, { "blast:sent-trades:0x4": JSON.stringify([old, { digest: "?" }, null, young]), "blast:sent-trades:0x5": "{" });
  assert.deepEqual(adoptSentTrades("0x4"), [young]);
  assert.deepEqual(adoptSentTrades("0x5"), []);
  browserStorage(t, { "blast:sent-trades:0x5": JSON.stringify([old]) });
  assert.equal(anySentTrade(), false, "nobody has to look for it");
});

test("a browser that blocks storage sends trades all the same", (t) => {
  const before = globalThis.window;
  globalThis.window = { get localStorage(): Storage { throw new Error("blocked"); } } as never;
  t.after(() => { globalThis.window = before; });
  saveSentTrade("0x6", sent("F"));
  assert.equal(anySentTrade(), false);
  clearSentTrade("0x6", sent("F"));
  assert.deepEqual(adoptSentTrades("0x6"), []);
});

test("storage that is full hides no trade this page sent, and brings none back whose end is known", (t) => {
  const old = sent("H");
  const kept = browserStorage(t, { "blast:sent-trades:0x8": JSON.stringify([old]) });
  const digests = () => sentTrades("0x8").map((each) => each.digest);
  const write = Object.getOwnPropertyDescriptor(kept, "setItem")!.value as Storage["setItem"];
  Object.defineProperty(kept, "setItem", { configurable: true, value: () => { throw new Error("full"); } });
  saveSentTrade("0x8", sent("I"));
  assert.deepEqual(digests(), [old.digest, digest("I")]);
  clearSentTrade("0x8", old);
  assert.deepEqual(digests(), [digest("I")]);
  Object.defineProperty(kept, "setItem", { value: write });
  saveSentTrade("0x8", sent("J"));
  assert.deepEqual((JSON.parse(kept["blast:sent-trades:0x8"]!) as SentTrade[]).map((each) => each.digest), [digest("I"), digest("J")], "written as soon as there is room");
});

test("the page of each curve coin knows of a lost one-tap trade, and is free again once its end is known", (t) => {
  const kept = browserStorage(t);
  const [moon] = sent("G").coins;
  const trade: SentTrade = { ...sent("G"), coins: [{ ...moon!, launchId: "0x1a" }, { ...moon!, side: "sell", launchId: "0x1b" }, moon!] };
  const open = () => ["0x1a", "0x1b"].map((launchId) => leftOpen({ launchId, address: "0x7" }).map(({ side, tapped }) => [side, tapped]));
  saveSentTrade("0x7", trade);
  assert.deepEqual(open(), [[], []], "the round itself still waits for it");
  leaveOpenTrade(trade.digest);
  assert.deepEqual(open(), [[["buy", true]], [["sell", true]]]);
  clearSentTrade("0x7", trade);
  assert.deepEqual([open(), Object.keys(kept)], [[[], []], []]);
});
