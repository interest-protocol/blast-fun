import assert from "node:assert/strict";
import test from "node:test";

import { type LiveTrade, nextOut, NO_TRADES, putOut, takeTrade } from "./live-trades.ts";

const trade = (id: string, usd: number, at: number, coinType = "a"): LiveTrade => ({ id, coinType, usd, at, side: "buy", trader: null });

test("a trade stays long enough to be read, unless a bigger one comes", () => {
  const first = takeTrade(NO_TRADES, trade("1", 50, 1_000), 1_000);
  assert.equal(first.trade?.id, "1");
  assert.equal(takeTrade(first, trade("2", 20, 2_000), 2_000), first);
  assert.equal(takeTrade(first, trade("3", 80, 2_000), 2_000).trade?.id, "3");
  assert.equal(takeTrade(first, trade("4", 20, 4_000), 4_000).trade?.id, "4");
});

test("only a big trade lights its tile, and not again at once", () => {
  assert.equal(takeTrade(NO_TRADES, trade("1", 99, 1_000), 1_000).glows.size, 0);
  const lit = takeTrade(NO_TRADES, trade("1", 100, 1_000), 1_000);
  assert.equal(lit.glows.get("a")?.id, "1");
  assert.equal(takeTrade(lit, trade("2", 500, 2_000), 2_000).glows.get("a")?.id, "1");
  assert.equal(takeTrade(lit, trade("3", 500, 5_000), 5_000).glows.get("a")?.id, "3");
  assert.equal(takeTrade(lit, trade("4", 500, 2_000, "b"), 2_000).glows.size, 2);
});

test("a flash goes out by itself, and its tile still rests", () => {
  const lit = takeTrade(NO_TRADES, trade("1", 100, 1_000), 1_000);
  assert.deepEqual([nextOut(NO_TRADES, 1_000), nextOut(lit, 1_400)], [null, 600]);
  assert.equal(putOut(lit, 1_400), lit);
  const out = putOut(lit, 2_000);
  assert.deepEqual([out.glows.size, out.trade?.id], [0, "1"]);
  assert.equal(takeTrade(out, trade("2", 500, 2_500), 2_500).glows.size, 0);
  assert.equal(takeTrade(out, trade("3", 500, 4_000), 4_000).glows.get("a")?.id, "3");
});

test("dust, old news and a trade without a size are left out", () => {
  for (const [usd, at] of [[0.5, 100_000], [500, 1_000], [Number.NaN, 100_000]] as const) assert.equal(takeTrade(NO_TRADES, trade("1", usd, at), 100_000), NO_TRADES);
});
