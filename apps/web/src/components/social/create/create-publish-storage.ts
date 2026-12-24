import { z } from "@blast/core/lib/zod.ts";

export const publishStorageKey = (draftId: string, creator: string) =>
  `blast:create:publish:v1:${creator}:${draftId}`;

/** Older clients wrote a checkpoint even after dropping the only transaction. */
export function isEmptyPublishCheckpoint(raw: string): boolean {
  try {
    const checkpoint: unknown = JSON.parse(raw);
    if (!checkpoint || typeof checkpoint !== "object" || !("transactions" in checkpoint)) return false;
    const { transactions } = checkpoint;
    return transactions !== null && typeof transactions === "object" && !Array.isArray(transactions) && Object.keys(transactions).length === 0;
  } catch {
    // Keep malformed checkpoints for the publish flow's recovery message.
    return false;
  }
}

export const savedPresaleFeeSchema = z.string().regex(/^[1-9][0-9]{0,18}$/);

/** The fee a started publish agreed to; null for one that saved none. */
export function savedPresaleFee(raw: string): bigint | null {
  try {
    const saved = z.object({ presale_fee: savedPresaleFeeSchema }).safeParse(JSON.parse(raw));
    return saved.success ? BigInt(saved.data.presale_fee) : null;
  } catch {
    return null;
  }
}
