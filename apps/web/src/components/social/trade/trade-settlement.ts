import type { ClientWithCoreApi } from "@mysten/sui/client";

import type { TradeSettlement } from "./trade-kit.ts";

/** Only checkpointed effects for the submitted digest establish whether its changes reverted. */
export async function readTradeSettlement(client: ClientWithCoreApi, digest: string): Promise<TradeSettlement> {
  const result = await client.core.getTransaction({ digest, include: { effects: true } });
  const transaction = result.Transaction ?? result.FailedTransaction;
  if (!transaction?.effects || transaction.checkpoint == null || transaction.effects.transactionDigest !== digest) return "pending";
  return transaction.effects.status.success ? "confirmed" : "failed";
}

/** Checks a sent trade, and calls `moved` once, the first time it is found settled, whoever asked. */
export function tradeCheck(client: ClientWithCoreApi, digest: string, moved: () => void): () => Promise<TradeSettlement> {
  let settled: TradeSettlement = "pending";
  return async () => {
    if (settled !== "pending") return settled;
    const now = await readTradeSettlement(client, digest);
    if (now !== "pending" && settled === "pending") {
      settled = now;
      moved();
    }
    return now;
  };
}

/** The waits between looks at a sent trade: a minute in all. */
const FOLLOW_MS = [2_000, 4_000, 8_000, 16_000, 30_000];

/** Looks for a sent trade until it settles, whatever is on screen: its form may be closed long before. */
export async function followTrade(check: () => Promise<TradeSettlement>, wanted: () => boolean): Promise<void> {
  for (const wait of FOLLOW_MS) {
    await new Promise((resolve) => setTimeout(resolve, wait));
    if (!wanted()) return;
    const now = await check().catch(() => "pending" as const);
    if (now !== "pending") return;
  }
}
