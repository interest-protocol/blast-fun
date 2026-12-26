import assert from "node:assert/strict";
import test from "node:test";
import { pullBubbles } from "./use-bubble-drag.ts";

const wallets = [
  { x: 20, y: 30, r: 10, address: "sender" },
  { x: 45, y: 30, r: 10, address: "recipient" },
  { x: 90, y: 90, r: 5, address: "distant" },
];

test("pulls displace neighbours without changing the saved positions or wallet identity", () => {
  const before = structuredClone(wallets);
  const moved = pullBubbles(wallets, 100, { index: 0, dx: 12, dy: 0 });
  assert.equal(moved[0]!.x, 32);
  assert.ok(moved[1]!.x > 45);
  assert.equal(moved[1]!.address, "recipient");
  assert.deepEqual(moved[2], wallets[2]);
  assert.deepEqual(wallets, before);
  assert.equal(pullBubbles(wallets, 100, null), wallets);
});

test("pulling past an edge keeps the entire bubble in bounds", () => {
  const [held] = pullBubbles(wallets, 100, { index: 0, dx: 150, dy: -75 });
  assert.equal(held!.x, 90);
  assert.equal(held!.y, 10);
});

test("a map taller than it is wide lets a wallet reach its own bottom edge", () => {
  const [held] = pullBubbles(wallets, 100, { index: 0, dx: 150, dy: 400 }, 300);
  assert.equal(held!.x, 90);
  assert.equal(held!.y, 290);
});

test("a wallet pulled exactly onto another pushes it away", () => {
  const [held, pushed] = pullBubbles(wallets, 100, { index: 0, dx: 25, dy: 0 });
  assert.ok(Math.hypot(pushed!.x - held!.x, pushed!.y - held!.y) > 5);
});
