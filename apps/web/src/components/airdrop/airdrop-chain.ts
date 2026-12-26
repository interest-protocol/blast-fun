import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { TransactionError } from "@mysten/sui/client";
import type { SuiGrpcClient } from "@mysten/sui/grpc";
import { Transaction } from "@mysten/sui/transactions";

import type { Recipient } from "#web/lib/airdrop/airdrop-model.ts";
import type { AirdropDeps, ChainStatus } from "./airdrop-run.ts";
import { airdropBatchTransaction, estimatedGas } from "./airdrop-transaction.ts";

type Chain = Pick<AirdropDeps, "build" | "epoch" | "addressBalances" | "execute" | "status">;

/** The run's reads and sends on the Sui node the browser already talks to (no Blast server, no sponsor). */
export function airdropChain(client: SuiGrpcClient, sender: string, coinType: string): Chain {
  const epoch = async () => BigInt((await client.core.getCurrentSystemState()).systemState.epoch);
  return {
    async build(tx) {
      const bytes = await tx.build({ client });
      // The SDK dates only a transaction that pays gas from the address balance. One that pays
      // with gas coins gets the current epoch as its last, so a copy that never lands (its coins
      // spent elsewhere meanwhile) is known dead by the next epoch instead of kept forever.
      if (!hasNoExpiration(Transaction.from(bytes).getData().expiration)) return bytes;
      tx.setExpiration({ Epoch: Number(await epoch()) });
      return tx.build({ client });
    },
    epoch,
    async addressBalances() {
      const [coin, sui] = await Promise.all([
        client.core.getBalance({ owner: sender, coinType }),
        coinType === SUI_COIN_TYPE ? null : client.core.getBalance({ owner: sender }),
      ]);
      return { coin: BigInt(coin.balance.addressBalance), sui: BigInt((sui ?? coin).balance.addressBalance) };
    },
    async execute(bytes, signature) {
      try {
        const result = await client.core.executeTransaction({ transaction: bytes, signatures: [signature] });
        return result.$kind === "Transaction" ? "success" : "failure";
      } catch {
        // No answer is not a refusal: the transaction may have run. The digest settles it.
        return "unknown";
      }
    },
    status: (digest) => transactionStatus(client, digest),
  };
}

function hasNoExpiration(expiration: ReturnType<Transaction["getData"]>["expiration"]): boolean {
  return !expiration || expiration.$kind === "None";
}

export async function transactionStatus(client: SuiGrpcClient, digest: string): Promise<ChainStatus> {
  try {
    const result = await client.core.getTransaction({ digest });
    return result.$kind === "Transaction" ? "success" : "failure";
  } catch (error) {
    return error instanceof TransactionError && error.reason === "notFound" ? "missing" : "unknown";
  }
}

/** `key`: the first batch it was measured on, so a stale estimate is never used for another list. */
export type GasEstimate = Readonly<{ atoms: bigint; budget: bigint; key: string }>;

/**
 * The whole airdrop's network gas, from one simulated batch (the first): the SDK builds it
 * against the wallet's coins and balances, so a shortfall in the coin or in SUI shows here
 * before anything is signed.
 */
export async function estimateAirdropGas(client: SuiGrpcClient, input: Readonly<{ sender: string; coinType: string; first: readonly Recipient[]; transactions: number; key: string }>): Promise<GasEstimate> {
  const bytes = await airdropBatchTransaction({ sender: input.sender, coinType: input.coinType, recipients: input.first }).build({ client });
  const budget = BigInt(Transaction.from(bytes).getData().gasData.budget!);
  return { atoms: estimatedGas(budget, input.transactions), budget, key: input.key };
}
