import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { Inputs, Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";
import { toBase64 } from "@mysten/sui/utils";

import { ORDER_CALLS, sameCoin, SUI_TYPE, type DcaOrderRequest, type LimitOrderRequest } from "#web/components/launchpad/trade/orders/aftermath-orders.ts";
import type { OrderToPlace } from "#web/components/launchpad/trade/orders/order-transaction.ts";

const shared = (tx: Transaction, objectId: string, mutable = false) => tx.object(Inputs.SharedObjectRef({ objectId, initialSharedVersion: "1", mutable }));

const COIN = { objectId: `0x${"3".repeat(64)}`, version: "1", digest: "11111111111111111111111111111111" };

/** The wallet of an order that names no other key. */
const keypair = Ed25519Keypair.fromSecretKey(new Uint8Array(32).fill(7));
export const ORDER_WALLET = keypair.toSuiAddress();

type Changes = Readonly<{
  /** The key that signs, when it is not `ORDER_WALLET`'s. */
  key?: Uint8Array;
  /** The gas kept for the keeper, when it is not 0.05 SUI a trade. */
  gas?: bigint;
  /** The coin the order takes and the one for the keeper change places. */
  swapped?: boolean;
  /** Puts one more SUI coin into the keeper's after it was split off. */
  toppedUp?: boolean;
  /** Splits some SUI back off the keeper's coin after it was split off. */
  skimmed?: boolean;
  /** A shared coin of someone else's that most of the amount goes into. */
  drain?: string;
  twice?: boolean;
  /** Withdraws the coin from the wallet's own balance in place of splitting it off. */
  withdrawn?: boolean;
}>;

/** The order transaction Aftermath builds for a request, argument for argument as it did on 27 Dec 2026. A limit's price, stop loss and expiry are in the 32-byte hash alone. */
export function aftermathOrder({ kind, request }: OrderToPlace, { key = keypair.getPublicKey().toSuiBytes(), gas, swapped, toppedUp, skimmed, drain, twice, withdrawn }: Changes = {}): Transaction {
  const tx = new Transaction();
  tx.setSender(request.walletAddress);
  tx.setGasOwner(request.walletAddress);
  const typeArguments = [request.allocateCoinType, request.buyCoinType];
  const trades = kind === "dca" ? request.tradesAmount : 1;
  // Aftermath calls the function with a fee for an order without one too: nothing, to nobody.
  const fee = [tx.pure.u16(request.integratorFee?.feeBps ?? 0), tx.pure.address(request.integratorFee?.feeRecipient ?? "0x0")];
  const place = () => {
    const coin = withdrawn
      ? tx.moveCall({ target: "0x2::coin::redeem_funds", typeArguments: [request.allocateCoinType], arguments: [tx.withdrawal({ amount: request.allocateCoinAmount, type: request.allocateCoinType })] })
      : tx.splitCoins(sameCoin(request.allocateCoinType, SUI_TYPE) ? tx.gas : tx.object(Inputs.ObjectRef(COIN)), [request.allocateCoinAmount]);
    const keeper = tx.splitCoins(tx.gas, [gas ?? 50_000_000n * BigInt(trades)]);
    if (toppedUp) tx.mergeCoins(keeper, [tx.splitCoins(tx.gas, [1_000_000_000n])]);
    if (skimmed) tx.mergeCoins(tx.gas, [tx.splitCoins(keeper, [1n])]);
    if (drain) tx.mergeCoins(shared(tx, drain, true), [tx.splitCoins(coin, [request.allocateCoinAmount - 1n])]);
    const coins = swapped ? [keeper, coin] : [coin, keeper];
    const owner = tx.pure.vector("u8", [...key]);
    const configs = [shared(tx, "0x1c"), shared(tx, "0x2c")];
    if (kind === "limit") tx.moveCall({ ...ORDER_CALLS.limit[1]!, typeArguments, arguments: [...configs, ...coins, owner, tx.pure.address(request.walletAddress), tx.pure.vector("u8", Array<number>(32).fill(9)), ...fee] });
    else tx.moveCall({ ...ORDER_CALLS.dca[1]!, typeArguments, arguments: [
      ...configs, ...coins, shared(tx, "0x6"), owner, tx.pure.address(request.customRecipient ?? request.walletAddress),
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

/** What a wallet gets to sign, built without a node: the real transaction, paid with one coin. `price` tells one from another. */
export function builtOffline(transaction: Transaction, price = 1): Promise<Uint8Array<ArrayBuffer>> {
  transaction.setGasPrice(price);
  transaction.setGasBudget(5_000_000);
  transaction.setGasPayment([{ ...COIN, objectId: `0x${"4".repeat(64)}` }]);
  return build.call(transaction);
}

/** The order in a request as the page sent it, its bigints as text with an `n`. */
function orderIn(path: string, body: string): OrderToPlace {
  const request = JSON.parse(body, (_, item: unknown) => (typeof item === "string" && /^\d+n$/.test(item) ? BigInt(item.slice(0, -1)) : item)) as unknown;
  return path.includes("/dca/") ? { kind: "dca", request: request as DcaOrderRequest } : { kind: "limit", request: request as LimitOrderRequest };
}

/** Aftermath's answer to a request as the page sent it. */
export async function aftermathAnswer(path: string, body: string, changes?: Changes): Promise<Response> {
  return Response.json({ txKind: toBase64(await build.call(aftermathOrder(orderIn(path, body), changes), { onlyTransactionKind: true })) });
}

/** What Sui says an order takes from its wallet: the coin, the keeper's gas and a network fee of 0.003 SUI. */
export function orderSpend({ kind, request }: OrderToPlace, { amount = request.allocateCoinAmount, gas = 50_000_000n * BigInt(kind === "dca" ? request.tradesAmount : 1) }: Readonly<{ amount?: bigint; gas?: bigint }> = {}) {
  const address = request.walletAddress;
  const paysSui = sameCoin(request.allocateCoinType, SUI_TYPE);
  const sui = { coinType: SUI_TYPE, address, amount: String(-gas - 3_000_000n - (paysSui ? amount : 0n)) };
  return {
    balanceChanges: paysSui ? [sui] : [sui, { coinType: request.allocateCoinType, address, amount: String(-amount) }],
    effects: { gasUsed: { computationCost: "1000000", storageCost: "5000000", storageRebate: "3000000" } },
  };
}

/** Sui's answer when `bytes`, the order in a request, are tried without a signature. */
export function orderTried(path: string, body: string, bytes: Uint8Array) {
  const { balanceChanges, effects } = orderSpend(orderIn(path, body));
  return { $kind: "Transaction", Transaction: { balanceChanges, effects: { ...effects, transactionDigest: TransactionDataBuilder.getDigestFromBytes(bytes) }, bcs: bytes }, gasPaymentMocked: false };
}
