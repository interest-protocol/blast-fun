import assert from "node:assert/strict";
import test from "node:test";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { Transaction } from "@mysten/sui/transactions";
import { toBase64 } from "@mysten/sui/utils";

import { aftermathOrder, orderSpend } from "../../../../../test/fixtures/launchpad/aftermath-order.ts";
import { SUI_TYPE, type DcaOrderRequest, type LimitOrderRequest } from "./aftermath-orders.ts";
import { orderDiffers, spendDiffers, type OrderToPlace } from "./order-transaction.ts";

const wallet = new Ed25519Keypair();
const key = wallet.getPublicKey().toSuiBytes();
const other = `0x${"ab".repeat(32)}`;
const both = { walletAddress: wallet.toSuiAddress(), allocateCoinType: SUI_TYPE, buyCoinType: "0x5::coin::COIN", integratorFee: { feeBps: 100, feeRecipient: `0x${"cd".repeat(32)}` } };
const limit: Readonly<{ kind: "limit"; request: LimitOrderRequest }> = { kind: "limit", request: { ...both, allocateCoinAmount: 7_654_321_987n, expiryDurationMs: 86_400_000, outputToInputExchangeRate: 0.0123 } };
const strategy = { minPrice: 2_345_678n, maxPrice: 2n ** 64n - 1n };
const dca: Readonly<{ kind: "dca"; request: DcaOrderRequest }> = { kind: "dca", request: { ...both, allocateCoinAmount: 9_000_000_003n, coinPerTradeAmount: 3_000_000_001n, tradesAmount: 3, frequencyMs: 3_600_000, delayTimeMs: 0, maxAllowableSlippageBps: 100, strategy } };

/** A wallet's signature opens with its kind of key: 0 for Ed25519, 5 for a Google sign-in. */
const signature = (kind = 0) => toBase64(Uint8Array.of(kind, 1, 2));
/** What is said of the transaction built for `built` when `asked` was asked for. */
const differs = (asked: OrderToPlace, built: OrderToPlace = asked, changes: Parameters<typeof aftermathOrder>[1] = {}) => orderDiffers(aftermathOrder(built, { key, ...changes }), asked, signature());
const withRequest = <Order extends OrderToPlace>(order: Order, change: Partial<Order["request"]>) => ({ ...order, request: { ...order.request, ...change } }) as Order;

test("an order that is exactly what was asked for passes", () => {
  for (const order of [limit, dca, withRequest(dca, { customRecipient: other, strategy: undefined }), withRequest(limit, { integratorFee: undefined })]) {
    assert.equal(differs(order), null);
    assert.equal(differs(order, order, { withdrawn: true }), null, "also paid from the wallet's own balance");
  }
});

for (const [part, change] of [
  ["coins", { buyCoinType: "0x6::coin::COIN" }], ["coins", { allocateCoinType: "0x6::coin::COIN" }], ["fee", { integratorFee: { ...both.integratorFee, feeBps: 101 } }],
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

test("more trades, someone else's key or a second order never pass", () => {
  assert.equal(differs(dca, withRequest(dca, { tradesAmount: 4 }), { gas: 150_000_000n }), "trades");
  assert.equal(differs(limit, limit, { key: new Ed25519Keypair().getPublicKey().toSuiBytes() }), "wallet");
  assert.equal(differs(limit, limit, { key: new Uint8Array() }), "wallet");
  assert.equal(differs(dca, dca, { twice: true }), "one order");
  assert.equal(orderDiffers(new Transaction(), dca, signature()), "one order");
});

test("a key of another kind passes only for a wallet that signs with that kind", () => {
  const google = aftermathOrder(limit, { key: Uint8Array.of(5, 7) });
  assert.equal(orderDiffers(google, limit, signature(5)), null);
  assert.equal(orderDiffers(google, limit, signature()), "wallet");
  assert.equal(orderDiffers(aftermathOrder(limit, { key }), limit, signature(5)), "wallet");
});

test("the keeper's own coin never holds more than its gas, though the sum that leaves the wallet is right", () => {
  for (const order of [limit, dca]) for (const change of [{ swapped: true }, { toppedUp: true }, { swapped: true, withdrawn: true }]) assert.equal(differs(order, order, change), "keeper gas");
  assert.equal(differs(limit, limit, { gas: 50_000_001n }), "keeper gas");
  assert.equal(differs(dca, dca, { gas: 150_000_000n }), null, "0.05 SUI for each of three trades");
});

test("a transaction that names anyone else's shared object never passes", () => {
  for (const order of [limit, dca, inUsd(limit), inUsd(dca)]) assert.equal(differs(order, order, { drain: other }), "objects");
});

const inUsd = <Order extends OrderToPlace>(order: Order) => withRequest(order, { allocateCoinType: "0x7::usd::USD" } as Partial<Order["request"]>);

/** What is said of what `order` takes from the wallet when its transaction keeps `gas` for the keeper. */
const spends = (order: OrderToPlace, spend: ReturnType<typeof orderSpend>, gas?: bigint) => spendDiffers(aftermathOrder(order, { key, gas }), spend, order);

test("an order that takes the amount asked for, its keeper's gas and the network fee passes", () => {
  for (const order of [limit, dca, inUsd(limit), inUsd(dca)]) {
    assert.equal(spends(order, orderSpend(order)), null);
    assert.equal(spends(order, orderSpend(order, { gas: 6_000_000n }), 6_000_000n), null, "less gas for the keeper is fine");
  }
});

test("an order that takes one atom more or less than asked for never passes", () => {
  for (const order of [inUsd(limit), inUsd(dca)]) for (const by of [1n, -1n]) assert.equal(spends(order, orderSpend(order, { amount: order.request.allocateCoinAmount + by })), "amount");
  // Paid in SUI, the amount and the keeper's gas leave as one sum.
  for (const order of [limit, dca]) for (const by of [1n, -1n]) assert.equal(spends(order, orderSpend(order, { amount: order.request.allocateCoinAmount + by })), "amount");
  assert.equal(spends(limit, orderSpend(limit), 0n), "amount", "what the keeper does not get went into the order");
  assert.equal(spends(inUsd(limit), orderSpend(inUsd(limit), { gas: 50_000_001n })), "keeper gas");
});

test("a network fee above 0.1 SUI never passes", () => {
  const { balanceChanges, effects } = orderSpend(inUsd(limit));
  assert.equal(spends(inUsd(limit), { balanceChanges, effects: { gasUsed: { ...effects.gasUsed, computationCost: "100000000" } } }), "network fee");
});

test("an order that takes a third coin never passes, and other wallets' balances say nothing", () => {
  const order = inUsd(limit);
  const { balanceChanges, effects } = orderSpend(order);
  const third = { coinType: "0x8::other::OTHER", address: both.walletAddress, amount: "-1" };
  assert.equal(spends(order, { effects, balanceChanges: [...balanceChanges, third] }), "coins");
  assert.equal(spends(order, { effects, balanceChanges: [...balanceChanges, { ...third, address: other }] }), null);
  assert.equal(spends(order, { effects, balanceChanges: [] }), "amount");
});
