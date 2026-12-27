import { blake2b } from "@noble/hashes/blake2.js";
import { bcs } from "@mysten/sui/bcs";
import type { Transaction } from "@mysten/sui/transactions";
import { fromBase64, normalizeSuiAddress, toHex } from "@mysten/sui/utils";

import { KEEPER_GAS_ATOMS, ORDER_CALLS, sameCoin, SUI_TYPE, unexpectedCommand, type DcaOrderRequest, type LimitOrderRequest } from "./aftermath-orders.ts";

export type OrderToPlace = Readonly<{ kind: "limit"; request: LimitOrderRequest } | { kind: "dca"; request: DcaOrderRequest }>;

type Data = ReturnType<Transaction["getData"]>;
type Argument = NonNullable<Data["commands"][number]["MoveCall"]>["arguments"][number];

/** Where Aftermath's pinned order calls take what we check, read from transactions it built on 27 Dec 2026. */
const AT = {
  limit: { key: 4, recipient: 5, feeBps: 7, feeRecipient: 8 },
  dca: { key: 5, recipient: 6, every: 7, delay: 8, perTrade: 9, slippage: 10, least: 11, most: 12, trades: 13, feeBps: 14, feeRecipient: 15 },
} as const;
const NOBODY = normalizeSuiAddress("0x0");
const U64_MAX = 2n ** 64n - 1n;

/**
 * The first part of an order's transaction that is not what we asked Aftermath for, or null when all of it is. A limit
 * order's price, stop loss and expiry travel as a hash only Aftermath can open, so those are not in here to compare.
 * Nor is the amount: a coin can go in whole, so what leaves the wallet is `spendDiffers`'s to say.
 */
export function orderDiffers(transaction: Transaction, { kind, request }: OrderToPlace): string | null {
  const data = transaction.getData();
  const unexpected = unexpectedCommand(kind, data.commands);
  if (unexpected) return unexpected;
  const calls = data.commands.flatMap(({ MoveCall: call }) => (call?.module === "order" ? [call] : []));
  const call = calls[0];
  if (!call || calls.length > 1) return "one order";
  const fee = request.integratorFee;
  const withFee = ORDER_CALLS[kind].some(({ module, function: name }) => module === "order" && name === call.function && name !== "create_order");
  const arg = (index: number) => call.arguments[index];
  const at = AT[kind];
  const checks: [part: string, same: boolean][] = [
    ["coins", call.typeArguments.length === 2 && sameCoin(call.typeArguments[0]!, request.allocateCoinType) && sameCoin(call.typeArguments[1]!, request.buyCoinType)],
    ["wallet", ownsKey(bytesOf(data, arg(at.key)), request.walletAddress)],
    ["recipient", addressOf(data, arg(at.recipient)) === normalizeSuiAddress((kind === "dca" && request.customRecipient) || request.walletAddress)],
    ["fee", withFee ? numberOf(data, arg(at.feeBps)) === BigInt(fee?.feeBps ?? 0) && addressOf(data, arg(at.feeRecipient)) === normalizeSuiAddress(fee?.feeRecipient ?? NOBODY) : !fee],
    ...(kind === "dca" ? dcaChecks((part) => numberOf(data, arg(AT.dca[part])), request) : []),
  ];
  return checks.find(([, same]) => !same)?.[0] ?? null;
}

type Simulated = Readonly<{
  balanceChanges: readonly Readonly<{ coinType: string; address: string; amount: string }>[];
  effects: Readonly<{ gasUsed: Readonly<{ computationCost: string; storageCost: string; storageRebate: string }> }>;
}>;

/**
 * What the simulated order takes from the wallet that it should not, or null when it takes exactly the amount asked
 * for, the network fee and no more SUI than its keeper's gas.
 */
export function spendDiffers({ balanceChanges, effects }: Simulated, { kind, request }: OrderToPlace): string | null {
  const { computationCost, storageCost, storageRebate } = effects.gasUsed;
  const wallet = normalizeSuiAddress(request.walletAddress);
  const mine = balanceChanges.filter(({ address }) => normalizeSuiAddress(address) === wallet);
  const spent = (coinType: string) => mine.reduce((sum, change) => (sameCoin(change.coinType, coinType) ? sum - BigInt(change.amount) : sum), 0n);
  const paysSui = sameCoin(request.allocateCoinType, SUI_TYPE);
  const keeper = spent(SUI_TYPE) - (BigInt(computationCost) + BigInt(storageCost) - BigInt(storageRebate)) - (paysSui ? request.allocateCoinAmount : 0n);
  if (!paysSui && spent(request.allocateCoinType) !== request.allocateCoinAmount) return "amount";
  if (keeper < 0n || keeper > KEEPER_GAS_ATOMS * BigInt(kind === "dca" ? request.tradesAmount : 1)) return paysSui ? "amount" : "keeper gas";
  return mine.some(({ coinType, amount }) => BigInt(amount) < 0n && !sameCoin(coinType, request.allocateCoinType) && !sameCoin(coinType, SUI_TYPE)) ? "coins" : null;
}

function dcaChecks(read: (part: "every" | "delay" | "perTrade" | "slippage" | "least" | "most" | "trades") => bigint | null, request: DcaOrderRequest): [string, boolean][] {
  return [
    ["interval", read("every") === BigInt(request.frequencyMs)],
    ["start", read("delay") === BigInt(request.delayTimeMs)],
    ["trade size", read("perTrade") === request.coinPerTradeAmount],
    ["slippage", read("slippage") === BigInt(request.maxAllowableSlippageBps)],
    ["price limit", read("least") === (request.strategy?.minPrice ?? 0n) && read("most") === (request.strategy?.maxPrice ?? U64_MAX)],
    ["trades", read("trades") === BigInt(request.tradesAmount)],
  ];
}

function pureOf(data: Data, argument: Argument | undefined): Uint8Array | null {
  const bytes = argument?.$kind === "Input" ? data.inputs[argument.Input]?.Pure?.bytes : undefined;
  return bytes ? fromBase64(bytes) : null;
}

/** An unsigned number of any width, as Move's integers are laid out: little end first. */
function numberOf(data: Data, argument: Argument | undefined): bigint | null {
  const bytes = pureOf(data, argument);
  return bytes && bytes.length <= 8 ? BigInt(`0x${toHex(bytes.toReversed())}`) : null;
}

function addressOf(data: Data, argument: Argument | undefined): string | null {
  const bytes = pureOf(data, argument);
  return bytes?.length === 32 ? `0x${toHex(bytes)}` : null;
}

function bytesOf(data: Data, argument: Argument | undefined): Uint8Array | null {
  const bytes = pureOf(data, argument);
  return bytes && Uint8Array.from(bcs.vector(bcs.u8()).parse(bytes));
}

/** A plain key (Ed25519, Secp256k1 or Secp256r1) must be the wallet's own. Other kinds, such as a Google sign-in's, are left to Aftermath. */
function ownsKey(key: Uint8Array | null, wallet: string): boolean {
  if (!key?.length) return false;
  return key[0]! > 2 || `0x${toHex(blake2b(key, { dkLen: 32 }))}` === normalizeSuiAddress(wallet);
}
