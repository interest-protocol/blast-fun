import assert from "node:assert/strict";
import test from "node:test";
import { bcs } from "@mysten/sui/bcs";
import { Transaction } from "@mysten/sui/transactions";
import { fromBase64 } from "@mysten/sui/utils";

import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { TradeRouter } from "@blast/server/modules/social/trades/aggregator.ts";
import { wholeSwaps } from "./whole-swaps.ts";

const PACKAGE = `0x${"a".repeat(64)}`;
const SUI = "0x2::sui::SUI";
const ALL = (1n << 64n) - 1n;

type Hop = Readonly<{ exchange: string; types: readonly [string, string]; forward: boolean; amount: bigint }>;

/** The amounts that a swap over these hops names, through the app's router. */
async function amounts(paid: string, hops: readonly Hop[]): Promise<readonly bigint[]> {
  const router = { fee: null, appendSwap: async (tx: Transaction) => {
    for (const { exchange, types, forward, amount } of hops) {
      tx.moveCall({ target: `${PACKAGE}::${exchange}::swap`, typeArguments: [...types], arguments: [tx.pure.string("pool"), tx.pure.bool(forward), tx.pure.u64(amount.toString())] });
    }
    return tx.gas;
  } } as unknown as TradeRouter;
  const tx = new Transaction();
  await wholeSwaps(router, paid).appendSwap(tx, {} as never, tx.gas, 100);
  const { inputs, commands } = bcs.TransactionKind.parse(await tx.build({ onlyTransactionKind: true })).ProgrammableTransaction!;
  return commands.map(({ MoveCall: call }) => BigInt(bcs.u64().parse(fromBase64(inputs[call!.arguments[2]!.Input!]!.Pure!.bytes))));
}

test("only the coin that the person pays with may come back from an exchange", async () => {
  const hops: readonly Hop[] = [
    { exchange: "cetus", types: [USDC_COIN_TYPE, SUI], forward: true, amount: 5n },
    { exchange: "cetus", types: [SUI, USDC_COIN_TYPE], forward: false, amount: ALL },
    { exchange: "bluefin", types: [SUI, `${PACKAGE}::toad::TOAD`], forward: true, amount: 7n },
    { exchange: "bluefin", types: [`${PACKAGE}::toad::TOAD`, SUI], forward: false, amount: ALL },
  ];
  assert.deepEqual(await amounts(USDC_COIN_TYPE, hops), [5n, ALL, 7n, ALL - 1n]);
  assert.deepEqual(await amounts(`${PACKAGE}::toad::TOAD`, hops), [5n, ALL - 1n, 7n, ALL - 1n]);
});

test("an exchange that the app does not know can't take all of a coin", async () => {
  await assert.rejects(amounts(USDC_COIN_TYPE, [{ exchange: "other", types: [SUI, USDC_COIN_TYPE], forward: true, amount: ALL }]), /does not know/);
});
