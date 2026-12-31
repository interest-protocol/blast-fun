import assert from "node:assert/strict";
import test from "node:test";

import { Transaction } from "@mysten/sui/transactions";
import { getBlastDeployment } from "@interest-protocol/blast-sdk/deployments";

import { processSingleton, takeProcessSingleton } from "@blast/core/lib/process-singleton.ts";
import type { PostgresSponsorExecutions } from "@blast/server/modules/sponsor/executions.ts";
import { PAYMENT_SETTLES_WITHIN_MS } from "@blast/server/modules/sponsor/unanswered-buys.ts";

import { chainPayment, holdsNextPayment } from "./chain-payment.ts";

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
async function ask(answer: "success" | "failure" | { missingAtMs: number | null } | Error, dead: "by its epochs" | (() => Promise<boolean>) = async () => true, written?: Awaited<ReturnType<PostgresSponsorExecutions["ending"]>>) {
  const settled: string[] = [];
  const payment = await chainPayment({
    signal: AbortSignal.timeout(1_000), reservation: { ...reservation, txBytes: await sponsoredBytes() },
    store: {
      settle: async (_id, outcome) => { settled.push(outcome.status); return written === undefined; },
      abandon: async () => { settled.push("abandoned"); return written === undefined; },
      ending: async () => written ?? null,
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
  assert.deepEqual(await ask({ missingAtMs: null }, async () => false), ["unknown"]);
  assert.deepEqual(await ask({ missingAtMs: null }), ["unpaid", "abandoned"], "a node past its epochs proves it, also when it does not say its time");
  assert.deepEqual(await ask(new Error("no effects")), ["unknown"], "a node that cannot say never sells a second time");
});

// Astra, 2026-12-31: what another request had written meanwhile was not read.
test("regression: when another request wrote the end first, that end is the answer", async () => {
  const proved = async () => true;
  assert.deepEqual(await ask({ missingAtMs: over + 1 }, proved, "success"), ["paid", "abandoned"], "it landed after all");
  assert.deepEqual(await ask({ missingAtMs: over + 1 }, proved, "never_runs"), ["unpaid", "abandoned"]);
  assert.deepEqual(await ask("success", proved, "success"), ["paid", "success"]);
  assert.deepEqual(await ask("success", proved, "failure"), ["unpaid", "success"]);
  assert.deepEqual(await ask("success", proved, null), ["unknown", "success"], "nothing is written, so nothing is known");
});

test("regression: a payment holds the next one for ten minutes by this server's clock, whatever the node answers later", async () => {
  const at = (ms: number) => new Date(over + ms);
  assert.equal(holdsNextPayment("unknown", reservation, at(-1)), true);
  // Astra, 2026-12-31: a node that could not say on day eight blocked a buyer who had been let through on day one.
  const day = 86_400_000;
  for (const [answer, now] of [[{ missingAtMs: over + 1 }, 1], [{ missingAtMs: over - day }, 1], [new Error("no answer"), 8 * day], [{ missingAtMs: null }, 8 * day], [{ missingAtMs: over - 1 }, 8 * day]] as const) {
    const [payment] = await ask(answer, async () => false);
    assert.equal(payment, "unknown", "it stays open");
    assert.equal(holdsNextPayment("unknown", reservation, at(now)), false, "and blocks nobody");
  }
  for (const known of ["paid", "unpaid"] as const) assert.equal(holdsNextPayment(known, reservation, at(-1)), false);
});

test("regression: a missing payment is unpaid only once Sui can no longer run it", async (t) => {
  assert.deepEqual(await ask({ missingAtMs: over + 1 }, async () => false), ["unknown"], "it stays open");
  assert.deepEqual(await ask({ missingAtMs: over + 1 }, async () => { throw new Error("no answer"); }), ["unknown"]);
  const days = (count: number) => ({ missingAtMs: expiresAt.getTime() + count * 86_400_000 });
  // Astra, 2026-12-31: signed for five days, a payment could still run when four had gone by.
  for (const count of [4.1, 7, 8]) assert.deepEqual(await ask(days(count), async () => false), ["unknown"], "days that went by prove nothing");
  assert.deepEqual(await ask(days(8), async () => true), ["unpaid", "abandoned"], "a node that still holds its epochs proves it at any age");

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
  assert.deepEqual(await ask({ missingAtMs: over + 1 }, "by its epochs"), ["unknown"], "ten minutes on, it can still land");
  epoch = "1335";
  assert.deepEqual(await ask({ missingAtMs: over + 1 }, "by its epochs"), ["unpaid", "abandoned"]);
});
