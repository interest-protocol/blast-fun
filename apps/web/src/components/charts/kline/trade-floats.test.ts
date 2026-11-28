import assert from "node:assert/strict";
import test from "node:test";
import { addTrade, FLOATS, liveFloats, NO_FLOATS, type FloatState } from "./trade-floats.ts";

const T = 1_800_000_000_000;
const feed = (trades: ReadonlyArray<[number, "buy" | "sell", number]>, start: FloatState = NO_FLOATS) =>
  trades.reduce((state, [at, side, usd], index) => addTrade(state, { id: `t${index}`, side, usd, at: T + at }, T + at), start);
const rows = (state: FloatState) => state.floats.map(({ side, usd, count, tier }) => `${side} ${usd} x${count} ${tier}`);

test("each real trade floats once, sized on the heat ladder; dust and replays never float", () => {
  assert.deepEqual(rows(feed([[0, "buy", 50], [1_000, "buy", 139], [2_000, "sell", 749], [3_000, "buy", 0.5]])),
    ["buy 50 x1 small", "buy 139 x1 big", "sell 749 x1 small"]);
  assert.deepEqual(addTrade(NO_FLOATS, { id: "old", side: "buy", usd: 500, at: T }, T + FLOATS.staleMs + 1), NO_FLOATS, "a reconnect's old trade");
});

test("a same-side burst merges into one row, a different side starts its own", () => {
  assert.deepEqual(rows(feed([[0, "buy", 400], [200, "buy", 400], [500, "buy", 400], [600, "sell", 10]])), ["buy 1200 x3 huge", "sell 10 x1 small"]);
});

test("a long same-side run keeps starting fresh rows, never feeding one that is fading", () => {
  const run = feed(Array.from({ length: 20 }, (_, index) => [index * 300, "buy", 5] as [number, "buy", number]));
  assert.ok(run.floats.length > 1);
  assert.ok(run.floats.every((row) => T + 19 * 300 - row.bornAt < FLOATS.lifeMs));
  assert.equal(run.floats.reduce((sum, row) => sum + row.count, 0) <= 20, true);
});

test("at most three new rows a second and five showing; one $1,000+ celebration per ten seconds", () => {
  const burst = feed([[0, "buy", 10], [450, "sell", 10], [900, "buy", 10], [950, "sell", 5]]);
  assert.deepEqual(rows(burst), ["buy 10 x1 small", "sell 15 x2 small", "buy 10 x1 small"], "the fourth joins its side's newest row");
  const many = feed([[0, "buy", 2], [1_000, "sell", 2], [2_000, "buy", 2], [3_000, "sell", 2], [4_000, "buy", 2], [5_000, "sell", 2]]);
  assert.deepEqual(many.floats.map((row) => row.key), ["t1", "t2", "t3", "t4", "t5"]);
  assert.deepEqual(rows(feed([[0, "buy", 2_000], [1_000, "buy", 3_000]])), ["buy 2000 x1 huge", "buy 3000 x1 big"]);
  assert.deepEqual(rows(feed([[0, "buy", 2_000], [10_000, "buy", 1_500]])), ["buy 1500 x1 huge"], "ten seconds on, the next one celebrates");
});

test("a row leaves after its six seconds", () => {
  const state = feed([[0, "buy", 5]]);
  assert.equal(liveFloats(state, T + FLOATS.lifeMs - 1), state);
  assert.deepEqual(liveFloats(state, T + FLOATS.lifeMs).floats, []);
});
