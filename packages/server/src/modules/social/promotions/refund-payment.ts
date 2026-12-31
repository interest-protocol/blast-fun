import { normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";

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
  if (!executed.success || normalizeSuiAddress(executed.sender) === owed.buyer || executed.timestampMs < owed.orderedAt.getTime()) return "not_paid";
  const received = executed.balanceChanges
    .filter(({ address, coinType }) => normalizeSuiAddress(address) === owed.buyer && normalizeStructTag(coinType) === normalizeStructTag(owed.coinType))
    .reduce((sum, { amount }) => sum + BigInt(amount), 0n);
  return received >= owed.amount ? "paid" : "not_paid";
}

/** Why a transaction can't be recorded as an order's refund, for the operator to read. Null when it can. */
export async function refundProblem(
  digest: string,
  owed: RefundOwed & Readonly<{ recorded: string | null }>,
  paid: typeof refundPayment,
): Promise<Readonly<{ status: 400 | 503; code: string; message: string }> | null> {
  switch (owed.recorded === digest ? "paid" : await paid(digest, owed)) {
    case "paid":
      return null;
    case "unknown":
      return { status: 503, code: "REFUND_UNCONFIRMED", message: "Nothing changed. Sui doesn't show that transaction, or can't be read now. Don't send the money again: check the id, and try once more in a minute." };
    case "not_paid":
      return { status: 400, code: "REFUND_NOT_PAID", message: "Nothing changed. That transaction didn't pay the buyer back: it failed, is older than the order, was sent by the buyer, or paid them less than they are owed in that coin." };
  }
}
