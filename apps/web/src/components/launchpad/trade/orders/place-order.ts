import { Transaction } from "@mysten/sui/transactions";
import { toBase64 } from "@mysten/sui/utils";

import { createMainnetClient } from "#web/components/social/sponsored-transaction.ts";
import { inStep } from "#web/components/social/trade/trade-turns.ts";

import type { LaunchpadSigner } from "../../transaction/signer.ts";
import {
  dcaOrderKind,
  limitOrderKind,
  matchesDcaRecipient,
  unexpectedCommand,
  type DcaOrderRequest,
  type LimitOrderRequest,
  type OrderSteps,
} from "./aftermath-orders.ts";
import { ensureCredential, OrderSignError, OrderUncertainError } from "./use-orders.ts";

export type Placed = Readonly<{ digest: string; ok: boolean }>;

/**
 * Builds the order's transaction, has the wallet sign exactly it, and sends it. The wallet pays gas.
 * `checkPrice` throws when the order's price is no longer the coin's. It is the last thing before the wallet is asked,
 * as the market moves while Aftermath builds the order.
 */
export async function placeOrder(signer: LaunchpadSigner, order: Readonly<{ kind: "limit"; request: LimitOrderRequest } | { kind: "dca"; request: DcaOrderRequest }>, { checkPrice, beforeSend, sent }: OrderSteps): Promise<Placed> {
  await ensureCredential(signer);
  const txKind = order.kind === "limit" ? await limitOrderKind(order.request) : await dcaOrderKind(order.request);
  const client = createMainnetClient();
  const transaction = Transaction.fromKind(txKind);
  const unexpected = unexpectedCommand(order.kind, transaction.getData().commands);
  if (unexpected) throw new OrderSignError(`Aftermath sent an order transaction Blast does not recognise (${unexpected}). Nothing was signed.`);
  if (order.kind === "dca" && !matchesDcaRecipient(transaction, order.request.customRecipient ?? signer.address)) {
    throw new OrderSignError("The DCA recipient could not be verified. No order was signed.");
  }
  transaction.setSender(signer.address);
  const bytes = await inStep(() => transaction.build({ client }));
  await checkPrice();
  const signed = await signer.signTransaction(bytes);
  if (signed.bytes !== toBase64(bytes)) throw new OrderSignError("The wallet signed a different transaction. Nothing was sent.");
  await beforeSend();
  const answer = await sent(bytes, () => client.core.executeTransaction({ transaction: bytes, signatures: [signed.signature] })).catch(() => {
    throw new OrderUncertainError("The order may have been placed. Check the You tab before trying again.");
  });
  return answer.$kind === "Transaction"
    ? { digest: answer.Transaction.digest, ok: true }
    : { digest: answer.FailedTransaction.digest, ok: false };
}
