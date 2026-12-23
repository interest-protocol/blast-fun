import type { SponsorExecutionRow, SponsorExecutionStore } from "@blast/server/modules/sponsor/executions.ts";
import type { SponsorExecutionEffects } from "@blast/server/modules/sponsor/pool-execute.ts";
import { presaleNodeTimeMs, presaleSponsorTransactionLookup } from "@blast/server/modules/sponsor/runtime.ts";

import { PAYMENT_SETTLES_WITHIN_MS } from "./orders.ts";

/** What the chain says of an order's payment. `unknown`: it may still be there, so nothing may be sold for it again. */
export type ChainPayment = "paid" | "unpaid" | "unknown";

type Reads = Readonly<{ signal: AbortSignal }>;
type PaymentNode = Readonly<{
  /** Null when the node does not know the digest; any other failure rejects. */
  effects: (digest: string, options: Reads) => Promise<SponsorExecutionEffects | null>;
  timeMs: (options: Reads) => Promise<number>;
}>;

/**
 * Asks the chain about a payment still in flight, by the digest the server itself registered, and records the
 * answer on its reservation. Not finding it means `unpaid` only on a node whose own time is well past the moment the
 * payment had to be sent by; a node that is behind, or gives no answer, leaves it `unknown`.
 */
export async function chainPayment(
  { signal, store, reservation }: Readonly<{ signal: AbortSignal; store: Pick<SponsorExecutionStore, "settle">; reservation: Pick<SponsorExecutionRow, "id" | "digest" | "expiresAt"> }>,
  node: PaymentNode = { effects: (...args) => presaleSponsorTransactionLookup().effects(...args), timeMs: presaleNodeTimeMs },
): Promise<ChainPayment> {
  const reads = { signal: AbortSignal.any([signal, AbortSignal.timeout(4_000)]) };
  const effects = await node.effects(reservation.digest, reads).catch(() => "unknown" as const);
  if (effects === "unknown") return "unknown";
  if (effects === null) {
    const nodeMs = await node.timeMs(reads).catch(() => 0);
    return nodeMs > reservation.expiresAt.getTime() + PAYMENT_SETTLES_WITHIN_MS ? "unpaid" : "unknown";
  }
  await store.settle(reservation.id, { status: effects.status, gasUsed: effects.gasUsed }, new Date());
  return effects.status === "success" ? "paid" : "unpaid";
}
