import { blake2b } from "@noble/hashes/blake2.js";
import { bcs } from "@mysten/sui/bcs";
import type { Transaction } from "@mysten/sui/transactions";
import { fromBase64, normalizeSuiAddress, toHex } from "@mysten/sui/utils";

import { KEEPER_GAS_ATOMS, ORDER_CALLS, sameCoin, SUI_TYPE, unexpectedCommand, type DcaOrderRequest, type LimitOrderRequest } from "./aftermath-orders.ts";
import { GAS_ALLOWANCE } from "./pay-swap.ts";

export type OrderToPlace = Readonly<{ kind: "limit"; request: LimitOrderRequest } | { kind: "dca"; request: DcaOrderRequest }>;

type Data = ReturnType<Transaction["getData"]>;
type Argument = NonNullable<Data["commands"][number]["MoveCall"]>["arguments"][number];

/** Where Aftermath's pinned order calls take what we check, read from transactions it built on 27 Dec 2026. */
const AT = {
  limit: { gas: 3, key: 4, recipient: 5, feeBps: 7, feeRecipient: 8 },
  dca: { gas: 3, key: 5, recipient: 6, every: 7, delay: 8, perTrade: 9, slippage: 10, least: 11, most: 12, trades: 13, feeBps: 14, feeRecipient: 15 },
} as const;
const NOBODY = normalizeSuiAddress("0x0");
const U64_MAX = 2n ** 64n - 1n;

/**
 * The first part of an order's transaction that is not what we asked Aftermath for, or null when all of it is. A limit
 * order's price, stop loss and expiry travel as a hash only Aftermath can open, so those are not in here to compare.
 * Nor is the amount: a coin can go in whole, so what leaves the wallet is `spendDiffers`'s to say.
 * `signature`: the wallet's own under Aftermath's terms, whose first byte is the kind of key it has.
 */
export function orderDiffers(transaction: Transaction, order: OrderToPlace, signature: string): string | null {
  const { kind, request } = order;
  const data = transaction.getData();
  const unexpected = unexpectedCommand(kind, data.commands);
  if (unexpected) return unexpected;
  if (!data.inputs.every(expectedInput)) return "objects";
  const calls = data.commands.flatMap(({ MoveCall: call }) => (call?.module === "order" ? [call] : []));
  const call = calls[0];
  if (!call || calls.length > 1) return "one order";
  const fee = request.integratorFee;
  const withFee = ORDER_CALLS[kind].some(({ module, function: name }) => module === "order" && name === call.function && name !== "create_order");
  const arg = (index: number) => call.arguments[index];
  const gas = keeperGas(transaction, kind);
  const at = AT[kind];
  const checks: [part: string, same: boolean][] = [
    ["coins", call.typeArguments.length === 2 && sameCoin(call.typeArguments[0]!, request.allocateCoinType) && sameCoin(call.typeArguments[1]!, request.buyCoinType)],
    ["wallet", ownsKey(bytesOf(data, arg(at.key)), request.walletAddress, fromBase64(signature)[0])],
    // Paid in SUI, the amount and this gas leave the wallet as one sum, so this part is read by itself.
    ["keeper gas", gas !== null && gas <= mostKeeperGas(order)],
    ["recipient", addressOf(data, arg(at.recipient)) === normalizeSuiAddress((kind === "dca" && request.customRecipient) || request.walletAddress)],
    ["fee", withFee ? numberOf(data, arg(at.feeBps)) === BigInt(fee?.feeBps ?? 0) && addressOf(data, arg(at.feeRecipient)) === normalizeSuiAddress(fee?.feeRecipient ?? NOBODY) : !fee],
    ...(kind === "dca" ? dcaChecks((part) => numberOf(data, arg(AT.dca[part])), request) : []),
  ];
  return checks.find(([, same]) => !same)?.[0] ?? null;
}

/**
 * What an order may be made of: plain values, the wallet's own objects and balance, and shared objects it only reads,
 * as its call does Aftermath's configs and Sui's clock. One it could write to might be a coin of someone else's.
 */
function expectedInput({ Pure, Object: object, FundsWithdrawal }: Data["inputs"][number]): boolean {
  if (object?.SharedObject) return !object.SharedObject.mutable && !object.SharedObject.mutability;
  return Boolean(Pure || object?.ImmOrOwnedObject || FundsWithdrawal?.withdrawFrom.$kind === "Sender");
}

type Simulated = Readonly<{
  balanceChanges: readonly Readonly<{ coinType: string; address: string; amount: string }>[];
  effects: Readonly<{ gasUsed: Readonly<{ computationCost: string; storageCost: string; storageRebate: string }> }>;
}>;

/**
 * What the simulated order takes from the wallet that it should not, or null when it takes exactly the amount asked
 * for, the network fee and its keeper's gas.
 */
export function spendDiffers(transaction: Transaction, { balanceChanges, effects }: Simulated, { kind, request }: OrderToPlace): string | null {
  const { computationCost, storageCost, storageRebate } = effects.gasUsed;
  const network = BigInt(computationCost) + BigInt(storageCost) - BigInt(storageRebate);
  if (network > GAS_ALLOWANCE) return "network fee";
  const wallet = normalizeSuiAddress(request.walletAddress);
  const mine = balanceChanges.filter(({ address }) => normalizeSuiAddress(address) === wallet);
  const spent = (coinType: string) => mine.reduce((sum, change) => (sameCoin(change.coinType, coinType) ? sum - BigInt(change.amount) : sum), 0n);
  const paysSui = sameCoin(request.allocateCoinType, SUI_TYPE);
  const keeper = spent(SUI_TYPE) - network - (paysSui ? request.allocateCoinAmount : 0n);
  if (!paysSui && spent(request.allocateCoinType) !== request.allocateCoinAmount) return "amount";
  if (keeper !== keeperGas(transaction, kind)) return paysSui ? "amount" : "keeper gas";
  return mine.some(({ coinType, amount }) => BigInt(amount) < 0n && !sameCoin(coinType, request.allocateCoinType) && !sameCoin(coinType, SUI_TYPE)) ? "coins" : null;
}

/** The SUI the order call takes for its keeper; null when the transaction does not say. */
function keeperGas(transaction: Transaction, kind: OrderToPlace["kind"]): bigint | null {
  const data = transaction.getData();
  return splitAmount(data, data.commands.find(({ MoveCall: call }) => call?.module === "order")?.MoveCall?.arguments[AT[kind].gas]);
}

const mostKeeperGas = ({ kind, request }: OrderToPlace) => KEEPER_GAS_ATOMS * BigInt(kind === "dca" ? request.tradesAmount : 1);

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

/** The command an argument comes out of, and which of its results it is. */
function resultOf(argument: Argument | undefined): readonly [command: number, part: number] | null {
  if (argument?.$kind === "Result") return [argument.Result, 0];
  return argument?.$kind === "NestedResult" ? argument.NestedResult : null;
}

/** What a coin argument holds, where the transaction itself says so: split off to an amount, or withdrawn from the wallet's own balance, with nothing merged into it after. */
function splitAmount(data: Data, argument: Argument | undefined): bigint | null {
  const made = resultOf(argument);
  if (!made) return null;
  const [index, part] = made;
  const command = data.commands[index];
  const toppedUp = data.commands.some(({ MergeCoins: merge }) => {
    const into = resultOf(merge?.destination);
    return into?.[0] === index && into[1] === part;
  });
  if (toppedUp) return null;
  if (command?.SplitCoins) return numberOf(data, command.SplitCoins.amounts[part]);
  const withdrawn = command?.MoveCall?.arguments[0];
  const input = withdrawn?.$kind === "Input" ? data.inputs[withdrawn.Input]?.FundsWithdrawal : undefined;
  return input?.withdrawFrom.$kind === "Sender" ? BigInt(input.reservation.MaxAmountU64) : null;
}

/** The last kind of plain key: Ed25519, Secp256k1 and Secp256r1 are 0 to 2. */
const PLAIN = 2;

/** A wallet that signs with a plain key (`kind`) has its own in the order. Which key another wallet has, such as a Google sign-in's, is left to Aftermath, as long as it is not a plain one. */
function ownsKey(key: Uint8Array | null, wallet: string, kind = PLAIN): boolean {
  if (!key?.length) return false;
  return kind > PLAIN ? key[0]! > PLAIN : `0x${toHex(blake2b(key, { dkLen: 32 }))}` === normalizeSuiAddress(wallet);
}
