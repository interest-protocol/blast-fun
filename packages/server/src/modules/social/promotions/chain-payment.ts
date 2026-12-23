import type { SponsorExecutionRow, SponsorExecutionStore } from "@blast/server/modules/sponsor/executions.ts";
import { findPresaleTransaction } from "@blast/server/modules/sponsor/runtime.ts";

import { PAYMENT_SETTLES_WITHIN_MS } from "./orders.ts";

/** What the chain says of an order's payment. `unknown`: it may still be there, so nothing may be sold for it again. */
export type ChainPayment = "paid" | "unpaid" | "unknown";

/**
 * Asks the chain about a payment still in flight, by the digest the server itself registered, and records the
 * answer on its reservation. Not finding it means `unpaid` only on a node whose own time is well past the moment the
 * payment had to be sent by; a node that is behind, or gives no answer, leaves it `unknown`.
 */
export async function chainPayment(
  { signal, store, reservation }: Readonly<{ signal: AbortSignal; store: Pick<SponsorExecutionStore, "settle">; reservation: Pick<SponsorExecutionRow, "id" | "digest" | "expiresAt"> }>,
  find: typeof findPresaleTransaction = findPresaleTransaction,
): Promise<ChainPayment> {
  const found = await find(reservation.digest, { signal: AbortSignal.any([signal, AbortSignal.timeout(4_000)]) }).catch(() => null);
  if (found === null) return "unknown";
  if ("missingAtMs" in found) {
    const deadline = reservation.expiresAt.getTime() + PAYMENT_SETTLES_WITHIN_MS;
    return found.missingAtMs !== null && found.missingAtMs > deadline ? "unpaid" : "unknown";
  }
  await store.settle(reservation.id, { status: found.status, gasUsed: found.gasUsed }, new Date());
  return found.status === "success" ? "paid" : "unpaid";
}
