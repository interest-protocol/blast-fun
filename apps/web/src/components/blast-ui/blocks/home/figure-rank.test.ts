import assert from "node:assert/strict";
import test from "node:test";

import { figureSlot, figureWeight, figuresThisTurn, rankFigures } from "./figure-rank.ts";

const parts = [{ key: "volume" }, { key: "holders" }, { key: "sides" }, { key: "liq" }] as const;
const keys = (ranked: readonly { key: string }[]) => ranked.map((part) => part.key);

test("an ordinary coin ranks how much traded above how many hold it", () => {
  assert.deepEqual(keys(rankFigures(parts, {}, false)), ["volume", "holders", "sides", "liq"]);
});

test("holders arriving fast outrank an ordinary volume", () => {
  // This is the case the old fixed order always lost: the holder count was the figure that fell off
  // whichever coin had traded, so the one fact telling two coins apart was the one that went.
  assert.deepEqual(keys(rankFigures(parts, {}, true)), ["holders", "volume", "sides", "liq"]);
});

test("a figure at the top of its lane leads, whatever it is", () => {
  assert.deepEqual(keys(rankFigures(parts, { liquidity: true }, false)), ["liq", "volume", "holders", "sides"]);
  assert.deepEqual(keys(rankFigures(parts, { buys: true }, false)), ["sides", "volume", "holders", "liq"]);
});

test("top of its lane beats arriving fast, so the loudest signal still wins", () => {
  assert.ok(figureWeight("volume", { volume: true }, false) > figureWeight("holders", {}, true));
});

test("ties keep the order they came in, so an unremarkable coin never shuffles", () => {
  const twice = () => keys(rankFigures(parts, {}, false));
  assert.deepEqual(twice(), twice());
});

test("a row with room for everything holds still", () => {
  const two = [{ key: "volume" }, { key: "holders" }] as const;
  for (const turn of [0, 1, 2, 7]) {
    assert.deepEqual(keys(figuresThisTurn(two, 2, turn)), ["volume", "holders"], `turn ${turn} never moves`);
  }
});

test("with one slot the leader takes every other turn and the rest share what is left", () => {
  const seen = [0, 1, 2, 3, 4, 5, 6, 7].map((turn) => keys(figuresThisTurn(parts, 1, turn))[0]);
  assert.deepEqual(seen, ["volume", "holders", "volume", "sides", "volume", "liq", "volume", "holders"]);
});

test("every figure comes round, so nothing is hidden for good", () => {
  const seen = new Set<string>();
  for (let turn = 0; turn < 24; turn += 1) seen.add(keys(figuresThisTurn(parts, 1, turn))[0]!);
  assert.deepEqual([...seen].sort(), ["holders", "liq", "sides", "volume"]);
});

test("with two slots the leader holds the first one outright", () => {
  for (const turn of [0, 1, 2, 3]) {
    assert.equal(keys(figuresThisTurn(parts, 2, turn))[0], "volume", `turn ${turn} keeps the leader pinned`);
  }
  assert.deepEqual([0, 1, 2].map((t) => keys(figuresThisTurn(parts, 2, t))[1]), ["holders", "sides", "liq"]);
});

test("a frozen clock shows the leader, so a paused row is never a blank one", () => {
  assert.deepEqual(keys(figuresThisTurn(parts, 1, 0)), ["volume"]);
});

test("one figure and no room still shows that figure", () => {
  assert.deepEqual(keys(figuresThisTurn([{ key: "volume" }], 1, 5)), ["volume"]);
  assert.deepEqual(figuresThisTurn(parts, 0, 3), []);
});

test("the slot names every figure sharing it, so it can be sized for the widest", () => {
  const ranked = [{ key: "volume" }, { key: "holders" }, { key: "liq" }];
  // One slot: every figure passes through it, including the leader on its even turns.
  const one = figureSlot(ranked, 1, 0);
  assert.deepEqual(one.pinned, []);
  assert.deepEqual(one.taking.map((part) => part.key), ["volume", "holders", "liq"]);
  assert.equal(one.active?.key, "volume");
  assert.equal(figureSlot(ranked, 1, 1).active?.key, "holders");
  // Two slots: the leader holds the first and only the rest share the second.
  const two = figureSlot(ranked, 2, 0);
  assert.deepEqual(two.pinned.map((part) => part.key), ["volume"]);
  assert.deepEqual(two.taking.map((part) => part.key), ["holders", "liq"]);
  assert.equal(two.active?.key, "holders");
  // Room for everything: nothing turns, so no slot is drawn and the clock is never read.
  const still = figureSlot(ranked, 3, 7);
  assert.deepEqual(still.pinned.map((part) => part.key), ["volume", "holders", "liq"]);
  assert.deepEqual(still.taking, []);
  assert.equal(still.active, null);
});

test("the trade count ranks where the pair it stands in for ranked", () => {
  // The narrow line cannot take `19 buys · 8 sells`, so it takes the same fact as one count. It is
  // the same fact, so it is worth the same: behind volume and holders, ahead of liquidity.
  assert.equal(figureWeight("trades", {}, false), figureWeight("sides", {}, false));
  assert.ok(figureWeight("trades", {}, false) > figureWeight("liq", {}, false));
  assert.ok(figureWeight("volume", {}, false) > figureWeight("trades", {}, false));
  assert.ok(figureWeight("holders", {}, false) > figureWeight("trades", {}, false));
  // Top of lane lifts it over a fast-filling holder count, exactly as the pair was lifted.
  assert.equal(figureWeight("trades", { buys: true }, false), figureWeight("sides", { buys: true }, false));
  assert.ok(figureWeight("trades", { buys: true }, false) > figureWeight("holders", {}, true));
  assert.ok(figureWeight("volume", { volume: true }, false) > figureWeight("trades", { buys: true }, false));
});
