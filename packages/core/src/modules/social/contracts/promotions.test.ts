import assert from "node:assert/strict";
import test from "node:test";

import { promotedOrder, PROMOTION_SPOTS } from "./promotions.ts";

const keyOf = (row: string) => row;
const list = (count: number) => Array.from({ length: count }, (_, index) => `coin-${index + 1}`);

test("paid spots start at two, so the best coin keeps the top", () => {
  assert.deepEqual([...PROMOTION_SPOTS], [2, 3, 4, 5]);
  const rows = list(10);
  const order = promotedOrder(rows, ["coin-9"], keyOf);
  assert.equal(order[0], "coin-1");
  assert.equal(order[1], "coin-9");
});

test("four promoted coins fill spots two to five in the order they paid", () => {
  const rows = list(12);
  const order = promotedOrder(rows, ["coin-12", "coin-11", "coin-10", "coin-9"], keyOf);
  assert.deepEqual(order.slice(0, 5), ["coin-1", "coin-12", "coin-11", "coin-10", "coin-9"]);
  assert.deepEqual(order.slice(5), ["coin-2", "coin-3", "coin-4", "coin-5", "coin-6", "coin-7", "coin-8"]);
});

test("a coin inside the spots goes up when it pays, and never down", () => {
  const rows = list(10);
  assert.deepEqual(promotedOrder(rows, ["coin-5"], keyOf).slice(0, 5), ["coin-1", "coin-5", "coin-2", "coin-3", "coin-4"]);
  // Two paid before coin-3, which earned third: it keeps third.
  assert.deepEqual(promotedOrder(rows, ["coin-10", "coin-9", "coin-3"], keyOf).slice(0, 5), ["coin-1", "coin-10", "coin-3", "coin-9", "coin-2"]);
  assert.deepEqual(promotedOrder(rows, ["coin-10", "coin-2"], keyOf).slice(0, 4), ["coin-1", "coin-2", "coin-10", "coin-3"]);
});

test("a promoted coin already at the top is never moved down", () => {
  const rows = list(10);
  const order = promotedOrder(rows, ["coin-1", "coin-8"], keyOf);
  assert.equal(order[0], "coin-1");
  assert.equal(order[1], "coin-8");
});

test("the list keeps every row exactly once", () => {
  const rows = list(30);
  const order = promotedOrder(rows, ["coin-30", "coin-20", "coin-4"], keyOf);
  assert.equal(order.length, rows.length);
  assert.deepEqual([...order].sort(), [...rows].sort());
});

test("nothing moves without a paid spot to move into", () => {
  const rows = list(10);
  assert.equal(promotedOrder(rows, [], keyOf), rows);
  // Four paid coins hold every spot: a fifth payer waits.
  assert.deepEqual(promotedOrder(rows, ["coin-2", "coin-3", "coin-4", "coin-5", "coin-10"], keyOf), rows);
});

test("a promoted coin the list does not hold changes nothing", () => {
  const rows = list(6);
  assert.equal(promotedOrder(rows, ["coin-99"], keyOf), rows);
});

test("a list shorter than the paid spots keeps its order and its rows", () => {
  assert.deepEqual(promotedOrder(["a", "b"], ["b"], keyOf), ["a", "b"]);
  assert.deepEqual(promotedOrder(["a"], ["a"], keyOf), ["a"]);
  assert.deepEqual(promotedOrder([], ["a"], keyOf), []);
});
