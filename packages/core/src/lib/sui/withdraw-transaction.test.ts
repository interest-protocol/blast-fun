import assert from "node:assert/strict";
import test from "node:test";
import type { ClientWithCoreApi } from "@mysten/sui/client";
import { TransactionDataBuilder } from "@mysten/sui/transactions";

import { USDC_COIN_TYPE } from "./coin-types.ts";
import { buildGaslessWithdrawal, SmallChangeError, withdrawTransaction } from "./withdraw-transaction.ts";

const DIGEST = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
const SENDER = `0x${"1a".repeat(32)}`;
const RECIPIENT = `0x${"a3".repeat(32)}`;

/** A wallet that holds these USDC coins, one on each page, and this address balance. */
function wallet(coins: readonly bigint[], addressBalance: bigint): ClientWithCoreApi {
  const coinBalance = coins.reduce((sum, coin) => sum + coin, 0n);
  return { core: {
    resolveTransactionPlugin: () => undefined,
    getCurrentSystemState: async () => ({ systemState: { epoch: "100" } }),
    getChainIdentifier: async () => ({ chainIdentifier: DIGEST }),
    getBalance: async ({ coinType }: { coinType: string }) => ({
      balance: { coinType, balance: `${coinBalance + addressBalance}`, coinBalance: `${coinBalance}`, addressBalance: `${addressBalance}` },
    }),
    listCoins: async ({ coinType, cursor }: { coinType: string; cursor?: string | null }) => {
      const at = Number(cursor ?? 0);
      return {
        objects: coins.slice(at, at + 1).map((balance) => ({ objectId: `0x${(at + 1).toString(16).padStart(64, "d")}`, version: "11", digest: DIGEST, balance: `${balance}`, type: `0x2::coin::Coin<${coinType}>` })),
        hasNextPage: at + 1 < coins.length, cursor: String(at + 1),
      };
    },
  } } as unknown as ClientWithCoreApi;
}

const build = (coins: readonly bigint[], addressBalance: bigint, atoms: bigint) =>
  buildGaslessWithdrawal(wallet(coins, addressBalance), withdrawTransaction({ coinType: USDC_COIN_TYPE, atoms, recipient: RECIPIENT }, SENDER));

test("a USDC withdrawal that leaves less change than Sui takes is refused, with amounts that work", async () => {
  for (const [coins, addressBalance, atoms, more, less] of [
    [[1_005_000n], 0n, 1_000_000n, 1_005_000n, 995_000n],
    [[1_000_001n], 0n, 1_000_000n, 1_000_001n, 990_001n],
    [[600_000n, 409_999n], 0n, 1_000_000n, 1_009_999n, 999_999n],
    // One cent less would need the first coin alone, which again leaves too little.
    [[999_000n, 6_000n], 0n, 1_000_000n, 1_005_000n, null],
    [[15_000n], 0n, 10_000n, 15_000n, null],
    [[1_005_000n], 500_000n, 1_000_000n, 1_005_000n, 995_000n],
  ] as const) {
    await assert.rejects(build(coins, addressBalance, atoms), (error) => {
      assert.ok(error instanceof SmallChangeError, String(error));
      assert.deepEqual([error.more, error.less], [more, less], `${coins} ${atoms}`);
      return true;
    });
    for (const works of [more, less]) if (works !== null) await build(coins, addressBalance, works);
  }
});

test("a USDC withdrawal that leaves nothing, a cent or more, or an address balance, is built as before", async () => {
  for (const [coins, addressBalance, atoms] of [
    [[1_000_000n], 0n, 1_000_000n],
    [[1_010_000n], 0n, 1_000_000n],
    [[600_000n, 400_000n, 5_000n], 0n, 1_000_000n],
    [[], 1_005_000n, 1_000_000n],
    [[600_000n], 405_000n, 1_000_000n],
  ] as const) {
    const bytes = await build(coins, addressBalance, atoms);
    assert.equal(TransactionDataBuilder.fromBytes(bytes).sender, SENDER, `${coins} ${addressBalance}`);
  }
});
