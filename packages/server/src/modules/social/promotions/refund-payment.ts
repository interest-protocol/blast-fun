import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { isValidTransactionDigest, normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";
import { z } from "zod";

import { withTransaction, type TransactionContext, type ModuleTransaction } from "@blast/core/modules/database/transaction.ts";
import type { TransferLookup } from "@blast/server/modules/social/coins/route.ts";
import { fullnodeTransferLookup } from "@blast/server/modules/social/coins/runtime.ts";
import { socialMainnetClient } from "@blast/server/modules/social/route-kit/shared-runtime.ts";

/** The id of an order, a claim or a record, spelled as the database spells it: one sent in capitals is the same one. */
export const refundId = z.uuidv4().toLowerCase();
export const refundDigest = z.string().refine(isValidTransactionDigest);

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
  /** What the operator who took the refund on chose then, for a refund whose money is still to be sent. */
  claim?: string | undefined;
  /** The record (`refund_record`) whose transaction was a mistake. Every correction makes a new record, so a late repeat of an older request names a record that is gone. */
  replaces?: string | undefined;
  now: Date;
}>;

/** Refunds are taken on and recorded one at a time, whichever orders they are for, so what a recording looked up still holds when it writes. */
async function oneRefundAtATime(transaction: TransactionContext): Promise<ModuleTransaction<"launchpad-refunds">> {
  const refunds = transaction.forModule("launchpad-refunds");
  await refunds.read("SELECT pg_advisory_xact_lock(hashtext('mission_control_order_refund'))");
  return refunds;
}

/**
 * No money leaves without a claim, and no refund is done without a transaction that Sui confirms.
 *
 * One operator takes on sending the money of a refund: a first one, which `close`
 * closes, or with `replaces` one whose recorded transaction wasn't its own.
 *
 * They choose a random `claim`, and only it settles the refund: were another payment
 * recorded for it meanwhile, somebody else could open the refund again while the first
 * person still sends. The database keeps it as the record, and no answer shows it.
 * Asking again with the same one answers the same.
 *
 * A replaced transaction is free for its own order and never counts for this one
 * again. The caller writes who sends the money in the order's note. Null when the
 * order can't be closed, or why nothing changed.
 */
export async function claimRefund(
  transaction: TransactionContext,
  { id, claim, replaces, now }: Readonly<{ id: string; claim: string; replaces?: string | undefined; now: Date }>,
  close: () => Promise<boolean>,
): Promise<RefundProblem | "claimed" | null> {
  const refunds = await oneRefundAtATime(transaction);
  const { rows: [own] } = await refunds.read<{ digest: string | null; record_id: string }>("SELECT digest, record_id FROM mission_control_order_refund WHERE order_id = $1::uuid", [id]);
  if (own?.digest === null) return own.record_id === claim ? "claimed" : problem(409, "REFUND_CLAIMED", "Send no money: somebody else took that refund on. Its note in the list says who.");
  if (!replaces) {
    if (!await close()) return null;
    await refunds.write("mission_control_order_refund", "INSERT INTO mission_control_order_refund (order_id, record_id, recorded_at) VALUES ($1::uuid, $2::uuid, $3::timestamptz)", [id, claim, now]);
    return "claimed";
  }
  if (!own) return problem(409, "REFUND_NOT_RECORDED", "Send no money: that refund has no transaction to replace. Read the list, and check which order you meant.");
  if (own.record_id !== replaces) return problem(409, "REFUND_RECORDED", `Send no money: that refund is recorded as ${own.digest} now. Read the list.`);
  if (claim === replaces) return problem(400, "REFUND_CLAIM_KNOWN", "Send no money: everybody can read that claim in the list. Choose a new random one.");
  await refunds.write("mission_control_order_refund", "UPDATE mission_control_order_refund SET rejected = array_append(rejected, digest), digest = NULL, record_id = $2::uuid, recorded_at = $3::timestamptz WHERE order_id = $1::uuid", [id, claim, now]);
  return "claimed";
}

/** What is known of the order, its transaction and its buyer: null when the transaction can be recorded, `recorded` when it already is. */
async function refundRecorded(refunds: ModuleTransaction<"launchpad-refunds">, { id, digest, claim, replaces }: RefundRequest, buyer: string): Promise<RefundProblem | "recorded" | null> {
  const { rows } = await refunds.read<{ order_id: string; digest: string | null; record_id: string; rejected: string[] }>(
    "SELECT order_id, digest, record_id, rejected FROM mission_control_order_refund WHERE order_id = $1::uuid OR digest = $2", [id, digest]);
  const own = rows.find((row) => row.order_id === id);
  if (own?.digest === digest) return "recorded";
  if (own?.rejected.includes(digest)) return problem(409, "REFUND_REJECTED", "That transaction was found to be another order's, so it never counts for this order.");
  if (own?.digest === null && own.record_id !== claim) return problem(409, "REFUND_CLAIMED", "Somebody took that refund on, and its note in the list says who. Only they can record it, with the claim they chose.");
  if (own?.digest && own.record_id !== replaces) return problem(409, "REFUND_RECORDED", `That refund is recorded as ${own.digest}. If that is a mistake, send this one again with "replaces": "${own.record_id}".`);
  if (replaces && !own?.digest) return problem(409, "REFUND_NOT_RECORDED", "That refund has no transaction yet, so there is none to replace. Read the list, and check which order you meant.");
  const other = rows.find((row) => row.order_id !== id);
  if (other) return problem(400, "REFUND_USED", `That transaction is already recorded for the refund of order ${other.order_id}. If it isn't that order's, correct that one first.`);
  // A correction waits for nothing: a payment on the wrong order could never leave it if it did.
  if (own?.digest) return null;
  // It may be what paid this buyer back for a name that an API from before claims closed, without a transaction. Of those, the one closed first comes first.
  const { rows: [oldest] } = await refunds.read<{ id: string; name: string }>(
    `SELECT o.id, o.name FROM mission_control_coin_name o
      WHERE o.buyer_address = $1 AND o.refunded_at IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM mission_control_order_refund f WHERE f.order_id = o.id)
      ORDER BY o.refunded_at, o.id LIMIT 1`, [buyer]);
  return !oldest || oldest.id === id ? null
    : problem(409, "REFUND_MISSING", `The same buyer was paid back for the name ${oldest.name} before, and that refund has no transaction yet. Record it first, for order ${oldest.id}.`);
}

/**
 * Records the transaction that sent back the money of the order `owed` finds, once
 * Sui says that it did: one transaction for one order, of a boost or a coin name.
 * Asking again with the same one answers the same, also while Sui can't be read.
 * Null when nobody took that refund on.
 */
export async function recordRefundPayment<Owed extends RefundOwed>(
  pool: Pool,
  request: RefundRequest,
  owed: (transaction: TransactionContext) => Promise<Owed | null>,
  paid: typeof refundPayment,
): Promise<Readonly<{ problem: RefundProblem }> | Readonly<{ owed: Owed }> | null> {
  const label = { label: "admin.refund_sent" };
  const order = await withTransaction(pool, async (transaction) => {
    const found = await owed(transaction);
    return found && { owed: found, known: await refundRecorded(transaction.forModule("launchpad-refunds"), request, found.buyer) };
  }, label);
  if (!order) return null;
  if (order.known === "recorded") return { owed: order.owed };
  if (order.known) return { problem: order.known };
  switch (await paid(request.digest, order.owed)) {
    case "unknown":
      return { problem: problem(503, "REFUND_UNCONFIRMED", "Sui doesn't show that transaction, or can't be read now. Don't send the money again: check the id, and try once more in a minute.") };
    case "not_paid":
      return { problem: problem(400, "REFUND_NOT_PAID", "That transaction didn't pay the buyer back: it failed, is older than the order, was sent by the buyer, or paid them less than they are owed in that coin.") };
    case "paid":
      break;
  }
  const recorded = await withTransaction(pool, async (transaction) => {
    const refunds = await oneRefundAtATime(transaction);
    const known = await refundRecorded(refunds, request, order.owed.buyer);
    if (known !== null) return known;
    await refunds.write(
      "mission_control_order_refund",
      `INSERT INTO mission_control_order_refund (order_id, digest, record_id, recorded_at) VALUES ($1::uuid, $2, $3::uuid, $4::timestamptz)
       ON CONFLICT (order_id) DO UPDATE SET digest = EXCLUDED.digest, record_id = EXCLUDED.record_id, recorded_at = EXCLUDED.recorded_at`,
      [request.id, request.digest, randomUUID(), request.now],
    );
    return null;
  }, label);
  return recorded === null || recorded === "recorded" ? { owed: order.owed } : { problem: recorded };
}
