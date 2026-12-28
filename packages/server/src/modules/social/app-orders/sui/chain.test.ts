import assert from "node:assert/strict";
import test from "node:test";
import { bcs } from "@mysten/sui/bcs";
import { TransactionError } from "@mysten/sui/client";
import { RpcError } from "@mysten/sui/grpc";
import { normalizeSuiAddress, toBase64 } from "@mysten/sui/utils";

import type { SponsorExecutionState } from "@blast/server/modules/sponsor/executions.ts";

import { SUI_MAINNET_CHAIN_IDENTIFIER } from "../../../../../../core/test/fixtures/modules/presale/deployment/fixtures.ts";
import { createSuiChain, type SuiChainDependencies } from "./chain.ts";
import { createSuiGas, suiTransaction } from "./gas.ts";

const SENDER = normalizeSuiAddress("0x51");
const EPOCH_STARTED_MS = 1_000_000;
const signal = new AbortController().signal;
const during = { minEpoch: "7", maxEpoch: "8", minTimestamp: null, maxTimestamp: null, chain: SUI_MAINNET_CHAIN_IDENTIFIER, nonce: 1 };

function bytesWith(expiration: Parameters<typeof bcs.TransactionExpiration.serialize>[0]): string {
  const kind = bcs.TransactionKind.serialize({ ProgrammableTransaction: { inputs: [], commands: [] } }).toBytes();
  return toBase64(bcs.TransactionData.serialize({ V1: {
    kind: bcs.TransactionKind.parse(kind), sender: SENDER, gasData: { payment: [], owner: SENDER, price: 1, budget: 1 }, expiration,
  } }).toBytes());
}
const amounts = { pay: { assetId: "sui:a", atoms: 1n }, receive: { assetId: "sui:b", minAtoms: 1n, to: SENDER, promised: true } };
const builtFor = (reservationId: string | null, endMs: number | null = null) => suiTransaction(SENDER, bytesWith({ ValidDuring: during }), { reservationId, endMs }, 1, amounts);

test("a transaction for the phone always ends with this epoch or the next", () => {
  assert.deepEqual(builtFor(null).facts, { reservationId: null, lastEpoch: 8, endMs: null });
  for (const expiration of [
    { None: true as const }, { Epoch: "8" }, { ValidDuring: { ...during, maxEpoch: null } }, { ValidDuring: { ...during, minEpoch: null } }, { ValidDuring: { ...during, maxEpoch: "9" } },
  ]) assert.throws(() => suiTransaction(SENDER, bytesWith(expiration), { reservationId: null, endMs: null }, 1, amounts), /must end/);
});

test("bytes nobody signed give their gas reservation back, and 0x0 is nobody's wallet", async () => {
  const revoked: string[] = [];
  const { chain, send } = createSuiChain({
    executions: () => ({ revoke: async (id: string, did: string) => { revoked.push(`${id} ${did}`); return true; } }), ownerOf: async () => "did:privy:me",
  } as unknown as SuiChainDependencies);
  await chain.release!(builtFor("r1"));
  await chain.release!(builtFor(null));
  assert.deepEqual(revoked, ["r1 did:privy:me"]);
  assert.deepEqual([SENDER, normalizeSuiAddress("0x0"), "0x51"].map((address) => send.validRecipient(address)), [true, false, false]);
});

test("a trade that already names an end is refused, and never reaches the gas", async () => {
  const kind = bcs.TransactionKind.serialize({ ProgrammableTransaction: { inputs: [], commands: [{ MoveCall: { package: "0x2", module: "coin", function: "zero", typeArguments: ["0x2::sui::SUI"], arguments: [] } }] } }).toBytes();
  const reserved: Uint8Array[] = [];
  const sponsorBatch = async ({ kindBytes }: { kindBytes: Uint8Array }) => {
    reserved.push(kindBytes);
    return { reservation_id: "r1", transaction_bytes: bytesWith({ ValidDuring: during }), expires_at_ms: 100_000 };
  };
  const gas = createSuiGas({ sponsor: () => ({ sponsor: sponsorBatch, sponsorBatch }), ownerOf: async () => "did:privy:me", now: () => 10_000 });
  const ask = { sender: SENDER, contractsVersion: 1, signal, ...amounts };
  assert.ok(!("refused" in await gas.reserveTrade({ ...ask, kindBytes: kind })));
  assert.deepEqual(await gas.reserveTrade({ ...ask, kindBytes: reserved[0]! }), { refused: "no_route" });
  assert.equal(reserved.length, 1);
});

test("a withdrawal that Blast pays the gas for ends like a trade", async () => {
  const kind = bcs.TransactionKind.serialize({ ProgrammableTransaction: { inputs: [], commands: [] } }).toBytes();
  const reserved: Uint8Array[] = [];
  const sponsor = async ({ kindBytes }: { kindBytes: Uint8Array }) => {
    reserved.push(kindBytes);
    return { reservation_id: "r1", transaction_bytes: bytesWith({ ValidDuring: during }), expires_at_ms: 100_000 };
  };
  const gas = createSuiGas({ sponsor: () => ({ sponsor, sponsorBatch: sponsor }), ownerOf: async () => "did:privy:me", now: () => 10_000 });
  const built = await gas.reserveWithdrawal({ sender: SENDER, kindBytes: kind, signal, ...amounts });
  assert.ok(!("refused" in built));
  assert.deepEqual([built.facts.endMs, built.settledByMs], [160_000, 170_000]);
  assert.deepEqual(bcs.TransactionKind.parse(reserved[0]!).ProgrammableTransaction!.commands.map((command) => command.MoveCall?.function), ["timestamp_ms", "checked_sub", "destroy_some"]);
});

/** What the server says of a transaction that Sui's node does not have. */
async function missing({ state, endMs = null, epoch = 8, nodeAtMs = EPOCH_STARTED_MS + 10_001 }: Readonly<{ state: SponsorExecutionState | null; endMs?: number | null; epoch?: number; nodeAtMs?: number | null }>) {
  const built = builtFor(state && "r1", endMs);
  const { digest } = built.payload as unknown as { digest: string };
  const { chain } = createSuiChain({
    client: () => ({ core: {
      async getTransaction() {
        throw new TransactionError("notFound", digest, { cause: new RpcError("not found", "NOT_FOUND", nodeAtMs === null ? {} : { "x-sui-timestamp-ms": String(nodeAtMs) }) });
      },
      getCurrentSystemState: async () => ({ systemState: { epoch: String(epoch), epochStartTimestampMs: String(EPOCH_STARTED_MS) } }),
    } }),
    executions: () => ({ find: async () => ({ state }) }),
    ownerOf: async () => "did:privy:me",
  } as unknown as SuiChainDependencies);
  return (await chain.outcome({ reference: digest, sendable: Buffer.alloc(0) }, built, signal)).status;
}

test("an order is only over when its transaction can never run any more", async () => {
  assert.equal(await missing({ state: "expired" }), "never", "Blast never signed it, and Sui needs that signature");
  // Blast's signature may be out: only the end of the last epoch closes it, however long that takes.
  for (const state of ["reserved", "submitted", "unconfirmed", null] as const) {
    assert.equal(await missing({ state }), "unknown", `${state}: it can still run in its last epoch`);
    assert.equal(await missing({ state, epoch: 9 }), "never", `${state}: its last epoch is over`);
    assert.equal(await missing({ state, epoch: 9, nodeAtMs: EPOCH_STARTED_MS + 10_000 }), "unknown", `${state}: the node may still be writing down the last epoch`);
    assert.equal(await missing({ state, epoch: 9, nodeAtMs: null }), "unknown", `${state}: the node did not say its time`);
    assert.equal(await missing({ state, epoch: 16 }), "unknown", `${state}: nodes may have dropped it`);
  }
  for (const state of ["executed", "failed_execution"] as const) {
    assert.equal(await missing({ state, epoch: 9, endMs: EPOCH_STARTED_MS - 60_000 }), "unknown", `${state}: it ran, whatever the node says`);
  }
  // A trade stops itself. Only the node's own time says that this time is over, not ours.
  const endMs = EPOCH_STARTED_MS + 60_000;
  assert.equal(await missing({ state: "submitted", endMs, nodeAtMs: endMs + 10_000 }), "unknown");
  assert.equal(await missing({ state: "submitted", endMs, nodeAtMs: endMs + 10_001 }), "never");
  assert.equal(await missing({ state: "submitted", endMs, nodeAtMs: null }), "unknown");
});
