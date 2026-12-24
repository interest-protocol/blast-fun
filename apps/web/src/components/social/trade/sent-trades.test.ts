import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { clearSentTrade, saveSentTrade, sentTrades, type SentTrade } from "./sent-trades.ts";

const DAY = 24 * 60 * 60_000;
const digest = (letter: string) => letter.repeat(43);
const sent = (letter: string, sentAt = Date.now()): SentTrade => ({
  digest: digest(letter), sentAt, coins: [{ side: "sell", coin: "0xa::moon::MOON", symbol: "MOON", amount: "100%" }], objects: [{ id: "0xc0", version: "7" }],
});

/** The browser's storage, as another page left it. */
function storage(t: TestContext, left: Record<string, string> = {}) {
  const kept: Record<string, string> = { ...left };
  Object.defineProperties(kept, {
    getItem: { value: (key: string) => kept[key] ?? null },
    setItem: { value: (key: string, value: string) => { kept[key] = value; } },
    removeItem: { value: (key: string) => { delete kept[key]; } },
  });
  const before = globalThis.window;
  globalThis.window = { localStorage: kept } as never;
  t.after(() => { globalThis.window = before; });
  return kept;
}

test("the page after a reload finds what the wallet sent, until it settled", (t) => {
  const kept = storage(t, { "blast:theme": "dark" });
  const [first, second] = [sent("A"), sent("B")];
  saveSentTrade("0x1", first);
  saveSentTrade("0x1", second);
  assert.deepEqual(JSON.parse(kept["blast:sent-trades:0x1"]!), [first, second]);
  assert.deepEqual([sentTrades("0x1"), sentTrades("0x2")], [[first, second], []], "another wallet's stays its own");
  clearSentTrade("0x1", first.digest);
  clearSentTrade("0x1", second.digest);
  assert.deepEqual(Object.keys(kept), ["blast:theme"]);
});

test("a trade that can no longer run, or is not one, is left out", (t) => {
  const [young, old] = [sent("D", Date.now() - 2 * DAY), sent("E", Date.now() - 4 * DAY)];
  storage(t, { "blast:sent-trades:0x4": JSON.stringify([old, { digest: "?" }, null, young]), "blast:sent-trades:0x5": "{" });
  assert.deepEqual([sentTrades("0x4"), sentTrades("0x5")], [[young], []]);
});

test("in a browser that blocks storage the page still knows what it sent", (t) => {
  const before = globalThis.window;
  globalThis.window = { get localStorage(): Storage { throw new Error("blocked"); } } as never;
  t.after(() => { globalThis.window = before; });
  const trade = sent("F");
  saveSentTrade("0x6", trade);
  assert.deepEqual(sentTrades("0x6"), [trade]);
  clearSentTrade("0x6", trade.digest);
  assert.deepEqual(sentTrades("0x6"), []);
});
