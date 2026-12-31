import assert from "node:assert/strict";
import test from "node:test";

import { Transaction } from "@mysten/sui/transactions";
import { getBlastDeployment } from "@interest-protocol/blast-sdk/deployments";

import { processSingleton, takeProcessSingleton } from "@blast/core/lib/process-singleton.ts";
import { PAYMENT_SETTLES_WITHIN_MS } from "@blast/server/modules/sponsor/unanswered-buys.ts";

import { chainPayment } from "./chain-payment.ts";

const expiresAt = new Date("2026-12-23T10:00:00Z");
const reservation = { id: "00000000-0000-4000-8000-000000000001", digest: "9".repeat(44), txBytes: new Uint8Array(), expiresAt };
const CHAIN = getBlastDeployment("mainnet").chainIdentifier;
const over = expiresAt.getTime() + PAYMENT_SETTLES_WITHIN_MS;

/** A payment as Blast's gas pool signs it: good in two epochs. */
function sponsoredBytes(): Promise<Uint8Array> {
  const transaction = new Transaction();
  const wallet = `0x${"a1".repeat(32)}`;
  transaction.setSender(wallet);
  transaction.setGasOwner(wallet);
  transaction.setGasPayment([]);
  transaction.setGasPrice(1_000);
  transaction.setGasBudget(1_000_000);
  transaction.setExpiration({ ValidDuring: { minEpoch: "1332", maxEpoch: "1333", minTimestamp: null, maxTimestamp: null, chain: CHAIN, nonce: 1 } });
  return transaction.build();
}

/** What a buyer is told, and what is written on the reservation, for one node's answer. */
async function ask(answer: "success" | "failure" | { missingAtMs: number | null } | Error, dead: "by its epochs" | (() => Promise<boolean>) = async () => true) {
  const settled: string[] = [];
  const payment = await chainPayment({
    signal: AbortSignal.timeout(1_000), reservation: { ...reservation, txBytes: await sponsoredBytes() },
    store: {
      settle: async (_id, outcome) => { settled.push(outcome.status); return true; },
      abandon: async () => { settled.push("abandoned"); return true; },
    },
  }, async (digest) => {
    if (answer instanceof Error) throw answer;
    return typeof answer === "string" ? { digest, status: answer, gasUsed: 1n } : answer;
  }, dead === "by its epochs" ? undefined : dead);
  return [payment, ...settled];
}

test("a payment is only called unpaid when it failed on Sui, or when a node past its time does not have it", async () => {
  assert.deepEqual(await ask("success"), ["paid", "success"]);
  assert.deepEqual(await ask("failure"), ["unpaid", "failure"]);
  assert.deepEqual(await ask({ missingAtMs: over + 1 }), ["unpaid", "abandoned"], "it was never sent, so the coin can be bought again");
  assert.deepEqual(await ask({ missingAtMs: over }), ["unknown"], "it may still land, or this node is behind");
  assert.deepEqual(await ask({ missingAtMs: null }), ["unknown"]);
  assert.deepEqual(await ask(new Error("no effects")), ["unknown"], "a node that cannot say never sells a second time");
});

test("regression: a missing payment is unpaid only once Sui can no longer run it", async (t) => {
  assert.deepEqual(await ask({ missingAtMs: over + 1 }, async () => false), ["missing"], "the buyer may pay again, and it stays open");
  assert.deepEqual(await ask({ missingAtMs: over + 1 }, async () => { throw new Error("no answer"); }), ["missing"]);
  const days = (count: number) => ({ missingAtMs: expiresAt.getTime() + count * 86_400_000 });
  assert.deepEqual(await ask(days(4), async () => false), ["missing"]);
  assert.deepEqual(await ask(days(4.1), async () => false), ["unpaid", "abandoned"], "a node that never says which epochs it holds");
  assert.deepEqual(await ask(days(7), async () => false), ["unpaid", "abandoned"]);
  assert.deepEqual(await ask(days(8), async () => false), ["missing"], "it may have dropped a payment that did land, which stays open and blocks nobody");
  assert.deepEqual(await ask(days(8), async () => true), ["unpaid", "abandoned"], "one that still holds those epochs proves it at any age");

  // Without a stand-in it is the payment's own epochs that say so, on the node the server reads.
  let epoch = "1333";
  // Bun runs every file in one process.
  const others = takeProcessSingleton("presale.sponsor-node");
  t.after(() => {
    takeProcessSingleton("presale.sponsor-node");
    if (others !== undefined) processSingleton("presale.sponsor-node", () => others);
  });
  processSingleton("presale.sponsor-node", () => ({
    ledgerService: {
      batchGetTransactions: () => ({
        headers: Promise.resolve({ "x-sui-chain-id": CHAIN, "x-sui-epoch": epoch, "x-sui-lowest-available-checkpoint": "100" }),
        response: Promise.resolve({ transactions: [{ result: { oneofKind: "error", error: { code: 5 } } }] }),
      }),
      getEpoch: async () => ({ headers: { "x-sui-chain-id": CHAIN }, response: { epoch: { epoch: 1332n, firstCheckpoint: 200n } } }),
    },
  }));
  assert.deepEqual(await ask({ missingAtMs: over + 1 }, "by its epochs"), ["missing"], "ten minutes on, it can still land");
  epoch = "1335";
  assert.deepEqual(await ask({ missingAtMs: over + 1 }, "by its epochs"), ["unpaid", "abandoned"]);
});
