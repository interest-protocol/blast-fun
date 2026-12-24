import type { PostgresSponsorExecutions, SponsorExecutionRow } from "@blast/server/modules/sponsor/executions.ts";
import { PAYMENT_SETTLES_WITHIN_MS } from "@blast/server/modules/sponsor/unanswered-buys.ts";
import { findPresaleTransaction } from "@blast/server/modules/sponsor/runtime.ts";

/**
 * Sui nodes drop a transaction after about 14 days, so one that is missing this long after its time proves nothing.
 * `settle-unanswered.ts` asks every minute, so a payment only gets this old if no node answered for a week.
 */
export const MISSING_PROVES_UNPAID_FOR_MS = 7 * 86_400_000;

/** What the chain says of an order's payment. `unknown`: it may still be there, so nothing may be sold for it again. */
export type ChainPayment = "paid" | "unpaid" | "unknown";

/**
 * Asks the chain about a payment still in flight, by the digest the server itself registered, and records the
 * answer on its reservation, so it is asked once. Not finding it means `unpaid` only on a node whose own time is well
 * past the moment the payment had to be sent by, and not so far past it that the node may have dropped it since; any
 * other answer, or none, leaves it `unknown`.
 */
export async function chainPayment(
  { signal, store, reservation }: Readonly<{ signal: AbortSignal; store: Pick<PostgresSponsorExecutions, "settle" | "abandon">; reservation: Pick<SponsorExecutionRow, "id" | "digest" | "expiresAt"> }>,
  find: typeof findPresaleTransaction = findPresaleTransaction,
): Promise<ChainPayment> {
  const found = await find(reservation.digest, { signal: AbortSignal.any([signal, AbortSignal.timeout(4_000)]) }).catch(() => null);
  if (found === null) return "unknown";
  if ("missingAtMs" in found) {
    if (found.missingAtMs === null) return "unknown";
    const sinceMs = found.missingAtMs - reservation.expiresAt.getTime();
    if (sinceMs <= PAYMENT_SETTLES_WITHIN_MS || sinceMs > MISSING_PROVES_UNPAID_FOR_MS) return "unknown";
    await store.abandon(reservation.id, new Date());
    return "unpaid";
  }
  await store.settle(reservation.id, { status: found.status, gasUsed: found.gasUsed }, new Date());
  return found.status === "success" ? "paid" : "unpaid";
}
