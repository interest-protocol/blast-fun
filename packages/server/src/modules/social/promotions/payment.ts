import { coinWithBalance, Transaction } from "@mysten/sui/transactions";
import type { ClientWithCoreApi } from "@mysten/sui/client";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

/**
 * A promotion's payment: exactly `amountMist` of the buyer's own SUI to the
 * promotions treasury. Nothing else — no Blast call, no second recipient, no
 * fee — which is why the gas pool can check it with the same policy it uses
 * for a withdrawal (`evaluateWithdrawPolicy`) even though the server built it.
 *
 * `useGasCoin: false`: a sponsored transaction's gas coin belongs to the gas
 * pool, so the payment is funded from the buyer's own coins and a buyer who is
 * short sees it as a short balance rather than spending our gas.
 */
export function promotionPayment(request: Readonly<{ buyer: string; treasury: string; amountMist: bigint }>): Transaction {
  const tx = new Transaction();
  tx.setSender(request.buyer);
  const payment = tx.add(coinWithBalance({ type: SUI_COIN_TYPE, balance: request.amountMist, useGasCoin: false }));
  tx.transferObjects([payment], request.treasury);
  return tx;
}

/** The payment's `TransactionKind` bytes, with the buyer's coins resolved through `client`. */
export async function promotionPaymentKind(
  request: Readonly<{ buyer: string; treasury: string; amountMist: bigint }>,
  client: ClientWithCoreApi,
): Promise<Uint8Array> {
  return promotionPayment(request).build({ client, onlyTransactionKind: true });
}
