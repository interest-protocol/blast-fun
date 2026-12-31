import { toBase64 } from "@mysten/sui/utils";

import { SEND_SETTLES_WITHIN_MS } from "@blast/core/lib/sui/sent-transaction.ts";
import type { PostgresSponsorExecutions, SponsorExecutionRow } from "@blast/server/modules/sponsor/executions.ts";
import { PAYMENT_SETTLES_WITHIN_MS } from "@blast/server/modules/sponsor/unanswered-buys.ts";
import { findPresaleTransaction, presaleNodeClient } from "@blast/server/modules/sponsor/runtime.ts";

import { expiredWithoutExecution } from "../launch/reconcile.ts";

/** What the chain says of an order's payment. `unknown`: it may be there, or may still land. */
export type ChainPayment = "paid" | "unpaid" | "unknown";

type SentPayment = Pick<SponsorExecutionRow, "id" | "digest" | "expiresAt" | "txBytes">;

/**
 * Whether a payment not known to be on Sui still keeps its buyer from paying again. For ten minutes past its time by
 * this server's clock, whatever a node says or doesn't: proof that it can never land takes days. The payment stays
 * open after that, and still counts if it lands. The claim of the order itself waits as long.
 */
export const holdsNextPayment = (payment: ChainPayment, { expiresAt }: Pick<SentPayment, "expiresAt">, now: Date): boolean =>
  payment === "unknown" && now.getTime() - expiresAt.getTime() < PAYMENT_SETTLES_WITHIN_MS;

const neverRuns = ({ digest, txBytes }: SentPayment, signal: AbortSignal): Promise<boolean> =>
  expiredWithoutExecution(presaleNodeClient(), { digest, transaction: toBase64(txBytes) }, signal);

type PaymentStore = Pick<PostgresSponsorExecutions, "settle" | "abandon" | "ending">;

/** Another request wrote on the reservation first: what stands there counts. */
async function alreadyWritten(store: PaymentStore, id: string): Promise<ChainPayment> {
  const ending = await store.ending(id);
  if (ending === null) return "unknown";
  return ending === "success" ? "paid" : "unpaid";
}

/**
 * Asks the chain about a payment still in flight, by the digest the server itself registered, and records the
 * answer on its reservation, so it is asked once. Not finding it closes it only when a node is past the epochs it was
 * signed for and still holds them, at any age (`expiredWithoutExecution`): the time that went by proves nothing.
 * `settle-unanswered.ts` and `settle-unanswered-buys.ts` ask every minute.
 */
export async function chainPayment(
  { signal, store, reservation }: Readonly<{ signal: AbortSignal; store: PaymentStore; reservation: SentPayment }>,
  find: typeof findPresaleTransaction = findPresaleTransaction,
  dead: typeof neverRuns = neverRuns,
): Promise<ChainPayment> {
  const found = await find(reservation.digest, { signal: AbortSignal.any([signal, AbortSignal.timeout(4_000)]) }).catch(() => null);
  if (found === null) return "unknown";
  if ("missingAtMs" in found) {
    const sinceMs = found.missingAtMs === null ? null : found.missingAtMs - reservation.expiresAt.getTime();
    if (sinceMs !== null && sinceMs <= SEND_SETTLES_WITHIN_MS) return "unknown";
    if (!await dead(reservation, AbortSignal.any([signal, AbortSignal.timeout(4_000)])).catch(() => false)) return "unknown";
    return await store.abandon(reservation.id, new Date()) ? "unpaid" : alreadyWritten(store, reservation.id);
  }
  if (!await store.settle(reservation.id, { status: found.status, gasUsed: found.gasUsed }, new Date())) return alreadyWritten(store, reservation.id);
  return found.status === "success" ? "paid" : "unpaid";
}
