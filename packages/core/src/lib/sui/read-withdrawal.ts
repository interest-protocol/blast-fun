import { bcs } from "@mysten/sui/bcs";
import { fromBase64, normalizeStructTag, normalizeSuiAddress, toHex } from "@mysten/sui/utils";

import { readEnd } from "./read-end.ts";
import type { Withdrawal } from "./withdraw-transaction.ts";

type Program = NonNullable<NonNullable<ReturnType<typeof bcs.TransactionData.parse>["V1"]>["kind"]["ProgrammableTransaction"]>;
type Command = Program["commands"][number];
type Argument = Command extends infer Each ? Each extends { MoveCall: { arguments: (infer One)[] } } ? One : never : never;

const FRAMEWORK = normalizeSuiAddress("0x2");
/** The coin steps of `withdrawTransaction` beside its one send. */
const COIN_STEPS = new Set(["coin::value", "coin::redeem_funds", "coin::send_funds", "coin::destroy_zero", "coin::into_balance", "balance::redeem_funds"]);

/** One name for an earlier command's result, whether it is written `Result` or `NestedResult` 0. */
const resultOf = (argument: Argument | undefined): string | null =>
  argument?.$kind === "Result" ? `${argument.Result}.0` : argument?.$kind === "NestedResult" ? argument.NestedResult.join(".") : null;

const argumentsOf = (command: Command): readonly Argument[] => {
  if (command.MoveCall) return command.MoveCall.arguments;
  if (command.TransferObjects) return [...command.TransferObjects.objects, command.TransferObjects.address];
  if (command.SplitCoins) return [command.SplitCoins.coin, ...command.SplitCoins.amounts];
  if (command.MergeCoins) return [command.MergeCoins.destination, ...command.MergeCoins.sources];
  return [];
};

/** What each step of a program holds, in plain values. */
function reader({ commands, inputs }: Program) {
  const inputAt = (argument: Argument | undefined) => (argument?.$kind === "Input" ? inputs[argument.Input] : undefined);
  const pure = (argument: Argument | undefined, length: number): Uint8Array | null => {
    const text = inputAt(argument)?.Pure?.bytes;
    const value = text === undefined ? null : fromBase64(text);
    return value?.length === length ? value : null;
  };
  return {
    commands,
    inputAt,
    address: (argument: Argument | undefined): string | null => {
      const value = pure(argument, 32);
      return value && normalizeSuiAddress(toHex(value));
    },
    step: (command: Command | undefined): string | null => {
      const call = command?.MoveCall;
      return call && normalizeSuiAddress(call.package) === FRAMEWORK ? `${call.module}::${call.function}` : null;
    },
    timesUsed: (result: string) => commands.flatMap(argumentsOf).filter((argument) => resultOf(argument) === result).length,
    madeBy: (result: string) => commands[Number(result.split(".")[0])],
    splitAmount: (result: string): bigint | null => {
      const [command, at] = result.split(".").map(Number);
      const value = pure(commands[command!]?.SplitCoins?.amounts[at!], 8);
      return value && BigInt(bcs.u64().parse(value));
    },
  };
}
type Reader = ReturnType<typeof reader>;

/** The one send, when every other command only prepares coins or gives the rest back to the sender. */
function onlySend({ commands, step, address }: Reader, sender: string): Command | null {
  const sends = commands.filter((command) => command.TransferObjects || step(command) === "balance::send_funds");
  const prepares = (command: Command) => {
    const name = step(command);
    if (name === "coin::send_funds") return address(command.MoveCall!.arguments[1]) === normalizeSuiAddress(sender);
    return Boolean(command.SplitCoins || command.MergeCoins) || (name !== null && COIN_STEPS.has(name));
  };
  return sends.length === 1 && commands.every((command) => command === sends[0] || prepares(command)) ? sends[0]! : null;
}

function readCoinSend(program: Reader, { objects, address: to }: NonNullable<Command["TransferObjects"]>): Withdrawal | null {
  const recipient = program.address(to);
  const coin = objects.length === 1 ? resultOf(objects[0]) : null;
  if (recipient === null || coin === null) return null;
  const atoms = program.splitAmount(coin);
  const named = program.commands.filter((command) => program.step(command) === "coin::value" && resultOf(command.MoveCall!.arguments[0]) === coin);
  // Used for its type and for the send alone, so nothing was added to it or taken from it on the way.
  if (atoms === null || named.length !== 1 || program.timesUsed(coin) !== 2) return null;
  return { coinType: normalizeStructTag(named[0]!.MoveCall!.typeArguments[0]!), atoms, recipient };
}

/** What a balance holds: a split coin turned into one, or money taken from the sender's address balance. */
function balanceAtoms(program: Reader, source: Command | undefined): bigint | null {
  const from = source?.MoveCall?.arguments[0];
  if (program.step(source) === "coin::into_balance") {
    const coin = resultOf(from);
    return coin !== null && program.timesUsed(coin) === 1 ? program.splitAmount(coin) : null;
  }
  const taken = program.step(source) === "balance::redeem_funds" ? program.inputAt(from)?.FundsWithdrawal : undefined;
  return taken?.withdrawFrom.Sender ? BigInt(taken.reservation.MaxAmountU64) : null;
}

function readBalanceSend(program: Reader, { typeArguments, arguments: [balance, to] }: NonNullable<Command["MoveCall"]>): Withdrawal | null {
  const recipient = program.address(to);
  const sent = resultOf(balance);
  if (recipient === null || sent === null || program.timesUsed(sent) !== 1) return null;
  const atoms = balanceAtoms(program, program.madeBy(sent));
  return atoms === null ? null : { coinType: normalizeStructTag(typeArguments[0]!), atoms, recipient };
}

/**
 * The withdrawal that a transaction's bytes make: what `withdrawTransaction`
 * was asked for. Null unless they send one coin, once, to one address and
 * give the rest back to the sender. `endMs`: the time their own last calls
 * stop them at (`readEnd`), null without one.
 */
export function readWithdrawal(bytes: Uint8Array): (Withdrawal & Readonly<{ endMs: number | null }>) | null {
  const data = bcs.TransactionData.parse(bytes).V1;
  if (!data?.kind.ProgrammableTransaction) return null;
  const end = readEnd(data.kind.ProgrammableTransaction);
  const program = reader(end?.rest ?? data.kind.ProgrammableTransaction);
  const send = onlySend(program, data.sender);
  if (!send) return null;
  const made = send.TransferObjects ? readCoinSend(program, send.TransferObjects) : readBalanceSend(program, send.MoveCall!);
  return made && { ...made, endMs: end?.endMs ?? null };
}
