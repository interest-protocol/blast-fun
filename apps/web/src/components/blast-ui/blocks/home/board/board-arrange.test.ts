import assert from "node:assert/strict";
import test from "node:test";

import { arrangeBoard, type BoardStep } from "./board-arrange.ts";
import type { BoardRankCoin } from "./board-seats.ts";

const NOW = 1_800_000_000_000;
const PHONE = { w: 374, h: 494, phone: true };
const COMPUTER = { w: 1416, h: 588, phone: false };
const QUIET = { usd: 0, buyers: 0 };
const coins = (count: number, over: (at: number) => Partial<BoardRankCoin> = () => ({})): BoardRankCoin[] => Array.from({ length: count }, (_, at) => ({
  key: `coin${String(at).padStart(2, "0")}`, stage: "graduating" as const, cap: 9_000 / (at + 1), full: 1 - at / 100, launchedMs: null, mine: null, hour: QUIET, minutes: QUIET, ...over(at),
}));
const step = (over: Partial<BoardStep> = {}): BoardStep => ({ coins: coins(50), filter: "graduating", room: PHONE, nowMs: NOW, ...over });
const area = ({ w, h }: Readonly<{ w: number; h: number }>) => w * h;

test("a phone swipes through three whole boards, Positions through all of yours, a computer shows one", () => {
  const phone = arrangeBoard(null, step());
  assert.deepEqual(phone.groups.map(({ size }) => size), [12, 12, 12]);
  assert.equal(new Set(phone.groups.flatMap((group) => [...group.keys()])).size, 36, "no coin is there twice");
  assert.deepEqual(arrangeBoard(null, step({ coins: coins(50, (at) => ({ mine: 100 - at })), filter: "mine" })).groups.map(({ size }) => size), [12, 12, 12, 12, 2]);
  assert.deepEqual(arrangeBoard(null, step({ room: COMPUTER })).groups.map(({ size }) => size), [30]);
  assert.deepEqual(arrangeBoard(null, step({ coins: [] })).groups.map(({ size }) => size), [0], "an empty list is still one board");
});

test("a square is as big as the coin is worth; in Positions as big as what you hold", () => {
  const mixed = [
    ...coins(2, (at) => ({ key: at ? "rich" : "mostly-mine", cap: at ? 900_000 : 900, mine: at ? 5 : 400 })),
  ];
  const all = arrangeBoard(null, step({ coins: mixed, filter: "all" })).groups[0]!;
  assert.ok(area(all.get("rich")!) > area(all.get("mostly-mine")!));
  const mine = arrangeBoard(null, step({ coins: mixed, filter: "mine" })).groups[0]!;
  assert.ok(area(mine.get("mostly-mine")!) > area(mine.get("rich")!));
});

test("coins you hold without a price still get their squares", () => {
  const [unpriced] = arrangeBoard(null, step({ coins: coins(3, () => ({ mine: 0 })), filter: "mine" })).groups;
  assert.equal(unpriced!.size, 3);
  for (const place of unpriced!.values()) assert.ok(area(place) > 0);
});

test("a square keeps its turn in the page while others come, go and pass it", () => {
  const before = arrangeBoard(null, step({ coins: coins(6) }));
  const [first, second, ...others] = before.seated;
  // The first one leaves, the last one is now the biggest, and a new coin comes in on top.
  const after = arrangeBoard(before, step({ coins: [...coins(6, (at) => at === 5 ? { cap: 90_000, full: 1 } : {}).slice(1), ...coins(1, () => ({ key: "fresh", cap: 50_000, full: 1 }))] }));
  assert.equal(first, "coin00");
  assert.deepEqual(after.seated, [second, ...others, "fresh"]);
});

test("a small move leaves every square where it is, a big one does not", () => {
  const before = arrangeBoard(null, step());
  const small = arrangeBoard(before, step({ coins: coins(50, (at) => at === 3 ? { cap: 9_000 / 4 * 1.15 } : {}) }));
  assert.equal(small.groups[0], before.groups[0]);
  const big = arrangeBoard(before, step({ coins: coins(50, (at) => at === 3 ? { cap: 9_000 / 4 * 6 } : {}) }));
  assert.notEqual(big.groups[0], before.groups[0]);
  assert.equal(big.groups[1], before.groups[1], "the other boards stay as they are");
  const traded = arrangeBoard(before, step({ coins: coins(50, (at) => at === 3 ? { cap: 9_000 / 4 * 6 } : {}), keep: new Set(["coin03"]) }));
  assert.equal(traded.groups[0], before.groups[0], "the coin you are trading keeps its size");
});
