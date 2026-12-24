import assert from "node:assert/strict";
import test from "node:test";

import { rankBoard, type BoardFilter, type BoardRankCoin } from "./board-seats.ts";

const NOW = 1_800_000_000_000;
const MINUTE = 60_000;
const QUIET = { usd: 0, buyers: 0 };

const coin = (key: string, over: Partial<BoardRankCoin> = {}): BoardRankCoin => ({
  key, stage: "new", cap: 500, full: .1, launchedMs: NOW - 5 * 24 * 60 * MINUTE, mine: null, hour: QUIET, minutes: QUIET, ...over,
});
const keys = (coins: readonly BoardRankCoin[], filter: BoardFilter, over: Partial<Parameters<typeof rankBoard>[1]> = {}) =>
  rankBoard(coins, { filter, seats: 8, nowMs: NOW, before: [], ...over }).map(({ key }) => key);

test("a coin that is worth nothing waits outside, a launch gets time to be bought, a coin you hold gets in", () => {
  const coins = [
    coin("dust", { cap: 3 }), coin("launch", { cap: 0, launchedMs: NOW - 9 * MINUTE }), coin("late", { cap: 0, launchedMs: NOW - 40 * MINUTE }),
    coin("held", { cap: 3, mine: 2 }), coin("crumb", { cap: 3, mine: .02 }), coin("unknown", { cap: null }),
  ];
  assert.deepEqual(keys(coins, "all"), ["held", "launch", "unknown"]);
  assert.deepEqual(keys(coins, "new"), ["launch", "late", "unknown"], "New gives a launch an hour");
});

test("All starts with your own coins, on at most half of the squares, then what people buy", () => {
  const own = Array.from({ length: 6 }, (_, at) => coin(`own${at}`, { mine: 60 - at }));
  const busy = coin("busy", { hour: { usd: 900, buyers: 12 } });
  const order = keys([coin("quiet"), ...own, busy], "all", { seats: 8 });
  assert.deepEqual(order.slice(0, 5), ["own0", "own1", "own2", "own3", "busy"]);
  assert.equal(order.length, 8, "the others are still there");
});

test("New puts the newest coin first and lets it sink fast; buyers bring an older one back", () => {
  const coins = [
    coin("hourOld", { launchedMs: NOW - 60 * MINUTE }), coin("fresh", { launchedMs: NOW - MINUTE }),
    coin("bought", { launchedMs: NOW - 60 * MINUTE, minutes: { usd: 800, buyers: 25 } }), coin("full", { stage: "graduating" }),
  ];
  assert.deepEqual(keys(coins, "new"), ["fresh", "bought", "hourOld"]);
});

test("Bonding and Graduated follow Home's own lists; Positions shows the biggest holding first, priced or not", () => {
  const coins = [
    coin("half", { stage: "graduating", full: .55, mine: 4 }), coin("nearly", { stage: "graduating", full: .93 }),
    coin("small", { stage: "graduated", cap: 4_000, mine: 90 }), coin("big", { stage: "graduated", cap: 4_000_000 }),
    coin("unpriced", { cap: null, mine: 0 }),
  ];
  assert.deepEqual(keys(coins, "graduating"), ["nearly", "half"]);
  assert.deepEqual(keys(coins, "graduated"), ["big", "small"]);
  assert.deepEqual(keys(coins, "mine"), ["small", "half", "unpriced"]);
});

test("squares do not flicker: a coin passes another one only when it is clearly better", () => {
  const coins = (second: number) => [coin("a", { stage: "graduating", full: .7 }), coin("b", { stage: "graduating", full: second })];
  assert.deepEqual(keys(coins(.72), "graduating", { before: ["a", "b"] }), ["a", "b"]);
  assert.deepEqual(keys(coins(.85), "graduating", { before: ["a", "b"] }), ["b", "a"]);
});

test("a coin with a trade on its way keeps its turn, also when the last of it is sold", () => {
  const keep = new Set(["traded"]);
  const rest = Array.from({ length: 9 }, (_, at) => coin(`c${at}`, { hour: { usd: 400 + 900 * at, buyers: 9 * at } }));
  const before = ["c0", "c1", "c2", "traded", "c3"];
  const order = keys([...rest, coin("traded")], "all", { before, keep });
  assert.deepEqual([order[0], order.indexOf("traded")], ["c8", 3], "the others move around it");
  const mine = [coin("most", { mine: 90 }), coin("traded"), coin("less", { mine: 4 })];
  assert.deepEqual(keys(mine, "mine", { before: ["most", "traded", "less"], keep }), ["most", "traded", "less"]);
  assert.deepEqual(keys(mine, "mine", { before: ["most", "traded", "less"] }), ["most", "less"]);
  assert.deepEqual(keys(mine, "mine", { keep }), ["most", "less"], "it had no square to keep");
});
