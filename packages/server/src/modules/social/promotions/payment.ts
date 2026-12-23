import { coinWithBalance, Transaction } from "@mysten/sui/transactions";
import type { ClientWithCoreApi } from "@mysten/sui/client";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { PresaleRouteError } from "@blast/core/modules/presale/route-kit/errors.ts";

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
export function promotionPayment(request: TreasuryPayment): Transaction {
  const tx = new Transaction();
  tx.setSender(request.buyer);
  addTreasuryPayment(tx, request);
  return tx;
}

/** The payment alone, for a transaction that does more than pay (a presale's creation). The sender pays. */
export function addTreasuryPayment(tx: Transaction, request: Omit<TreasuryPayment, "buyer">): void {
  const payment = tx.add(coinWithBalance({ type: request.coinType ?? SUI_COIN_TYPE, balance: request.amountMist, useGasCoin: false }));
  tx.transferObjects([payment], request.treasury);
}

/**
 * A payment to a Blast treasury: `amountMist` base units of `coinType` (SUI when
 * absent). Coin names pay in USDC the same way (`coin-names/route.ts`).
 */
export type TreasuryPayment = Readonly<{ buyer: string; treasury: string; amountMist: bigint; coinType?: string }>;

/** The payment's `TransactionKind` bytes, with the buyer's coins resolved through `client`. */
export async function promotionPaymentKind(
  request: TreasuryPayment,
  client: ClientWithCoreApi,
): Promise<Uint8Array> {
  return promotionPayment(request).build({ client, onlyTransactionKind: true });
}

/**
 * Whether the SDK refused to build the payment because the buyer's SUI will
 * not cover it. The wallet is checked while the bytes are built, before any
 * dry run, so this is the other way "you cannot afford this" arrives.
 *
 * Matched on the SDK's own wording (`Insufficient balance of <type> for owner
 * <address>…`, `CoinWithBalance.mjs`), which is why it is checked here rather
 * than guessed: there is no error code to read. That message also names the
 * buyer's address and their balance, so it is turned into a refusal and never
 * echoed back or logged as it is.
 */
export function shortOfSui(error: unknown): boolean {
  return error instanceof Error && /^Insufficient (balance of|address balance)/.test(error.message);
}

/** Whether the buyer has too little of the coin they pay in: the wallet is short while the bytes are built, or the dry run refuses them. */
export function buyerCannotPay(error: unknown): boolean {
  return shortOfSui(error) || (error instanceof PresaleRouteError && error.code === "dry_run_failed");
}
