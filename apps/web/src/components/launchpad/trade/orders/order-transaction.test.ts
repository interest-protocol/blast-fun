import assert from "node:assert/strict";
import test from "node:test";
import type { PublicKey } from "@mysten/sui/cryptography";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { PasskeyPublicKey } from "@mysten/sui/keypairs/passkey";
import { Secp256k1Keypair } from "@mysten/sui/keypairs/secp256k1";
import { Secp256r1Keypair } from "@mysten/sui/keypairs/secp256r1";
import { MultiSigPublicKey } from "@mysten/sui/multisig";
import { Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";
import { toZkLoginPublicIdentifier } from "@mysten/sui/zklogin";

import { aftermathOrder, builtOffline, orderSpend } from "../../../../../test/fixtures/launchpad/aftermath-order.ts";
import { SUI_TYPE, type DcaOrderRequest, type LimitOrderRequest } from "./aftermath-orders.ts";
import { orderDiffers, spendDiffers, triedExactly, type OrderToPlace } from "./order-transaction.ts";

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
  assert.equal(differs(limit, limit, { key: new Uint8Array() }), "wallet");
  assert.equal(differs(dca, dca, { twice: true }), "one order");
  assert.equal(orderDiffers(new Transaction(), dca), "one order");
});

/** Every kind of wallet there is, twice: two people with the same kind. */
const passkey = (keypair: Secp256r1Keypair) => new PasskeyPublicKey(keypair.getPublicKey().toRawBytes());
const together = (threshold: number) => MultiSigPublicKey.fromPublicKeys({ threshold, publicKeys: [{ publicKey: wallet.getPublicKey(), weight: 1 }, { publicKey: new Secp256k1Keypair().getPublicKey(), weight: 1 }] });
const ISSUER = "https://accounts.google.com";
const KINDS: readonly (readonly [kind: string, mine: PublicKey, theirs: PublicKey])[] = [
  ["Ed25519", new Ed25519Keypair().getPublicKey(), new Ed25519Keypair().getPublicKey()],
  ["Secp256k1", new Secp256k1Keypair().getPublicKey(), new Secp256k1Keypair().getPublicKey()],
  ["Secp256r1", new Secp256r1Keypair().getPublicKey(), new Secp256r1Keypair().getPublicKey()],
  ["a Google sign-in", toZkLoginPublicIdentifier(12_345n, ISSUER, { legacyAddress: false }), toZkLoginPublicIdentifier(54_321n, ISSUER, { legacyAddress: false })],
  // A seed that starts with a zero byte has two addresses, one per way to write it.
  ["an older Google sign-in", toZkLoginPublicIdentifier(67_890n, ISSUER, { legacyAddress: true }), toZkLoginPublicIdentifier(98_765n, ISSUER, { legacyAddress: true })],
  ["a passkey", passkey(new Secp256r1Keypair()), passkey(new Secp256r1Keypair())],
  ["several keys together", together(1), together(2)],
];

for (const [kind, mine, theirs] of KINDS) test(`an order passes with the wallet's own key only: ${kind}`, () => {
  for (const order of [limit, dca]) {
    const asked = withRequest(order, { walletAddress: mine.toSuiAddress() });
    assert.equal(differs(asked, asked, { key: mine.toSuiBytes() }), null);
    assert.equal(differs(asked, asked, { key: theirs.toSuiBytes() }), "wallet", "someone else's, of the same kind");
    for (const [other, their] of KINDS) if (other !== kind) assert.equal(differs(asked, asked, { key: their.toSuiBytes() }), "wallet", other);
  }
});

test("a key whose address can't be worked out never passes", () => {
  for (const unreadable of [Uint8Array.of(5, 7), Uint8Array.of(3), Uint8Array.of(99, ...key.slice(1)), key.slice(0, -1)]) assert.equal(differs(limit, limit, { key: unreadable }), "wallet");
});

test("an order that someone else sends or pays for never passes", () => {
  for (const change of ["setSender", "setGasOwner"] as const) {
    const transaction = aftermathOrder(limit, { key });
    transaction[change](other);
    assert.equal(orderDiffers(transaction, limit), "sender");
  }
});

test("only a trial of the very bytes to sign counts, paid by the wallet", async () => {
  const bytes = await builtOffline(aftermathOrder(limit, { key }));
  const another = await builtOffline(aftermathOrder(limit, { key }), 2);
  const tried = (bcs: Uint8Array | undefined, of = bcs ?? bytes, gasPaymentMocked = false) => triedExactly(bytes, { gasPaymentMocked, Transaction: { bcs, effects: { transactionDigest: TransactionDataBuilder.getDigestFromBytes(of) } } });
  assert.deepEqual([tried(bytes), tried(another), tried(bytes, bytes, true)], [true, false, false]);
  assert.deepEqual([tried(undefined, bytes), tried(undefined, another)], [true, false], "without bytes its digest says it");
});

test("a fee from the wallet's own balance may be tried with the coins Sui picks, and nothing else may differ", () => {
  const order = inUsd(limit);
  const data = (change: Readonly<{ price?: number; payment?: readonly string[]; request?: Partial<LimitOrderRequest> }> = {}) => {
    const transaction = aftermathOrder(withRequest(order, change.request ?? {}), { key, withdrawn: true });
    transaction.setGasPrice(change.price ?? 1);
    transaction.setGasBudget(5_000_000);
    return new TransactionDataBuilder(transaction.getData()).build({ overrides: { gasData: { payment: (change.payment ?? []).map((objectId) => ({ objectId, version: "1", digest: "11111111111111111111111111111111" })) } } });
  };
  const passes = (signed: Uint8Array, bcs: Uint8Array) => triedExactly(signed, { gasPaymentMocked: false, Transaction: { bcs, effects: { transactionDigest: "" } } });
  const coin = { payment: [`0x${"4".repeat(64)}`] };
  assert.deepEqual([passes(data(), data()), passes(data(), data(coin))], [true, true]);
  for (const change of [{ price: 2 }, { request: { allocateCoinAmount: 1n } }]) assert.equal(passes(data(), data({ ...coin, ...change })), false);
  assert.equal(passes(data(coin), data({ payment: [other] })), false, "a coin that is named is the one that pays");
});

test("the keeper's own coin never holds more than its gas, though the sum that leaves the wallet is right", () => {
  for (const order of [limit, dca]) for (const change of [{ swapped: true }, { toppedUp: true }, { skimmed: true }, { swapped: true, withdrawn: true }]) assert.equal(differs(order, order, change), "keeper gas");
  assert.equal(differs(limit, limit, { gas: 50_000_001n }), "keeper gas");
  assert.equal(differs(dca, dca, { gas: 150_000_000n }), null, "0.05 SUI for each of three trades");
});

test("a transaction that can write to a shared object never passes", () => {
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
