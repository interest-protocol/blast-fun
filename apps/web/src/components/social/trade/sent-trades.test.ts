import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { adoptSentTrades, anySentTrade, clearSentTrade, saveSentTrade, type SentTrade } from "./sent-trades.ts";

const DAY = 24 * 60 * 60_000;
const digest = (letter: string) => letter.repeat(43);
const sent = (letter: string, sentAt = Date.now()): SentTrade => ({
  digest: digest(letter), sentAt, coins: [{ side: "buy", coin: "0xa::moon::MOON", symbol: "MOON", amount: "1 SUI" }], objects: [{ id: "0xc0", version: "7" }],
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

test("a trade sent before a reload is handed out once, and gone once it settled", (t) => {
  const old = sent("A");
  const kept = storage(t, { "blast:sent-trades:0x1": JSON.stringify([old]), "blast:theme": "dark" });
  assert.equal(anySentTrade(), true);
  assert.deepEqual(adoptSentTrades("0x2"), [], "another wallet's stays its own");
  assert.deepEqual([adoptSentTrades("0x1"), adoptSentTrades("0x1")], [[old], []]);
  clearSentTrade("0x1", old.digest);
  assert.deepEqual([anySentTrade(), Object.keys(kept)], [false, ["blast:theme"]]);
});

test("a trade this page sent is its own to follow, and the page after a reload finds it", (t) => {
  const kept = storage(t);
  const [first, second] = [sent("B"), sent("C")];
  saveSentTrade("0x3", first);
  saveSentTrade("0x3", second);
  assert.deepEqual(adoptSentTrades("0x3"), []);
  assert.deepEqual(JSON.parse(kept["blast:sent-trades:0x3"]!), [first, second]);
});

test("a trade that can no longer run, or is not one, is left out", (t) => {
  const [young, old] = [sent("D", Date.now() - 2 * DAY), sent("E", Date.now() - 4 * DAY)];
  storage(t, { "blast:sent-trades:0x4": JSON.stringify([old, { digest: "?" }, null, young]), "blast:sent-trades:0x5": "{" });
  assert.deepEqual(adoptSentTrades("0x4"), [young]);
  assert.deepEqual(adoptSentTrades("0x5"), []);
});

test("a browser that blocks storage sends trades all the same", (t) => {
  const before = globalThis.window;
  globalThis.window = { get localStorage(): Storage { throw new Error("blocked"); } } as never;
  t.after(() => { globalThis.window = before; });
  saveSentTrade("0x6", sent("F"));
  assert.equal(anySentTrade(), false);
  clearSentTrade("0x6", digest("F"));
  assert.deepEqual(adoptSentTrades("0x6"), []);
});
