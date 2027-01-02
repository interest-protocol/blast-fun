import type { ApiResult } from "./social-api.ts";

/** Waits between settlement reads while the fullnode does not show a sent transaction yet. */
export const SETTLE_DELAYS_MS = [800, 1_500, 2_500, 4_000] as const;

/**
 * Reads a sent transaction's record until it is no longer pending or the
 * waits run out; null when the record cannot be read.
 */
export async function pollSettlement<Settled>(
  read: () => Promise<ApiResult<Settled>>,
  isPending: (settled: Settled) => boolean,
): Promise<Settled | null> {
  for (let attempt = 0; ; attempt += 1) {
    const result = await read();
    if (result.status !== "ok") {
      return null;
    }

    if (!isPending(result.body) || attempt >= SETTLE_DELAYS_MS.length) {
      return result.body;
    }

    const delayMs = SETTLE_DELAYS_MS[attempt]!;
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
}
