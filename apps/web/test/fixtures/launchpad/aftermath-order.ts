import { Inputs, Transaction } from "@mysten/sui/transactions";
import { toBase64 } from "@mysten/sui/utils";

import { ORDER_CALLS, type DcaOrderRequest, type LimitOrderRequest } from "#web/components/launchpad/trade/orders/aftermath-orders.ts";
import type { OrderToPlace } from "#web/components/launchpad/trade/orders/order-transaction.ts";

const shared = (tx: Transaction, digit: string) => tx.object(Inputs.SharedObjectRef({ objectId: `0x${digit.repeat(64)}`, initialSharedVersion: "1", mutable: false }));

type Changes = Readonly<{
  /** Two flag-led bytes stand in for a key the wallet's address says nothing about. */
  key?: Uint8Array; gas?: bigint; twice?: boolean;
  /** Withdraws the coin from the wallet's own balance in place of splitting it off. */
  withdrawn?: boolean;
}>;

/** The order transaction Aftermath builds for a request, argument for argument as it did on 27 Dec 2026. A limit's price, stop loss and expiry are in the 32-byte hash alone. */
export function aftermathOrder({ kind, request }: OrderToPlace, { key = Uint8Array.of(5, 0), gas, twice, withdrawn }: Changes = {}): Transaction {
  const tx = new Transaction();
  const typeArguments = [request.allocateCoinType, request.buyCoinType];
  const trades = kind === "dca" ? request.tradesAmount : 1;
  const fee = [tx.pure.u16(request.integratorFee?.feeBps ?? 0), tx.pure.address(request.integratorFee?.feeRecipient ?? "0x0")];
  const place = () => {
    const coin = withdrawn
      ? tx.moveCall({ target: "0x2::coin::redeem_funds", typeArguments: [request.allocateCoinType], arguments: [tx.withdrawal({ amount: request.allocateCoinAmount, type: request.allocateCoinType })] })
      : tx.splitCoins(tx.gas, [request.allocateCoinAmount]);
    const coins = [coin, tx.splitCoins(tx.gas, [gas ?? 50_000_000n * BigInt(trades)])];
    const owner = tx.pure.vector("u8", [...key]);
    const configs = [shared(tx, "1"), shared(tx, "2")];
    if (kind === "limit") tx.moveCall({ ...ORDER_CALLS.limit[1]!, typeArguments, arguments: [...configs, ...coins, owner, tx.pure.address(request.walletAddress), tx.pure.vector("u8", Array<number>(32).fill(9)), ...fee] });
    else tx.moveCall({ ...ORDER_CALLS.dca[1]!, typeArguments, arguments: [
      ...configs, ...coins, shared(tx, "6"), owner, tx.pure.address(request.customRecipient ?? request.walletAddress),
      tx.pure.u64(request.frequencyMs), tx.pure.u64(request.delayTimeMs), tx.pure.u64(request.coinPerTradeAmount), tx.pure.u16(request.maxAllowableSlippageBps),
      tx.pure.u64(request.strategy?.minPrice ?? 0n), tx.pure.u64(request.strategy?.maxPrice ?? 2n ** 64n - 1n), tx.pure.u8(request.tradesAmount), ...fee,
    ] });
  };
  place();
  if (twice) place();
  return tx;
}

// Tests that stand in for the wallet's own build must not reach this one.
const { build } = Transaction.prototype;

/** Aftermath's answer to a request as the page sent it, its bigints as text with an `n`. */
export async function aftermathAnswer(path: string, body: string, changes?: Changes): Promise<Response> {
  const request = JSON.parse(body, (_, item: unknown) => (typeof item === "string" && /^\d+n$/.test(item) ? BigInt(item.slice(0, -1)) : item)) as unknown;
  const order: OrderToPlace = path.includes("/dca/") ? { kind: "dca", request: request as DcaOrderRequest } : { kind: "limit", request: request as LimitOrderRequest };
  return Response.json({ txKind: toBase64(await build.call(aftermathOrder(order, changes), { onlyTransactionKind: true })) });
}
