import assert from "node:assert/strict";
import test from "node:test";
import { exactText } from "@blast/core/web/exact-amount.ts";
import { bigTradeFloor, isBigTrade, tradeSizeLabel } from "./trade-size.ts";

const floor = (usd: readonly (string | null)[]) => exactText(bigTradeFloor(usd));

test("a big trade is one of the largest 5% of the latest 200, and never under $50", () => {
  const busy = Array.from({ length: 200 }, (_, i) => String(1_000 - i));
  assert.equal(floor(busy), "991", "the tenth largest of 200");
  assert.equal(floor([...busy, "9000000"]), "991", "trades further back do not count");
  const small = Array.from({ length: 200 }, (_, i) => String(i / 10));
  assert.equal(floor(small), "50");
  assert.ok(!isBigTrade("49.99", bigTradeFloor(small)));
  assert.ok(isBigTrade("50", bigTradeFloor(small)));
  assert.ok(!isBigTrade(null, bigTradeFloor(small)), "a trade with unknown dollars is never called big");
});

test("a quiet coin's one large trade stands out alone", () => {
  const usd = ["3", "800", "60", "2", "55", null];
  const line = bigTradeFloor(usd);
  assert.deepEqual(usd.filter(value => isBigTrade(value, line)), ["800"]);
});

test("each size says itself in a word", () => {
  assert.deepEqual(([0, 1, 100, 1_000, 10_000] as const).map(tradeSizeLabel), ["Any size", "≥ $1", "≥ $100", "≥ $1K", "≥ $10K"]);
});
