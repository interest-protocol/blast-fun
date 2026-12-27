import assert from "node:assert/strict";
import test from "node:test";
import { bcs } from "@mysten/sui/bcs";
import { Transaction } from "@mysten/sui/transactions";
import { normalizeSuiAddress } from "@mysten/sui/utils";

import { endingAt } from "./end-time.ts";

const program = (bytes: Uint8Array) => bcs.TransactionKind.parse(bytes).ProgrammableTransaction!;

test("the end stands last, and the transaction before it stays as it was", async () => {
  for (const usesClock of [false, true]) {
    const tx = new Transaction();
    tx.moveCall({ target: "0x2::coin::zero", typeArguments: ["0x2::sui::SUI"] });
    if (usesClock) tx.moveCall({ target: "0x5::pool::swap", arguments: [tx.object.clock()] });
    const kind = await tx.build({ onlyTransactionKind: true });
    const [before, after] = [program(kind), program(endingAt(kind, 1_800_000_000_123))];
    const first = before.commands.length;
    assert.deepEqual(after.commands.slice(0, first), before.commands);
    assert.deepEqual(after.inputs.slice(0, before.inputs.length), before.inputs);
    assert.deepEqual(after.commands.slice(first).map(({ MoveCall: call }) => `${call!.package}::${call!.module}::${call!.function}`), [
      `${normalizeSuiAddress("0x2")}::clock::timestamp_ms`, `${normalizeSuiAddress("0x1")}::u64::checked_sub`, `${normalizeSuiAddress("0x1")}::option::destroy_some`,
    ]);
    const [read, left, checked] = after.commands.slice(first).map(({ MoveCall: call }) => call!.arguments);
    assert.equal(after.inputs[read![0]!.Input!]!.Object!.SharedObject!.objectId, normalizeSuiAddress("0x6"));
    assert.equal(bcs.u64().fromBase64(after.inputs[left![0]!.Input!]!.Pure!.bytes), "1800000000123");
    assert.deepEqual([left![1]!.Result, checked![0]!.Result], [first, first + 1]);
    assert.equal(after.inputs.filter((input) => input.Object?.SharedObject?.objectId === normalizeSuiAddress("0x6")).length, 1, "Sui refuses one object named twice");
  }
});
