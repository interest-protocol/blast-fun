import type { Pool } from "pg";
import { normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";

import { withTransaction, type TransactionContext, type ModuleTransaction } from "@blast/core/modules/database/transaction.ts";
import type { TransferLookup } from "@blast/server/modules/social/coins/route.ts";
import { fullnodeTransferLookup } from "@blast/server/modules/social/coins/runtime.ts";
import { socialMainnetClient } from "@blast/server/modules/social/route-kit/shared-runtime.ts";

/** What an operator still owes for an order that never got what it paid for. */
export type RefundOwed = Readonly<{ buyer: string; coinType: string; amount: bigint; orderedAt: Date }>;

/** `unknown`: Sui does not have the transaction, or could not be asked. */
export type RefundPayment = "paid" | "not_paid" | "unknown";

const sui = fullnodeTransferLookup(() => socialMainnetClient("social.refund-payment"));

/**
 * Whether a transaction paid an order back: it succeeded, somebody other than the buyer sent it after the order was
 * made, and it left the buyer with at least what they paid, in the coin they paid it in. Not who sent it: an
 * operator may pay from another wallet than the treasury.
 */
export async function refundPayment(digest: string, owed: RefundOwed, lookup: TransferLookup = sui): Promise<RefundPayment> {
  const executed = await lookup.executed(digest, AbortSignal.timeout(8_000)).catch(() => null);
  // No time yet: it is not in a checkpoint.
  if (!executed?.timestampMs) return "unknown";
  if (!executed.success || normalizeSuiAddress(executed.sender) === owed.buyer || executed.timestampMs <= owed.orderedAt.getTime()) return "not_paid";
  const received = executed.balanceChanges
    .filter(({ address, coinType }) => normalizeSuiAddress(address) === owed.buyer && normalizeStructTag(coinType) === normalizeStructTag(owed.coinType))
    .reduce((sum, { amount }) => sum + BigInt(amount), 0n);
  return received >= owed.amount ? "paid" : "not_paid";
}

type RefundProblem = Readonly<{ status: 400 | 409 | 503; code: string; message: string }>;
const problem = (status: RefundProblem["status"], code: string, message: string): RefundProblem => ({ status, code, message: `Nothing changed. ${message}` });

type RefundRequest = Readonly<{
  id: string;
  digest: string;
  /** The transaction recorded by mistake that this one takes the place of. A late repeat of an older request names another one, or none, and changes nothing. */
  replaces?: string | undefined;
  now: Date;
}>;

/** What the transactions recorded so far say to this one: null when it can be recorded, `recorded` when it already is. */
async function refundRecorded(refunds: ModuleTransaction<"launchpad-refunds">, { id, digest, replaces }: RefundRequest): Promise<RefundProblem | "recorded" | null> {
  const { rows } = await refunds.read<{ order_id: string; digest: string }>(
    "SELECT order_id, digest FROM mission_control_order_refund WHERE order_id = $1::uuid OR digest = $2", [id, digest]);
  const own = rows.find((row) => row.order_id === id);
  if (own?.digest === digest) return "recorded";
  if (own && own.digest !== replaces) return problem(409, "REFUND_RECORDED", `That refund is recorded as ${own.digest}. If that is a mistake, send this one again with it as "replaces".`);
  if (rows.some((row) => row.order_id !== id)) return problem(400, "REFUND_USED", "That transaction is already recorded for another order's refund.");
  return null;
}

/**
 * Records the transaction that sent back the money of the order `owed` finds, once
 * Sui says that it did: one transaction for one order, of a boost or a coin name.
 * Asking again with the same one answers the same, also while Sui can't be read.
 * `close` closes an order that still was open, together with the record. Null when
 * there is no such order, or it can't be closed.
 */
export async function recordRefundPayment<Owed extends RefundOwed>(
  pool: Pool,
  request: RefundRequest,
  owed: (transaction: TransactionContext) => Promise<Owed | null>,
  paid: typeof refundPayment,
  close: (transaction: TransactionContext) => Promise<boolean> = async () => true,
): Promise<Readonly<{ problem: RefundProblem }> | Readonly<{ owed: Owed }> | null> {
  const label = { label: "admin.refund_sent" };
  const order = await withTransaction(pool, async (transaction) => ({
    owed: await owed(transaction), recorded: await refundRecorded(transaction.forModule("launchpad-refunds"), request),
  }), label);
  if (!order.owed) return null;
  if (order.recorded === "recorded") return { owed: order.owed };
  if (order.recorded) return { problem: order.recorded };
  switch (await paid(request.digest, order.owed)) {
    case "unknown":
      return { problem: problem(503, "REFUND_UNCONFIRMED", "Sui doesn't show that transaction, or can't be read now. Don't send the money again: check the id, and try once more in a minute.") };
    case "not_paid":
      return { problem: problem(400, "REFUND_NOT_PAID", "That transaction didn't pay the buyer back: it failed, is older than the order, was sent by the buyer, or paid them less than they are owed in that coin.") };
    case "paid":
      break;
  }
  const recorded = await withTransaction(pool, async (transaction) => {
    const refunds = transaction.forModule("launchpad-refunds");
    // One at a time, whichever orders they are for, so what the look finds still holds at the write.
    await refunds.read("SELECT pg_advisory_xact_lock(hashtext('mission_control_order_refund'))");
    const said = await refundRecorded(refunds, request);
    if (said !== null) return said;
    if (!await close(transaction)) return "gone";
    await refunds.write(
      "mission_control_order_refund",
      `INSERT INTO mission_control_order_refund (order_id, digest, recorded_at) VALUES ($1::uuid, $2, $3::timestamptz)
       ON CONFLICT (order_id) DO UPDATE SET digest = EXCLUDED.digest, recorded_at = EXCLUDED.recorded_at`,
      [request.id, request.digest, request.now],
    );
    return null;
  }, label);
  if (recorded === "gone") return null;
  return recorded === null || recorded === "recorded" ? { owed: order.owed } : { problem: recorded };
}
