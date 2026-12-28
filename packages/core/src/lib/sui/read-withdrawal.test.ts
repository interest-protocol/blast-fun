import assert from "node:assert/strict";
import test from "node:test";
import type { ClientWithCoreApi } from "@mysten/sui/client";

import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "./coin-types.ts";
import { readWithdrawal } from "./read-withdrawal.ts";
import { withdrawTransaction } from "./withdraw-transaction.ts";

const DIGEST = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
const SENDER = `0x${"1a".repeat(32)}`;
const RECIPIENT = `0x${"a3".repeat(32)}`;

/** A wallet that holds these coin objects and this address balance. */
function wallet(coins: readonly bigint[], addressBalance: bigint): ClientWithCoreApi {
  const coinBalance = coins.reduce((sum, coin) => sum + coin, 0n);
  return { core: {
    resolveTransactionPlugin: () => undefined,
    getBalance: async ({ coinType }: { coinType: string }) => ({
      balance: { coinType, balance: `${coinBalance + addressBalance}`, coinBalance: `${coinBalance}`, addressBalance: `${addressBalance}` },
    }),
    listCoins: async ({ coinType }: { coinType: string }) => ({
      objects: coins.map((balance, at) => ({ objectId: `0x${(at + 1).toString(16).padStart(64, "d")}`, version: "11", digest: DIGEST, balance: `${balance}`, type: `0x2::coin::Coin<${coinType}>` })),
      hasNextPage: false, cursor: null,
    }),
  } } as unknown as ClientWithCoreApi;
}

// The Sui kit writes a different program for each. One that readWithdrawal can't read would refuse good withdrawals.
test("a withdrawal reads back as asked for, wherever the wallet's money lies", async () => {
  for (const coinType of [SUI_COIN_TYPE, USDC_COIN_TYPE]) {
    for (const [name, coins, addressBalance] of [
      ["address balance, more than enough", [], 200n],
      ["address balance, exact", [], 100n],
      ["one coin, more than enough", [200n], 0n],
      ["one coin, exact", [100n], 0n],
      ["two coins, more than enough", [60n, 60n], 0n],
      ["two coins, exact", [60n, 40n], 0n],
      ["coins and address balance together", [60n], 70n],
      ["coins and address balance, exact", [60n], 40n],
    ] as const) {
      const asked = { coinType, atoms: 100n, recipient: RECIPIENT };
      const transaction = withdrawTransaction(asked, SENDER);
      transaction.setGasPrice(1_000);
      transaction.setGasBudget(2_000_000);
      transaction.setGasPayment([{ objectId: "0x1", version: "1", digest: DIGEST }]);
      assert.deepEqual(readWithdrawal(await transaction.build({ client: wallet(coins, addressBalance) })), { ...asked, endMs: null }, `${coinType}: ${name}`);
    }
  }
});
