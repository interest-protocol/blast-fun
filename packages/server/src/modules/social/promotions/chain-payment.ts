import { toBase64 } from "@mysten/sui/utils";

import { MISSING_PROVES_UNSENT_FOR_MS, SEND_SETTLES_WITHIN_MS } from "@blast/core/lib/sui/sent-transaction.ts";
import type { PostgresSponsorExecutions, SponsorExecutionRow } from "@blast/server/modules/sponsor/executions.ts";
import { findPresaleTransaction, presaleNodeClient } from "@blast/server/modules/sponsor/runtime.ts";

import { expiredWithoutExecution } from "../launch/reconcile.ts";

/**
 * What the chain says of an order's payment.
 * `unknown`: it may be there, so nothing may be sold for it again.
 * `missing`: a node ten minutes past its time does not have it, but nothing proves that its signed bytes can no longer
 * run. The buyer may pay again rather than wait days for that; the payment stays open, and still counts if it lands.
 */
export type ChainPayment = "paid" | "unpaid" | "unknown" | "missing";

type SentPayment = Pick<SponsorExecutionRow, "id" | "digest" | "expiresAt" | "txBytes">;

const neverRuns = ({ digest, txBytes }: SentPayment, signal: AbortSignal): Promise<boolean> =>
  expiredWithoutExecution(presaleNodeClient(), { digest, transaction: toBase64(txBytes) }, signal);

/** Signed bytes are good for two epochs, of a day each. A node this far past their time has ended both, whether or not it says so. */
const EPOCHS_OVER_AFTER_MS = 4 * 86_400_000;

/**
 * Asks the chain about a payment still in flight, by the digest the server itself registered, and records the
 * answer on its reservation, so it is asked once. Not finding it closes it only when it can no longer run: a node that
 * still holds its two epochs proves it at any age (`expiredWithoutExecution`), and one that does not say what it holds
 * only while it cannot have dropped the payment yet. `settle-unanswered.ts` and `settle-unanswered-buys.ts` ask every
 * minute.
 */
export async function chainPayment(
  { signal, store, reservation }: Readonly<{ signal: AbortSignal; store: Pick<PostgresSponsorExecutions, "settle" | "abandon">; reservation: SentPayment }>,
  find: typeof findPresaleTransaction = findPresaleTransaction,
  dead: typeof neverRuns = neverRuns,
): Promise<ChainPayment> {
  const found = await find(reservation.digest, { signal: AbortSignal.any([signal, AbortSignal.timeout(4_000)]) }).catch(() => null);
  if (found === null) return "unknown";
  if ("missingAtMs" in found) {
    const sinceMs = found.missingAtMs === null ? 0 : found.missingAtMs - reservation.expiresAt.getTime();
    if (sinceMs <= SEND_SETTLES_WITHIN_MS) return "unknown";
    const over = (sinceMs > EPOCHS_OVER_AFTER_MS && sinceMs <= MISSING_PROVES_UNSENT_FOR_MS) ||
      await dead(reservation, AbortSignal.any([signal, AbortSignal.timeout(4_000)])).catch(() => false);
    if (!over) return "missing";
    await store.abandon(reservation.id, new Date());
    return "unpaid";
  }
  await store.settle(reservation.id, { status: found.status, gasUsed: found.gasUsed }, new Date());
  return found.status === "success" ? "paid" : "unpaid";
}
