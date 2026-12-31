import { toBase64 } from "@mysten/sui/utils";

import { wasNeverSent } from "@blast/core/lib/sui/sent-transaction.ts";
import type { PostgresSponsorExecutions, SponsorExecutionRow } from "@blast/server/modules/sponsor/executions.ts";
import { findPresaleTransaction, presaleNodeClient } from "@blast/server/modules/sponsor/runtime.ts";

import { expiredWithoutExecution } from "../launch/reconcile.ts";

/** What the chain says of an order's payment. `unknown`: it may still be there, so nothing may be sold for it again. */
export type ChainPayment = "paid" | "unpaid" | "unknown";

type SentPayment = Pick<SponsorExecutionRow, "id" | "digest" | "expiresAt" | "txBytes">;

const neverRuns = ({ digest, txBytes }: SentPayment, signal: AbortSignal): Promise<boolean> =>
  expiredWithoutExecution(presaleNodeClient(), { digest, transaction: toBase64(txBytes) }, signal);

/**
 * Asks the chain about a payment still in flight, by the digest the server itself registered, and records the
 * answer on its reservation, so it is asked once. Signed bytes stay good until their last epoch is over, a day or two
 * after the reservation ended, so not finding a payment means `unpaid` only once a node past that epoch does not have
 * it (`expiredWithoutExecution`), and not so long after that the node may have dropped it since. Any other answer, or
 * none, leaves it `unknown`. `settle-unanswered.ts` and `settle-unanswered-buys.ts` ask every minute, so a payment only
 * gets too old for that if no node answered for a week.
 */
export async function chainPayment(
  { signal, store, reservation }: Readonly<{ signal: AbortSignal; store: Pick<PostgresSponsorExecutions, "settle" | "abandon">; reservation: SentPayment }>,
  find: typeof findPresaleTransaction = findPresaleTransaction,
  dead: typeof neverRuns = neverRuns,
): Promise<ChainPayment> {
  const found = await find(reservation.digest, { signal: AbortSignal.any([signal, AbortSignal.timeout(4_000)]) }).catch(() => null);
  if (found === null) return "unknown";
  if ("missingAtMs" in found) {
    if (!wasNeverSent(found, reservation.expiresAt.getTime()) || !await dead(reservation, AbortSignal.any([signal, AbortSignal.timeout(4_000)])).catch(() => false)) return "unknown";
    await store.abandon(reservation.id, new Date());
    return "unpaid";
  }
  await store.settle(reservation.id, { status: found.status, gasUsed: found.gasUsed }, new Date());
  return found.status === "success" ? "paid" : "unpaid";
}
