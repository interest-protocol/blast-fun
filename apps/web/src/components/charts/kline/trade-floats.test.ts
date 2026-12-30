import assert from "node:assert/strict";
import test from "node:test";
import { addTrade, drawPools, landTrade, type HeldFloatState, FLOATS, floatRoom, floatSlots, liveFloats, NO_FLOATS, type FloatState } from "./trade-floats.ts";

const T = 1_800_000_000_000;
const feed = (trades: ReadonlyArray<[number, "buy" | "sell", number]>, start: FloatState = NO_FLOATS) =>
  trades.reduce((state, [at, side, usd], index) => addTrade(state, { id: `t${index}`, side, usd, at: T + at }, T + at), start);
const rows = (state: FloatState) => state.floats.map(({ side, usd, count, tier }) => `${side} ${usd} x${count} ${tier}`);

test("a trade below the default $100 marker filter still appears beside the live candle", () => {
  const { floats } = feed([[0, "sell", 82]]);
  assert.deepEqual(floats.map(({ side, usd }) => [side, usd]), [["sell", 82]]);
});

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
  const run = feed([[0, "buy", 10], [410, "buy", 10], [820, "buy", 10], [900, "sell", 7], [950, "sell", 3]]);
  assert.deepEqual(rows(run).at(-1), "sell 10 x2 small", "a run of buys never hides the first sell");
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

test("beside Live's candle, buys and sells each stack from their own newest one", () => {
  const T = 1_800_000_000_000;
  const trades = [["a", "buy"], ["b", "sell"], ["c", "buy"], ["d", "sell"], ["e", "sell"]] as const;
  const { floats } = trades.reduce<FloatState>((state, [id, side], index) => {
    const now = T + index * 1_100;
    return addTrade(state, { id, side, usd: 50, at: now }, now);
  }, NO_FLOATS);
  assert.deepEqual(floats.map(({ side }) => side), ["buy", "sell", "buy", "sell", "sell"]);
  assert.deepEqual(floatSlots(floats, true), [1, 2, 0, 1, 0]);
  assert.deepEqual(floatSlots(floats, false), [4, 3, 2, 1, 0], "the plain column has one stack");
});

// Fails if a price near an end of the plot pushes the rows beside its candle past it.
test("the rows beside a candle stay inside the plot, and only those with room show", () => {
  assert.deepEqual(floatRoom(150, 300, 16), { y: 150, above: 6, below: 6 });
  assert.deepEqual(floatRoom(56, 300, 16), { y: 56, above: 2, below: 9 });
  assert.deepEqual(floatRoom(40, 300, 16), { y: 40, above: 1, below: 10 }, "no room for a second buy");
  assert.deepEqual(floatRoom(4, 300, 16), { y: 30, above: 1, below: 11 }, "one always has room");
  assert.deepEqual(floatRoom(298, 300, 16), { y: 270, above: 11, below: 1 });
  assert.deepEqual(floatRoom(56, 300, 20), { y: 56, above: 1, below: 7 }, "larger text takes more");
});

test("trades in a pool the chart does not draw yet start their time when it does, while they are news", () => {
  const empty: HeldFloatState = { state: NO_FLOATS, waiting: [], drawn: ["curve"] };
  const buy = { id: "1", side: "buy", usd: 1_000, at: T, pool: "venue", trader: "0x1" } as const;
  let waiting = landTrade(landTrade(empty, buy, T), buy, T);
  for (let index = 0; index < 6; index++) waiting = landTrade(waiting, { ...buy, id: `dust${index}`, usd: 0.2 }, T);
  for (let index = 0; index < 6; index++) waiting = landTrade(waiting, { ...buy, id: `more${index}`, usd: 10 }, T);
  assert.equal(waiting.state.floats.length, 0);
  const show = (now: number, hides: (trader: string | null) => boolean = () => false) => rows(drawPools(waiting, ["curve", "venue"], now, hides).state);
  assert.deepEqual(show(T + 6_100), ["buy 1060 x7 huge"]);
  assert.equal(drawPools(waiting, ["venue"], T + 6_100, () => false).state.floats[0]?.bornAt, T + 6_100);
  assert.deepEqual(show(T + FLOATS.staleMs + 1), []);
  assert.deepEqual(show(T + 1, (trader) => trader === "0x1"), [], "the viewer hides their own by now");
  const left = drawPools(drawPools(waiting, ["venue"], T, () => false), ["curve"], T, () => false);
  assert.deepEqual(rows(drawPools(left, ["curve", "venue"], T, () => false).state), [], "a pool put back does not tell its trades again");
  const curve = addTrade(addTrade(NO_FLOATS, { ...buy, pool: "curve" }, T), { ...buy, id: "2" }, T);
  assert.equal(curve.floats.length, 2, "two pools are two rows: one can leave the chart");
});
