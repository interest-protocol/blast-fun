import type { ClientWithCoreApi } from "@mysten/sui/client";

import type { TradeSettlement } from "./trade-kit.ts";

/** How long one look may take: one that hangs must not hold up the next. */
const LOOK_MS = 10_000;

/** Only checkpointed effects for the submitted digest establish whether its changes reverted. */
export async function readTradeSettlement(client: ClientWithCoreApi, digest: string): Promise<TradeSettlement> {
  const result = await client.core.getTransaction({ digest, include: { effects: true }, signal: AbortSignal.timeout(LOOK_MS) });
  const transaction = result.Transaction ?? result.FailedTransaction;
  if (!transaction?.effects || transaction.checkpoint == null || transaction.effects.transactionDigest !== digest) return "pending";
  return transaction.effects.status.success ? "confirmed" : "failed";
}

/** Checks a sent trade, one look at a time whoever asks, and calls `moved` once, when it is found settled. */
export function tradeCheck(client: ClientWithCoreApi, digest: string, moved: () => void): () => Promise<TradeSettlement> {
  let look: Promise<TradeSettlement> | null = null;
  return () => look ??= readTradeSettlement(client, digest).then((now) => {
    if (now === "pending") look = null;
    else moved();
    return now;
  }, (error) => {
    look = null;
    throw error;
  });
}

/** The waits between looks at a sent trade: close together for a minute, then ten more a minute apart, for a connection that was gone that long. */
const FOLLOW_MS = [2_000, 4_000, 8_000, 16_000, 30_000, ...Array<number>(10).fill(60_000)];

/** Looks for a sent trade until it settles, whatever is on screen: its form may be closed long before. */
export async function followTrade(check: () => Promise<TradeSettlement>, wanted: () => boolean): Promise<void> {
  for (const wait of FOLLOW_MS) {
    await new Promise((resolve) => setTimeout(resolve, wait));
    if (!wanted()) return;
    const now = await check().catch(() => "pending" as const);
    if (now !== "pending") return;
  }
}
