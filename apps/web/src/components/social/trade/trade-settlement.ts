import type { ClientWithCoreApi } from "@mysten/sui/client";

import type { TradeSettlement } from "./trade-kit.ts";

/** Only checkpointed effects for the submitted digest establish whether its changes reverted. */
export async function readTradeSettlement(client: ClientWithCoreApi, digest: string): Promise<TradeSettlement> {
  const result = await client.core.getTransaction({ digest, include: { effects: true } });
  const transaction = result.Transaction ?? result.FailedTransaction;
  if (!transaction?.effects || transaction.checkpoint == null || transaction.effects.transactionDigest !== digest) return "pending";
  return transaction.effects.status.success ? "confirmed" : "failed";
}
