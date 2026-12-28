import assert from "node:assert/strict";
import { test } from "node:test";

import { stopView } from "./holdings.ts";

const NOW = 1_798_420_000_000;
const own = { ticket: { id: "0x1", executors: [], hash: "aa" }, stop: { executor: "0x2", market: "0x3", direction: "long", stopLoss: 1n, takeProfit: null, expiresAtMs: BigInt(NOW + 1_000), salt: new Uint8Array(16), fee: null }, feeRefused: false } as const;
const seen = { madeIn: "tx", watchedAtMs: NOW - 2_000, reachedAtMs: null, problem: null } as const;

test("a stop says what would happen if its price came now", () => {
  const status = (record: Parameters<typeof stopView>[1], priced = true, nowMs = NOW) => stopView(own, record, priced, nowMs).status;
  assert.equal(status(seen), "watching");
  assert.equal(status(undefined), "not_watching");
  assert.equal(status({ ...seen, watchedAtMs: null }), "not_watching");
  assert.equal(status({ ...seen, watchedAtMs: NOW - 10_001, reachedAtMs: NOW - 20_000 }), "not_watching");
  assert.equal(status(seen, false), "not_watching");
  assert.equal(status({ ...seen, reachedAtMs: NOW - 10_000 }), "running");
  assert.equal(status({ ...seen, reachedAtMs: NOW - 10_001 }), "late");
  assert.equal(status({ ...seen, reachedAtMs: NOW, problem: "no_liquidity" }), "failed");
  assert.equal(status(seen, true, NOW + 1_000), "ended");
  const { status: now, problem } = stopView({ ...own, feeRefused: true }, seen, true, NOW);
  assert.deepEqual([now, problem], ["failed", "refused"], "the account no longer allows its fee");
});
