import assert from "node:assert/strict";
import test from "node:test";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { Transaction } from "@mysten/sui/transactions";

import { aftermathOrder } from "../../../../../test/fixtures/launchpad/aftermath-order.ts";
import { SUI_TYPE, type DcaOrderRequest, type LimitOrderRequest } from "./aftermath-orders.ts";
import { orderDiffers, type OrderToPlace } from "./order-transaction.ts";

const wallet = new Ed25519Keypair();
const key = wallet.getPublicKey().toSuiBytes();
const other = `0x${"ab".repeat(32)}`;
const both = { walletAddress: wallet.toSuiAddress(), allocateCoinType: SUI_TYPE, buyCoinType: "0x5::coin::COIN", integratorFee: { feeBps: 100, feeRecipient: `0x${"cd".repeat(32)}` } };
const limit: Readonly<{ kind: "limit"; request: LimitOrderRequest }> = { kind: "limit", request: { ...both, allocateCoinAmount: 7_654_321_987n, expiryDurationMs: 86_400_000, outputToInputExchangeRate: 0.0123 } };
const strategy = { minPrice: 2_345_678n, maxPrice: 2n ** 64n - 1n };
const dca: Readonly<{ kind: "dca"; request: DcaOrderRequest }> = { kind: "dca", request: { ...both, allocateCoinAmount: 9_000_000_003n, coinPerTradeAmount: 3_000_000_001n, tradesAmount: 3, frequencyMs: 3_600_000, delayTimeMs: 0, maxAllowableSlippageBps: 100, strategy } };

/** What is said of the transaction built for `built` when `asked` was asked for. */
const differs = (asked: OrderToPlace, built: OrderToPlace = asked, changes: Parameters<typeof aftermathOrder>[1] = {}) => orderDiffers(aftermathOrder(built, { key, ...changes }), asked);
const withRequest = <Order extends OrderToPlace>(order: Order, change: Partial<Order["request"]>) => ({ ...order, request: { ...order.request, ...change } }) as Order;

test("an order that is exactly what was asked for passes", () => {
  for (const order of [limit, dca, withRequest(dca, { customRecipient: other, strategy: undefined }), withRequest(limit, { integratorFee: undefined })]) {
    assert.equal(differs(order), null);
    assert.equal(differs(order, order, { withdrawn: true }), null, "also paid from the wallet's own balance");
  }
});

for (const [part, change] of [
  ["coins", { buyCoinType: "0x6::coin::COIN" }], ["amount", { allocateCoinAmount: 9_000_000_004n }], ["fee", { integratorFee: { ...both.integratorFee, feeBps: 101 } }],
  ["fee", { integratorFee: { ...both.integratorFee, feeRecipient: other } }], ["fee", { integratorFee: undefined }], ["recipient", { walletAddress: other }],
] as const) test(`another ${part} is found in both kinds of order`, () => {
  for (const order of [limit, dca]) assert.equal(differs(order, withRequest(order, change)), part);
});

for (const [part, change] of [
  ["recipient", { customRecipient: other }], ["interval", { frequencyMs: 60_000 }], ["start", { delayTimeMs: 1 }], ["trade size", { coinPerTradeAmount: 3_000_000_002n }],
  ["slippage", { maxAllowableSlippageBps: 1_000 }], ["price limit", { strategy: { minPrice: 1n, maxPrice: 2n ** 64n - 1n } }], ["price limit", { strategy: { ...strategy, maxPrice: 5n } }], ["price limit", { strategy: undefined }],
] as const) test(`another ${part} is found in a DCA: ${Object.keys(change)[0]}`, () => {
  assert.equal(differs(dca, withRequest(dca, change)), part);
});

test("more trades, more gas for the keeper, someone else's key or a second order never pass", () => {
  assert.equal(differs(dca, withRequest(dca, { tradesAmount: 4 }), { gas: 150_000_000n }), "trades");
  assert.equal(differs(limit, limit, { gas: 50_000_001n }), "keeper gas");
  assert.equal(differs(limit, limit, { key: new Ed25519Keypair().getPublicKey().toSuiBytes() }), "wallet");
  assert.equal(differs(limit, limit, { key: new Uint8Array() }), "wallet");
  assert.equal(differs(dca, dca, { twice: true }), "one order");
  assert.equal(orderDiffers(new Transaction(), dca), "one order");
});

test("an amount the transaction does not state itself is not taken on trust", () => {
  const tx = aftermathOrder(limit, { key });
  const call = tx.getData().commands.at(-1)!.MoveCall!;
  const bare = new Transaction();
  bare.moveCall({ target: `${call.package}::order::${call.function}`, typeArguments: call.typeArguments, arguments: call.arguments.map(() => bare.object(other)) });
  assert.equal(orderDiffers(bare, limit), "amount");
});
