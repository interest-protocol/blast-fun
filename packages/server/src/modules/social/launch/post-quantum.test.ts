import assert from "node:assert/strict";
import test from "node:test";

import { bcs } from "@mysten/sui/bcs";
import { SimulationError } from "@mysten/sui/client";
import type { SuiGrpcClient } from "@mysten/sui/grpc";
import { MLDSA65Keypair } from "@mysten/sui/keypairs/mldsa65";
import type { Transaction } from "@mysten/sui/transactions";

import { createPostQuantumPublisher, type EffectsTransaction, type PostQuantumPublisher, type WorkerHandoff } from "./post-quantum.ts";
import { deliverPostQuantum, type PrepaidDraft } from "./prepayment.ts";

const id = (tag: string) => `0x${tag.padStart(64, "0")}`;
const DIGEST = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
const [WORKER, CREATOR, TREASURY] = [id("e1"), id("c1"), id("7a")];
const TICKET = { object_id: id("7c"), version: "12", digest: DIGEST };
const CAP = { object_id: id("7b"), version: "12", digest: DIGEST };
/** Publishing took 1.1 SUI: 0.3 computation and 1 storage, less a 0.2 rebate. */
const PUBLISHED = { effects: { gasUsed: { computationCost: "300000000", storageCost: "1000000000", storageRebate: "200000000", nonRefundableStorageFee: "0" } } } as EffectsTransaction;

type Delivery = Readonly<{ feeMist: string; treasury: string | null; prepaid: boolean; failedOnce?: boolean; nodeBehind?: boolean }>;

/** A delivery whose first handoff may have failed on chain, with what the worker then built, stored and handed over. */
async function delivered({ feeMist, treasury, prepaid, failedOnce = false, nodeBehind = false }: Delivery) {
  let built: Transaction | undefined;
  /** What the worker asked of the node, in order. */
  const asked: string[] = [];
  let stored: unknown;
  const change = (from: string, to: string, owner: string) => ({ effects: { changedObjects: [TICKET, CAP].map(({ object_id, digest }) => ({
    objectId: object_id, inputVersion: from, inputDigest: digest, outputState: "ObjectWrite", outputVersion: to, outputDigest: DIGEST,
    outputOwner: { $kind: "AddressOwner", AddressOwner: owner },
  })) } });
  const publisher = {
    terms: { worker: WORKER, fee_mist: "9000000000" }, treasury,
    read: async () => ({ $kind: "FailedTransaction", FailedTransaction: change("12", "13", WORKER) }),
    shown: async (digest: string) => { asked.push(`shown ${digest}`); },
    prepare: async (transaction: Transaction) => {
      asked.push(transaction === built ? "build the same" : "build");
      built = transaction;
      if (nodeBehind && asked.filter((step) => step.startsWith("build")).length === 1) throw new SimulationError(`Object ${TICKET.object_id} not found`);
      return { digest: "handoff", transaction: "{}" };
    },
    execute: async () => {
      asked.push("send");
      return failedOnce ? change("13", "14", CREATOR) : change("12", "13", CREATOR);
    },
  } as unknown as PostQuantumPublisher;
  const publication = { launchpad_original_package_id: id("1a"), coin: { coin_type: `${id("abc")}::pip::PIP`, ticket: TICKET, sealed_treasury_cap: CAP, currency: TICKET } };
  const draft = { accountId: "account", draftId: "draft", publication: { creator: CREATOR, fee: "wallet", steps: {}, postQuantum: {
    worker: WORKER, fee_mist: feeMist,
    ...(prepaid ? { prepayment: { state: "paid", payment: { digest: "payment", transaction: "{}" } } } : {}),
    ...(failedOnce ? { handoff: { digest: "failed", transaction: "{}" } } : {}),
  } } } as PrepaidDraft;
  // The two writes, each against a draft row that answers as the store's own SQL would read it.
  const write = async (operation: (social: never) => Promise<unknown>) => operation({
    read: async () => ({ rows: [{ publication: { ...draft.publication, steps: { publish_coin: { digest: DIGEST } }, postQuantum: { ...draft.publication.postQuantum, ...(stored ? { handoff: stored } : {}) } } }] }),
    write: async (_table: string, _sql: string, [, , value]: string[]) => { stored ??= JSON.parse(value!); },
  } as never);
  const delivery = await deliverPostQuantum({ transaction: write as never }, AbortSignal.timeout(5_000), draft,
    { publisher, publication, published: PUBLISHED, creator: CREATOR, digest: DIGEST });
  return { transaction: built!.getData(), handoff: stored as WorkerHandoff, delivery, asked };
}

/** Everything the worker's handoff sends, as `[recipient, SUI]`; the coin's two objects carry no SUI. */
async function handedOver(input: Delivery) {
  const { transaction: data } = await delivered(input);
  return data.commands.flatMap(({ TransferObjects: transfer }) => {
    if (!transfer) return [];
    assert.equal(transfer.address.$kind, "Input");
    const to = bcs.Address.parse(Buffer.from(data.inputs[(transfer.address as { Input: number }).Input]!.Pure!.bytes, "base64"));
    const coin = transfer.objects[0]!;
    const intent = coin.$kind === "NestedResult" ? data.commands[coin.NestedResult[0]]!.$Intent : coin.$kind === "Result" ? data.commands[coin.Result]!.$Intent : undefined;
    return [[to, intent ? BigInt(intent.data.balance as bigint) : null]];
  });
}

test("a delivered post-quantum coin sends the treasury its fee less the network costs", async () => {
  // 3 SUI, less 1.1 to publish and up to 0.1 to hand over.
  assert.deepEqual(await handedOver({ feeMist: "3000000000", treasury: TREASURY, prepaid: true }), [[CREATOR, null], [TREASURY, 1_800_000_000n]]);
  // A price below the network costs leaves nothing to send, and the coin is still delivered.
  assert.deepEqual(await handedOver({ feeMist: "1000000000", treasury: TREASURY, prepaid: true }), [[CREATOR, null]]);
});

test("the handoff is built once the node shows the coin's publication, and again if the building node is behind", async () => {
  const input = { feeMist: "3000000000", treasury: TREASURY, prepaid: true };
  assert.deepEqual((await delivered(input)).asked, [`shown ${DIGEST}`, "build", "send"]);
  const { asked, delivery } = await delivered({ ...input, nodeBehind: true });
  assert.deepEqual(asked, [`shown ${DIGEST}`, "build", "build", "send"]);
  assert.equal(delivery.coin.ticket.version, "13");
});

test("the worker keeps the fee without a treasury, and notes the treasury's part of one the creator still has to pay", async () => {
  assert.deepEqual(await handedOver({ feeMist: "3000000000", treasury: null, prepaid: true }), [[CREATOR, null]]);
  const unpaid = { feeMist: "3000000000", treasury: TREASURY, prepaid: false };
  assert.deepEqual(await handedOver(unpaid), [[CREATOR, null]]);
  assert.equal((await delivered(unpaid)).handoff.treasuryMist, "1800000000");
});

test("after a failed handoff the coin is delivered from its moved references, and nothing else is sent", async () => {
  const input = { feeMist: "3000000000", treasury: TREASURY, prepaid: true, failedOnce: true };
  assert.deepEqual(await handedOver(input), [[CREATOR, null]]);
  const { transaction, delivery } = await delivered(input);
  assert.deepEqual(transaction.inputs.flatMap(({ Object: object }) => object?.ImmOrOwnedObject?.version ?? []), ["13", "13"]);
  assert.deepEqual([delivery.coin.ticket.version, delivery.coin.sealed_treasury_cap.version], ["14", "14"]);
  // Nor is the treasury due anything of a fee the creator still has to pay.
  assert.equal((await delivered({ ...input, prepaid: false })).handoff.treasuryMist, "0");
});

test("regression: an answer about another transaction never says how a payment or a refund ended", async () => {
  const signer = new MLDSA65Keypair();
  const OTHER = "8vkZ1qPSCGPbTHwYXyZkEgNRsDQ1kwQFDXUoxsBbULb3";
  const read = (kind: "Transaction" | "FailedTransaction", digest: string, ofEffects: string) =>
    createPostQuantumPublisher({
      core: { getTransaction: async () => ({ $kind: kind, [kind]: { digest, effects: { transactionDigest: ofEffects } } }) },
    } as unknown as SuiGrpcClient, signer, { worker: signer.toSuiAddress(), fee_mist: "1" }).read(DIGEST, AbortSignal.timeout(1_000));
  for (const kind of ["Transaction", "FailedTransaction"] as const) {
    assert.equal((await read(kind, DIGEST, DIGEST))?.$kind, kind);
    await assert.rejects(read(kind, OTHER, OTHER), { code: "publish_unavailable" });
    await assert.rejects(read(kind, DIGEST, OTHER), { code: "publish_unavailable" });
    await assert.rejects(read(kind, OTHER, DIGEST), { code: "publish_unavailable" });
  }
});
