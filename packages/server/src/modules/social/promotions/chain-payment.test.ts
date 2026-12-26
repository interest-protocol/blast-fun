import assert from "node:assert/strict";
import test from "node:test";

import { PAYMENT_SETTLES_WITHIN_MS } from "@blast/server/modules/sponsor/unanswered-buys.ts";

import { chainPayment } from "./chain-payment.ts";

const expiresAt = new Date("2026-12-23T10:00:00Z");
const reservation = { id: "00000000-0000-4000-8000-000000000001", digest: "9".repeat(44), expiresAt };
const over = expiresAt.getTime() + PAYMENT_SETTLES_WITHIN_MS;

/** What a buyer is told, and what is written on the reservation, for one node's answer. */
async function ask(answer: "success" | "failure" | { missingAtMs: number | null } | Error) {
  const settled: string[] = [];
  const payment = await chainPayment({
    signal: AbortSignal.timeout(1_000), reservation,
    store: {
      settle: async (_id, outcome) => { settled.push(outcome.status); return true; },
      abandon: async () => { settled.push("abandoned"); return true; },
    },
  }, async (digest) => {
    if (answer instanceof Error) throw answer;
    return typeof answer === "string" ? { digest, status: answer, gasUsed: 1n } : answer;
  });
  return [payment, ...settled];
}

test("a payment is only called unpaid when it failed on Sui, or when a node past its time does not have it", async () => {
  assert.deepEqual(await ask("success"), ["paid", "success"]);
  assert.deepEqual(await ask("failure"), ["unpaid", "failure"]);
  assert.deepEqual(await ask({ missingAtMs: over + 1 }), ["unpaid", "abandoned"], "it was never sent, so the coin can be bought again");
  assert.deepEqual(await ask({ missingAtMs: over }), ["unknown"], "it may still land, or this node is behind");
  const week = expiresAt.getTime() + 7 * 86_400_000;
  assert.deepEqual(await ask({ missingAtMs: week }), ["unpaid", "abandoned"]);
  assert.deepEqual(await ask({ missingAtMs: week + 1 }), ["unknown"], "the node may have dropped a payment that did land");
  assert.deepEqual(await ask({ missingAtMs: null }), ["unknown"]);
  assert.deepEqual(await ask(new Error("no effects")), ["unknown"], "a node that cannot say never sells a second time");
});
