import { TransactionError } from "@mysten/sui/client";
import { RpcError } from "@mysten/sui/grpc";

/**
 * A transaction Blast's gas pays for is sent before its reservation ends, or not at all. A node that is this far past
 * that end and does not have it says it was never sent.
 */
export const SEND_SETTLES_WITHIN_MS = 10 * 60_000;
/** Sui nodes drop a transaction after about 14 days, so one that is missing this long after its time proves nothing. */
export const MISSING_PROVES_UNSENT_FOR_MS = 7 * 86_400_000;

/** A digest the node does not know, and the time that same node had reached when it said so; null when it did not say. */
export type MissingTransaction = Readonly<{ missingAtMs: number | null }>;

/**
 * Reads a failed look for a digest: null unless the node said that it does not have it.
 * The node's own time comes from its answer: behind a load balancer a second request can reach another node.
 */
export function missingTransaction(error: unknown): MissingTransaction | null {
  return error instanceof TransactionError && error.reason === "notFound" ? { missingAtMs: nodeTimeMs(error.cause) } : null;
}

/** Every answer of a Sui node carries the time of its newest checkpoint. */
function nodeTimeMs(cause: unknown): number | null {
  const time = cause instanceof RpcError ? Number(cause.meta["x-sui-timestamp-ms"]) : NaN;
  return Number.isSafeInteger(time) ? time : null;
}

/** Whether a missing transaction that had to be sent by `sendByMs` was never sent, by the node's own time. Never by this device's clock. */
export function wasNeverSent({ missingAtMs }: MissingTransaction, sendByMs: number): boolean {
  if (missingAtMs === null) return false;
  const sinceMs = missingAtMs - sendByMs;
  return sinceMs > SEND_SETTLES_WITHIN_MS && sinceMs <= MISSING_PROVES_UNSENT_FOR_MS;
}
