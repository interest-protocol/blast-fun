import assert from "node:assert/strict";
import test from "node:test";

import { bcs } from "@mysten/sui/bcs";
import type { Transaction } from "@mysten/sui/transactions";

import type { EffectsTransaction, PostQuantumPublisher } from "./post-quantum.ts";
import { deliverPostQuantum, type PrepaidDraft } from "./prepayment.ts";

const id = (tag: string) => `0x${tag.padStart(64, "0")}`;
const DIGEST = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
const [WORKER, CREATOR, TREASURY] = [id("e1"), id("c1"), id("7a")];
const TICKET = { object_id: id("7c"), version: "12", digest: DIGEST };
const CAP = { object_id: id("7b"), version: "12", digest: DIGEST };
/** Publishing took 1.1 SUI: 0.3 computation and 1 storage, less a 0.2 rebate. */
const PUBLISHED = { effects: { gasUsed: { computationCost: "300000000", storageCost: "1000000000", storageRebate: "200000000", nonRefundableStorageFee: "0" } } } as EffectsTransaction;

/** Everything the worker's handoff sends, as `[recipient, SUI]`; the coin's two objects carry no SUI. */
async function handedOver(input: Readonly<{ feeMist: string; treasury: string | null; prepaid: boolean }>) {
  let built: Transaction | undefined;
  const moved = ({ object_id, version, digest }: typeof TICKET) => ({
    objectId: object_id, inputVersion: version, inputDigest: digest, outputState: "ObjectWrite", outputVersion: "13", outputDigest: DIGEST,
    outputOwner: { $kind: "AddressOwner", AddressOwner: CREATOR },
  });
  const handoff = { digest: "handoff", transaction: "{}" };
  const publisher = {
    terms: { worker: WORKER, fee_mist: "9000000000" }, treasury: input.treasury,
    prepare: async (transaction: Transaction) => { built = transaction; return handoff; },
    execute: async () => ({ effects: { changedObjects: [moved(TICKET), moved(CAP)] } }),
  } as unknown as PostQuantumPublisher;
  const publication = { launchpad_original_package_id: id("1a"), coin: { coin_type: `${id("abc")}::pip::PIP`, ticket: TICKET, sealed_treasury_cap: CAP, currency: TICKET } };
  const draft = { accountId: "account", draftId: "draft", publication: { creator: CREATOR, fee: "wallet", steps: {}, postQuantum: {
    worker: WORKER, fee_mist: input.feeMist, ...(input.prepaid ? { prepayment: { state: "paid", payment: handoff } } : {}),
  } } } as PrepaidDraft;
  await deliverPostQuantum({ transaction: async () => handoff as never }, AbortSignal.timeout(5_000), draft,
    { publisher, publication, published: PUBLISHED, creator: CREATOR, digest: DIGEST });
  const data = built!.getData();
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

test("the worker keeps the fee without a treasury, or while the creator has not paid it yet", async () => {
  assert.deepEqual(await handedOver({ feeMist: "3000000000", treasury: null, prepaid: true }), [[CREATOR, null]]);
  assert.deepEqual(await handedOver({ feeMist: "3000000000", treasury: TREASURY, prepaid: false }), [[CREATOR, null]]);
});
