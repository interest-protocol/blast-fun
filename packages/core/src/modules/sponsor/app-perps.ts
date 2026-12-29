import { bcs } from "@mysten/sui/bcs";
import { fromBase64, normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";

import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";

import { APP_CONTRACTS, perpsTypeOf, type AppContracts, type AppContractsRefusal } from "./app-contracts.ts";
import { argumentKind } from "./argument-kinds.ts";
import type { SponsorTransactionKind } from "./policy.ts";

/**
 * What Blast's gas pays for in perps: only the calls of the app's own list, with their fixed objects, and Blast's gas coin
 * only for the deposit of one stop. The phone checks the amounts too, because only it knows what the person saw.
 */
type Program = NonNullable<SponsorTransactionKind["ProgrammableTransaction"]>;
type Command = Program["commands"][number];
type Argument = NonNullable<Command["MoveCall"]>["arguments"][number];
type Perps = NonNullable<AppContracts["sui"]["perps"]>[number];
type ListedCall = Perps["calls"][number];

export type AppPerpDecision = Readonly<{ allowed: true; /** It takes a stop's deposit from Blast. */ newStop: boolean }> | Readonly<{ allowed: false; code: AppContractsRefusal; reason: string }>;

/** What Aftermath wants in a stop's ticket. It comes back to Blast when one of our transactions cancels the ticket. */
const TICKET_MIST = 1_000_000n;
const MOST_U128 = (1n << 128n) - 1n;
const WHOLE_BPS = 10_000n;

/** Where the person's dollars go into a venue. */
const DEPOSITS: ReadonlySet<string> = new Set(["account::deposit_collateral", "exchange::deposit"]);

const functionOf = ({ target }: Pick<ListedCall, "target">) => target.slice(target.indexOf("::") + 2);
const targetOf = ({ package: id, module, function: name }: NonNullable<Command["MoveCall"]>) => `${normalizeSuiAddress(id)}::${module}::${name}`;
/** The commands whose result this argument is. */
const from = (argument: Argument | undefined): number | null => (argument?.$kind === "Result" ? argument.Result : argument?.$kind === "NestedResult" ? argument.NestedResult[0] : null);

class Refused extends Error {}
function must(holds: boolean, reason: string): asserts holds {
  if (!holds) throw new Refused(reason);
}

export function evaluateAppPerp(
  { kind, sender, contractsVersion, venue, pays, executor }: Readonly<{
    kind: SponsorTransactionKind; sender: string; contractsVersion: number; venue: Perps["venue"];
    /** USDC atoms that may leave the wallet. */
    pays: bigint;
    /** The one address that may run a stop, or null while there is none. */
    executor: string | null;
  }>,
  lists = APP_CONTRACTS,
): AppPerpDecision {
  const program = kind.ProgrammableTransaction;
  const refuse = (code: AppContractsRefusal, reason: string): AppPerpDecision => ({ allowed: false, code, reason });
  if (!program) return refuse("no_route", "not a transaction of calls");
  const targets = program.commands.flatMap(({ MoveCall: call }) => (call ? [targetOf(call)] : []));
  const perpsOf = (list: AppContracts | undefined) => list?.sui.perps?.find((each) => each.venue === venue);
  const knows = (list: AppContracts | undefined) => {
    const known = new Set(perpsOf(list)?.calls.map(({ target }) => target));
    return targets.length > 0 && targets.every((target) => known.has(target));
  };
  const perps = perpsOf(lists.get(contractsVersion));
  if (!perps || !knows(lists.get(contractsVersion))) {
    const newer = [...lists.values()].some((list) => list.contracts_version > contractsVersion && knows(list));
    return refuse(newer ? "app_update_needed" : "no_route", "a call that the app doesn't know");
  }
  try {
    return { allowed: true, newStop: checkProgram(program, perps, { sender: normalizeSuiAddress(sender), pays, executor }) };
  } catch (error) {
    if (error instanceof Refused) return refuse("no_route", error.message);
    throw error;
  }
}

type Arguments = Readonly<Record<string, Argument | undefined>>;
/** One of the venue's own calls, with its arguments by name. */
type ReadCall = Readonly<{ at: number; name: string; of: Arguments }>;
type Terms = Readonly<{ sender: string; pays: bigint; executor: string | null }>;
type Reader = ReturnType<typeof readerOf>;

function readerOf({ inputs }: Program, sender: string) {
  const pure = (argument: Argument | undefined) => {
    const input = argument?.$kind === "Input" ? inputs[argument.Input] : undefined;
    must(input?.Pure !== undefined, "an amount or address that is not written out");
    return fromBase64(input.Pure!.bytes);
  };
  return {
    pure,
    u64: (argument: Argument | undefined) => BigInt(bcs.u64().parse(pure(argument))),
    own: (argument: Argument | undefined, what: string) => must(bcs.Address.parse(pure(argument)) === sender, `${what} goes to somebody else`),
    shared: (argument: Argument | undefined) => {
      const shared = argument?.$kind === "Input" ? inputs[argument.Input]?.Object?.SharedObject : undefined;
      return shared ? { id: normalizeSuiAddress(shared.objectId), mutable: shared.mutable } : null;
    },
  };
}

function checkProgram(program: Program, perps: Perps, terms: Terms): boolean {
  const reader = readerOf(program, terms.sender);
  const listed = new Map(perps.calls.map((call) => [call.target, call]));
  const calls = program.commands.map(({ MoveCall: call }, at) => (call ? readCall(call, at, listed.get(targetOf(call))!, { perps, program, reader }) : null));
  checkMarkets(calls, perps, reader);
  for (const call of calls) if (call) checkCall(call, calls, terms.executor, reader);
  checkFee(calls, perps.blast_fee, reader);
  const newStop = checkGas(program, calls, reader);
  checkWallet(program, terms.pays);
  checkPaid(program, calls, terms.pays, reader);
  return newStop;
}

/** The call as the list has it: its types, its fixed objects, and what must be empty. */
function readCall(call: NonNullable<Command["MoveCall"]>, at: number, rule: ListedCall, { perps, program, reader }: Readonly<{ perps: Perps; program: Program; reader: Reader }>): ReadCall {
  const name = functionOf(rule);
  must(call.arguments.length === rule.arguments.length, `${name} with another number of arguments`);
  const types = rule.type_arguments.map((type) => perpsTypeOf(perps, type));
  must(call.typeArguments.length === types.length && call.typeArguments.every((type, index) => sameType(type, types[index]!)), `${name} with another type`);
  for (const [index, wants] of rule.arguments.entries()) {
    const argument = call.arguments[index]!;
    must(wants.kinds.includes(argumentKind(program.inputs, argument)), `${name}: ${wants.name} is another kind`);
    const shared = reader.shared(argument);
    must(!wants.object || shared?.id === normalizeSuiAddress(wants.object), `${name}: another ${wants.name}`);
    must(wants.mutable !== false || !shared?.mutable, `${name}: ${wants.name} may not change`);
    must(!wants.none || Buffer.from(reader.pure(argument)).equals(Buffer.from([0])), `${name}: ${wants.name} must be empty`);
  }
  return { at, name, of: Object.fromEntries(rule.arguments.map(({ name: argument }, index) => [argument, call.arguments[index]!])) };
}

/** Listed markets only, each with its own price. */
function checkMarkets(calls: ReadonlyArray<ReadCall | null>, perps: Perps, { shared }: Reader): void {
  const prices = new Map(perps.markets.map(({ market, price }) => [market, price]));
  const used = new Set<string>();
  for (const { of } of calls.filter((call) => call !== null)) {
    const market = shared(of.market);
    must(!market || prices.has(market.id), "a market that the app doesn't list");
    if (market) used.add(market.id);
    if (of.coin_price) {
      const price = shared(of.coin_price)?.id;
      must(price !== undefined && [...used].some((id) => prices.get(id) === price), "the price of another market");
    }
  }
  // Parchment asks for the fee of one market and trades in it.
  must(perps.venue !== "parchment" || used.size <= 1, "two markets");
}

/** Whom it is for, and what a person never agreed to. */
function checkCall({ name, of }: ReadCall, calls: ReadonlyArray<ReadCall | null>, executor: string | null, { pure, u64, own }: Reader): void {
  const madeBy = (argument: Argument | undefined, maker: string) => calls[from(argument) ?? -1]?.name === maker;
  if (of.to) own(of.to, "money");
  if (of.extra_fee_coin) must(madeBy(of.extra_fee_coin, "coin::zero"), "an extra fee");
  switch (name) {
    case "party::single_owner": return own(of.owner, "the account's key");
    case "transfer::public_party_transfer": return must(madeBy(of.party, "party::single_owner"), "the account's key goes to somebody else");
    case "order::request_open": {
      const long = bcs.bool().parse(pure(of.is_long));
      must(u64(of.least_win_part_bps) === WHOLE_BPS, "a win that counts only in part");
      return must(BigInt(bcs.u128().parse(pure(of.price_limit))) === (long ? MOST_U128 : 1n), "another price limit");
    }
    case "stop_orders::create_stop_order_ticket": {
      const runs = bcs.vector(bcs.Address).parse(pure(of.executors));
      must(executor !== null && runs.length === 1 && runs[0] === normalizeSuiAddress(executor), "a stop that somebody else may run");
      return must(u64(of.type) === 0n, "a stop that can open a position");
    }
  }
}

/** Blast's fee goes to Blast's own number, and neither it nor what the person allows is above the list's. */
function checkFee(calls: ReadonlyArray<ReadCall | null>, { partner, most }: Perps["blast_fee"], { pure }: Reader): void {
  const toBlast = (number: number) => must(partner !== null && number === partner, "a fee for somebody else");
  const upTo = (fee: number) => must(fee >= 1 && fee <= most, "another fee");
  const made = (argument: Argument | undefined) => calls[from(argument) ?? -1]?.name ?? "";
  let allowed = 0;
  for (const { name, of } of calls.filter((call) => call !== null)) {
    if (name === "account::add_integrator_config" || name === "builder::approve_builder") {
      allowed += 1;
      toBlast(bcs.u32().parse(pure(of.partner)));
      upTo((name === "builder::approve_builder" ? bcs.u16() : bcs.u32()).parse(pure(of.most_fee)));
    } else if (name === "account::create_integrator_info") {
      toBlast(bcs.u32().parse(pure(of.partner)));
      upTo(bcs.u32().parse(pure(of.fee)));
    } else if (name === "clearing_house::start_session") {
      must(["option::none", "account::create_integrator_info"].includes(made(of.fee)), "a fee from elsewhere");
    } else if (name === "order::request_open") {
      const builder = bcs.option(bcs.u32()).parse(pure(of.builder));
      if (builder !== null) toBlast(builder);
    }
  }
  must(allowed <= 1, "a fee allowed twice");
}

/** Blast's gas coin: one ticket's deposit leaves it, and a cancelled ticket's comes back. */
function checkGas({ commands }: Program, calls: ReadonlyArray<ReadCall | null>, { u64, own }: Reader): boolean {
  const usesGas = (argument: Argument | undefined) => argument?.$kind === "GasCoin";
  const deposits = commands.flatMap((command, at) => (usesGas(command.SplitCoins?.coin) ? [at] : []));
  const isDeposit = (argument: Argument | undefined) => deposits.includes(from(argument) ?? -1);
  const isBack = (argument: Argument) => calls[from(argument) ?? -1]?.name === "stop_orders::cancel";
  must(deposits.length <= 1, "more than one deposit from Blast");
  /** Commands whose coin is Blast's and has gone where it belongs. */
  const placed = new Set<number>();

  function checkArgument(call: string, name: string, argument: Argument | undefined): void {
    must(!usesGas(argument), "Blast's gas coin in a call");
    if (!isDeposit(argument)) return;
    must(call === "stop_orders::create_stop_order_ticket" && name === "sui", "Blast's deposit is not for a stop");
    placed.add(from(argument)!);
  }
  function checkCommand(command: Command, call: ReadCall | null): void {
    if (call) for (const [name, argument] of Object.entries(call.of)) checkArgument(call.name, name, argument);
    else if (command.SplitCoins) {
      const { coin, amounts } = command.SplitCoins;
      must(!isDeposit(coin), "Blast's deposit is split");
      must(!usesGas(coin) || (amounts.length === 1 && u64(amounts[0]) === TICKET_MIST), "another deposit from Blast");
    } else if (command.MergeCoins) {
      const { destination, sources } = command.MergeCoins;
      must(![destination, ...sources].some(isDeposit) && !sources.some(usesGas), "Blast's money goes into another coin");
      must(sources.every((source) => isBack(source) === usesGas(destination)), "a ticket's deposit goes to another coin");
      if (usesGas(destination)) for (const source of sources) placed.add(from(source)!);
    } else if (command.TransferObjects) {
      const { objects, address } = command.TransferObjects;
      own(address, "something");
      must(!objects.some((object) => usesGas(object) || isDeposit(object) || isBack(object)), "Blast's money goes to the person");
    } else must(false, "a command that perps don't need");
  }
  for (const [at, command] of commands.entries()) checkCommand(command, calls[at]!);
  const cancelled = calls.flatMap((call) => (call?.name === "stop_orders::cancel" ? [call.at] : []));
  must([...deposits, ...cancelled].every((at) => placed.has(at)), "Blast's deposit has no place");
  return deposits.length > 0;
}

/** From the wallet's balance: USDC, and no more than what was shown. */
function checkWallet({ inputs }: Program, pays: bigint): void {
  const taken = inputs.reduce((sum, { FundsWithdrawal: withdrawal }) => {
    if (!withdrawal) return sum;
    const amount = withdrawal.reservation?.MaxAmountU64;
    must(amount !== undefined && withdrawal.withdrawFrom?.$kind === "Sender" && sameType(withdrawal.typeArg?.Balance ?? "", USDC_COIN_TYPE), "another withdrawal from the wallet");
    return sum + BigInt(amount);
  }, 0n);
  must(taken <= pays, "more than what was shown");
}

/** What a venue is given, from the wallet's balance or from its coins: written out amounts, and together no more than what was shown. */
function checkPaid({ commands }: Program, calls: ReadonlyArray<ReadCall | null>, pays: bigint, { u64 }: Reader): void {
  const placeOf = (argument: Argument | undefined) => (argument?.$kind === "NestedResult" ? argument.NestedResult.join() : argument?.$kind === "Result" ? `${argument.Result},0` : null);
  const grown = new Set(commands.flatMap(({ MergeCoins: merge }) => (merge ? [placeOf(merge.destination)] : [])));
  const paid = calls.reduce((sum, call) => {
    if (call === null || !DEPOSITS.has(call.name)) return sum;
    const { money } = call.of;
    const split = commands[from(money) ?? -1]?.SplitCoins;
    must(split !== undefined && split.coin.$kind !== "GasCoin" && !grown.has(placeOf(money)), "a deposit without its amount");
    return sum + u64(split.amounts[money?.$kind === "NestedResult" ? money.NestedResult[1] : 0]);
  }, 0n);
  must(paid <= pays, "more than what was shown");
}

function sameType(one: string, other: string): boolean {
  const plain = (type: string) => (type.includes("::") ? normalizeStructTag(type) : type);
  try {
    return plain(one) === plain(other);
  } catch {
    return false;
  }
}
