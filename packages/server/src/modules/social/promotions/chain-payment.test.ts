import assert from "node:assert/strict";
import test from "node:test";

import { chainPayment } from "./chain-payment.ts";
import { PAYMENT_SETTLES_WITHIN_MS } from "./orders.ts";

const expiresAt = new Date("2026-12-23T10:00:00Z");
const reservation = { id: "00000000-0000-4000-8000-000000000001", digest: "9".repeat(44), expiresAt };
const over = expiresAt.getTime() + PAYMENT_SETTLES_WITHIN_MS;

/** What a buyer is told, and what is written on the reservation, for one node's answers. */
async function ask(effects: "success" | "failure" | null | Error, nodeMs: number | Error) {
  const settled: string[] = [];
  const payment = await chainPayment({
    signal: AbortSignal.timeout(1_000), reservation,
    store: { settle: async (_id, outcome) => { settled.push(outcome.status); return true; } },
  }, {
    effects: async (digest) => {
      if (effects instanceof Error) throw effects;
      return effects && { digest, status: effects, gasUsed: 1n };
    },
    timeMs: async () => { if (nodeMs instanceof Error) throw nodeMs; return nodeMs; },
  });
  return [payment, ...settled];
}

test("a payment is only called unpaid when it failed on Sui, or when a node past its time does not have it", async () => {
  assert.deepEqual(await ask("success", over), ["paid", "success"]);
  assert.deepEqual(await ask("failure", 0), ["unpaid", "failure"]);
  assert.deepEqual(await ask(null, over + 1), ["unpaid"], "it was never sent, so the coin can be bought again");
  assert.deepEqual(await ask(null, over), ["unknown"], "it may still land, or this node is behind");
  assert.deepEqual(await ask(null, new Error("no time")), ["unknown"]);
  assert.deepEqual(await ask(new Error("no effects"), over + 1), ["unknown"], "a node that cannot say never sells a second time");
});
