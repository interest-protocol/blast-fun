import { bcs } from "@mysten/sui/bcs";
import { fromBase64, normalizeSuiAddress, toHex } from "@mysten/sui/utils";

import type { SponsorArgumentKind } from "./argument-kinds.ts";
import first from "./app-contracts/1.json" with { type: "json" };
import second from "./app-contracts/2.json" with { type: "json" };
import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { blastTradeFeeAtoms } from "@blast/core/lib/blast-trade-fee.ts";
import { SWAP_CONTEXT } from "./cetus-router.ts";
import { evaluateTradePolicy, isAftermathDaoSwap, type SponsorDerivedCall, type SponsorPolicyDecision, type SponsorTransactionKind } from "./policy.ts";

/**
 * The contracts an iPhone app knows. Each app version ships one numbered file and refuses to sign anything else, so the
 * server builds an app's trades only from the file the app names (`contracts_version`). A published file never changes:
 * a new or upgraded package gets the next number, reaches this server first, then an app release.
 */
type AppCall = Readonly<{
  target: string;
  type_arguments: number;
  arguments: readonly Readonly<{ name: string; kinds: readonly string[]; object?: string; address?: string; /** The version the object became shared at. */ shared_since?: number; /** Always an empty option. */ none?: boolean }>[];
}>;
export type AppPad = "popular" | "suipump";

/** One contract with curves. A newer package is its upgrade when it has the same `original_package` and `upgrade_cap` names it. */
type PadContract = Readonly<{
  package: string;
  module: string;
  original_package: string;
  upgrade_cap: string;
  /** The curve object's type: the package that first defined it, its name, and whether it names the coin it takes. */
  curve: Readonly<{ defined_in: string; name: string; names_quote: boolean; /** The curve's own `version` numbers that we read. */ versions?: readonly string[] }>;
}>;

/** One perps exchange. Its calls name their exact types (`perpsTypeOf`), so the phone and the sponsor's check compare those too. */
type AppPerps = Readonly<{
  venue: "aftermath" | "parchment";
  /** The commands beside the calls. */
  other_commands: readonly string[];
  shared_objects: Readonly<Partial<Record<string, Readonly<{ object: string; initial_shared_version: number; storage_id?: number }>>>>;
  /** The contracts' own types, by the name the calls use. USDC is not here: `usdc` is the app's and the server's one USDC. */
  types?: Readonly<Partial<Record<string, Readonly<{ defined_in: string; name: string; parameters?: readonly string[] }>>>>;
  /** A market's price object is derived from `parent` with a `key_type` key that holds its u32 `base_storage_id`. */
  price_object?: Readonly<{ parent: string; key_type: string }>;
  calls: readonly Readonly<{
    target: string;
    /** Names from `types`, `usdc`, or one of Move's own types. */
    type_arguments: readonly string[];
    arguments: readonly Readonly<{ name: string; kinds: readonly string[]; object?: string; mutable?: boolean; /** Always an empty option. */ none?: boolean }>[];
  }>[];
  markets: readonly Readonly<{ symbol: string; market: string; market_start: string; price?: string; price_start?: string; base_storage_id?: number }>[];
}>;

export type AppContracts = Readonly<{
  contracts_version: number;
  sui: Readonly<{
    /** Jose, 2026-12-27: in the app, a trade on a Blast curve carries no Blast fee, its USDC and SUI swap included. */
    blast_fee: Readonly<{ parts_per_million: number; launch_parts_per_million: number; receiver: string }>;
    trade: readonly AppCall[];
    /** The last three calls of every trade: past the time they name, Sui aborts all of it (`end-time.ts`). */
    trade_end: readonly AppCall[];
    withdraw: readonly AppCall[];
    withdraw_usdc: readonly AppCall[];
    /**
     * Buying and selling on another launchpad's curve, beside `trade`. It carries the full Blast fee: in the swap context, or,
     * for a curve that takes USDC and so needs no swap, as one split coin to the receiver.
     */
    launchpads?: readonly Readonly<{ pad: AppPad; contracts: readonly PadContract[]; trade: readonly AppCall[] }>[];
    /** Perps, apart from `trade`: a spot trade never uses these calls. */
    perps?: readonly AppPerps[];
  }>;
}>;

export const APP_CONTRACTS: ReadonlyMap<number, AppContracts> = new Map([first, second as AppContracts].map((list) => [list.contracts_version, list]));
/** The full type behind a name in a perps call. */
export function perpsTypeOf({ types }: Pick<AppPerps, "types">, name: string): string {
  if (name === "usdc") return USDC_COIN_TYPE;
  const type = types?.[name];
  if (!type) {
    if (name !== "u256") throw new Error(`The perps list names no type ${name}.`);
    return name;
  }
  const parameters = type.parameters?.map((parameter) => perpsTypeOf({ types }, parameter)) ?? [];
  return `${type.defined_in}::${type.name}${parameters.length ? `<${parameters.join(", ")}>` : ""}`;
}

export const newestAppContracts = (): AppContracts => [...APP_CONTRACTS.values()].at(-1)!;

/** `no_route`: no app can sign it. `app_update_needed`: a newer app can. */
export type AppContractsRefusal = "no_route" | "app_update_needed";

const packageOf = (target: string) => normalizeSuiAddress(target.split("::")[0]!);

function refusal(version: number, knows: (contracts: AppContracts) => boolean, lists: typeof APP_CONTRACTS): AppContractsRefusal | null {
  const own = lists.get(version);
  if (own && knows(own)) return null;
  return [...lists.values()].some((newer) => newer.contracts_version > version && knows(newer)) ? "app_update_needed" : "no_route";
}

/** Why a priced route is of no use to an app with this file; null when the app knows every package in it. */
export function appRouteRefusal(
  route: Readonly<{ aggregatorPackage: string; paths: readonly Readonly<{ publishedAt: string }>[] }>,
  version: number,
  lists = APP_CONTRACTS,
): AppContractsRefusal | null {
  const packages = [route.aggregatorPackage, ...route.paths.map((path) => path.publishedAt)].map((id) => normalizeSuiAddress(id));
  return refusal(version, ({ sui }) => {
    const known = new Set(sui.trade.map((call) => packageOf(call.target)));
    return packages.every((id) => known.has(id));
  }, lists);
}

const padCalls = ({ sui }: AppContracts) => sui.launchpads?.flatMap(({ trade }) => trade) ?? [];

/** A launchpad's newer version of a listed package. Whoever names it has seen on Sui that it is an upgrade of that one. */
export type NewerPackage = Readonly<{ listed: string; used: string }>;

/** The list with the launchpad calls of the listed package at the newer one. Nothing else in it can move. */
function atNewer(contracts: AppContracts, newer: NewerPackage | null): AppContracts {
  const { launchpads } = contracts.sui;
  if (!newer || !launchpads?.some((launchpad) => launchpad.contracts.some((contract) => contract.package === newer.listed))) return contracts;
  const listed = `${newer.listed}::`;
  const move = (call: AppCall) => (call.target.startsWith(listed) ? { ...call, target: `${newer.used}::${call.target.slice(listed.length)}` } : call);
  return { ...contracts, sui: { ...contracts.sui, launchpads: launchpads.map((launchpad) => ({ ...launchpad, trade: launchpad.trade.map(move) })) } };
}

/** Why an app with this file can't trade on that launchpad's contract (`package::module`); null when it can. */
export function appPadRefusal(contract: string, version: number, lists = APP_CONTRACTS): AppContractsRefusal | null {
  return refusal(version, (contracts) => ["buy", "sell"].every((name) => padCalls(contracts).some((call) => call.target === `${contract}::${name}`)), lists);
}

const LAUNCH_MODULE = "launch";

function curveCalls(calls: readonly AppCall[]): ReadonlyMap<string, SponsorDerivedCall> {
  return new Map(calls.map((call) => [call.target, {
    target: call.target,
    argumentCount: call.arguments.length,
    typeArgumentCount: call.type_arguments,
    argumentKinds: call.arguments.map(({ kinds }) => kinds as readonly SponsorArgumentKind[]),
    recipientArguments: [],
    fixedArguments: [],
    sharedObjects: call.arguments.flatMap(({ kinds, object }, position) => (kinds.includes("shared") ? [{ position, objectId: object ?? null }] : [])),
  }]));
}

type Kind = NonNullable<SponsorTransactionKind["ProgrammableTransaction"]>;

const pureBytes = ({ inputs }: Kind, argument: Readonly<{ $kind: string; Input?: number }> | undefined): Uint8Array | null => {
  const pure = argument?.Input === undefined ? undefined : inputs[argument.Input]?.Pure;
  return pure ? fromBase64(pure.bytes) : null;
};
const u64 = (bytes: Uint8Array | null): bigint | null => (bytes?.length === 8 ? BigInt(bcs.u64().parse(bytes)) : null);

/** What another launchpad's trade must hold beside the policy: one call, no referral, and the exact fee where no swap takes it. */
function padTradeFault(kind: Kind, calls: readonly AppCall[], fee: AppContracts["sui"]["blast_fee"], swaps: boolean): string | null {
  const listed = new Map(calls.map((call) => [call.target, call]));
  const trades = kind.commands.flatMap(({ MoveCall: call }) => {
    const known = call && listed.get(`${normalizeSuiAddress(call.package)}::${call.module}::${call.function}`);
    return known && packageOf(known.target) !== packageOf("0x2") ? [{ known, given: call.arguments }] : [];
  });
  const [trade] = trades;
  if (!trade || trades.length > 1) return `${trades.length} trades on another launchpad`;
  const argument = (name: string) => trade.given[trade.known.arguments.findIndex((entry) => entry.name === name)];
  const referral = pureBytes(kind, argument("referral"));
  if (referral?.length !== 1 || referral[0] !== 0) return "a referral";
  if (swaps) return null;

  const paid = kind.commands.flatMap(({ TransferObjects: transfer }) => {
    const to = pureBytes(kind, transfer?.address);
    if (!transfer || !to || normalizeSuiAddress(toHex(to)) !== normalizeSuiAddress(fee.receiver)) return [];
    return transfer.objects.map((object) => {
      const [command, at] = object.$kind === "NestedResult" ? object.NestedResult : [object.$kind === "Result" ? object.Result : -1, 0];
      return u64(pureBytes(kind, kind.commands[command]?.SplitCoins?.amounts[at]));
    });
  });
  const [taken = 0n] = paid;
  const amount = u64(pureBytes(kind, argument("amount")));
  const least = u64(pureBytes(kind, argument("least_out")));
  // A buy's fee is of the whole payment, a sale's of the least the curve gives: the two amounts the transaction itself names.
  const base = trade.known.target.endsWith("::buy") ? amount !== null && taken !== null ? amount + taken : null : least;
  if (paid.length > 1 || taken === null || base === null) return "a fee that is not one split coin";
  const due = blastTradeFeeAtoms(base, { ppm: fee.parts_per_million, bps: fee.parts_per_million / 100 });
  return taken === due ? null : `a fee of ${taken}, not ${due}`;
}

const targetOf = (command: Kind["commands"][number] | undefined) => {
  const call = command?.MoveCall;
  return call ? `${normalizeSuiAddress(call.package)}::${call.module}::${call.function}` : null;
};

/**
 * Until when Sui lets a transaction run, and the program without the three calls that say so. Null unless exactly the
 * listed three stand last, once, each fed by the one before.
 */
export function tradeEnd(kind: SponsorTransactionKind, contractsVersion: number, lists = APP_CONTRACTS): Readonly<{ endMs: number; rest: Kind }> | null {
  const program = kind.ProgrammableTransaction;
  const listed = lists.get(contractsVersion)?.sui.trade_end.map(({ target }) => target);
  if (!program || !listed || program.commands.length <= listed.length) return null;
  const first = program.commands.length - listed.length;
  const [commands, last] = [program.commands.slice(0, first), program.commands.slice(first)];
  const [now, left, some] = last.map((command) => command.MoveCall);
  const once = last.every((command, at) => targetOf(command) === listed[at]) && !commands.some((command) => listed.includes(targetOf(command) ?? ""));
  if (!once || !now || !left || !some) return null;

  const [clock, end] = [now.arguments[0], left.arguments[0]].map((argument) => (argument?.$kind === "Input" ? program.inputs[argument.Input] : undefined));
  const time = clock?.Object?.SharedObject;
  const endBytes = end?.Pure ? fromBase64(end.Pure.bytes) : null;
  const fits = now.arguments.length === 1 && left.arguments.length === 2 && some.arguments.length === 1
    && now.typeArguments.length === 0 && left.typeArguments.length === 0 && some.typeArguments.length === 1 && some.typeArguments[0] === "u64"
    && time !== undefined && normalizeSuiAddress(time.objectId) === normalizeSuiAddress("0x6") && !time.mutable
    && left.arguments[1]?.Result === first && some.arguments[0]?.Result === first + 1;
  if (!fits || endBytes?.length !== 8) return null;
  return { endMs: Number(bcs.u64().parse(endBytes)), rest: { ...program, commands } };
}

type AppTrade = Readonly<{ kind: SponsorTransactionKind; sender: string; contractsVersion: number; newerPackage?: NewerPackage | null }>;
type AppTradeDecision = SponsorPolicyDecision & { refusal?: AppContractsRefusal };

/**
 * What a trade through a newer package must end with. The app never read that code, so after it Sui's own commands name the
 * coin that it or the swap behind it gave, hold the least amount, and give everything to the person.
 */
function heldAtEnd(kind: Kind, sender: string, newer: NewerPackage): boolean {
  const { length } = kind.commands;
  const [value, split, merge, transfer] = kind.commands.slice(-4);
  const coin = split?.SplitCoins?.coin;
  const only = (list: readonly unknown[] | undefined, wanted: unknown) => wanted !== undefined && list?.length === 1 && JSON.stringify(list[0]) === JSON.stringify(wanted);
  const [part] = merge?.MergeCoins?.sources ?? [];
  const [from, at] = part?.$kind === "NestedResult" ? part.NestedResult : [part?.$kind === "Result" ? part.Result : -1, 0];
  const to = pureBytes(kind, transfer?.TransferObjects?.address);
  const launchpad = kind.commands.findIndex(({ MoveCall: call }) => call && packageOf(call.package) === packageOf(newer.used));
  const given = coin?.$kind === "NestedResult" ? coin.NestedResult[0] : coin?.$kind === "Result" ? coin.Result : -1;
  return [
    launchpad !== -1 && given >= launchpad && kind.commands[given]?.MoveCall,
    value?.MoveCall?.function === "value" && value.MoveCall.module === "coin" && packageOf(value.MoveCall.package) === packageOf("0x2"),
    only(value?.MoveCall?.arguments, coin),
    split?.SplitCoins?.amounts.length === 1 && (u64(pureBytes(kind, split.SplitCoins.amounts[0])) ?? 0n) > 0n,
    only([merge?.MergeCoins?.destination], coin),
    merge?.MergeCoins?.sources.length === 1 && from === length - 3 && at === 0,
    only(transfer?.TransferObjects?.objects, coin),
    to?.length === 32 && packageOf(toHex(to)) === packageOf(sender),
  ].every(Boolean);
}

/**
 * Whether the built kind of one app trade holds only what the app's file names: the listed functions with their fixed
 * objects, exactly the listed Blast fee for its kind of trade, and everything else to the sender. Run it on the final
 * kind, before Blast's gas is put on it. With `endsBy` (ms), it must also end by then (`tradeEnd`); without it, a kind
 * that names an end is refused.
 */
export function evaluateAppTrade({ endsBy = null, ...trade }: AppTrade & Readonly<{ endsBy?: number | null }>, lists = APP_CONTRACTS): AppTradeDecision {
  if (endsBy === null) return evaluateWithoutEnd(trade, lists);
  const end = tradeEnd(trade.kind, trade.contractsVersion, lists);
  if (!end || end.endMs > endsBy) return { allowed: false, code: "target_not_allowed", reason: "a trade that does not end in time", refusal: "no_route" };
  return evaluateWithoutEnd({ ...trade, kind: { $kind: "ProgrammableTransaction", ProgrammableTransaction: end.rest } }, lists);
}

function evaluateWithoutEnd({ kind, sender, contractsVersion, newerPackage = null }: AppTrade, published: typeof APP_CONTRACTS): AppTradeDecision {
  const lists = newerPackage ? new Map([...published].map(([version, contracts]) => [version, atNewer(contracts, newerPackage)])) : published;
  const targets = (kind.ProgrammableTransaction?.commands ?? []).flatMap((command) => targetOf(command) ?? []);
  const unknown = refusal(contractsVersion, ({ sui }) => {
    const known = new Set([...sui.trade, ...(sui.launchpads ?? []).flatMap((launchpad) => launchpad.trade)].map((call) => call.target));
    return targets.every((target) => known.has(target));
  }, lists);
  if (unknown) return { allowed: false, code: "target_not_allowed", reason: `not in the app's contracts ${contractsVersion}: ${unknown}`, refusal: unknown };
  const contracts = lists.get(contractsVersion)!;
  const { trade, blast_fee: fee } = contracts.sui;
  const others = padCalls(contracts);
  const curves = curveCalls(trade.filter((call) => call.target.split("::")[1] === LAUNCH_MODULE));
  const onPad = targets.some((target) => others.some((call) => call.target === target));
  const swaps = targets.some((target) => target.endsWith(`::${SWAP_CONTEXT.function}`));
  const rate = targets.some((target) => curves.has(target)) ? fee.launch_parts_per_million : fee.parts_per_million;
  const decision = evaluateTradePolicy({
    kind,
    sender,
    swapTargets: trade.map(({ target }) => target.split("::")).filter(([id, module]) => packageOf(id!) !== packageOf("0x2") && module !== LAUNCH_MODULE)
      .map(([packageId, module]) => ({ packageId: packageId!, module: module! })),
    fee: rate === 0 ? null : { ppm: rate, bps: rate / 100, receiver: fee.receiver },
    launchCalls: onPad ? curveCalls(others) : curves,
    ...(onPad && !swaps && { splitFeeReceiver: fee.receiver }),
  });
  if (!decision.allowed) return { ...decision, refusal: "no_route" };
  const program = kind.ProgrammableTransaction!;
  const pad = onPad ? padTradeFault(program, others, fee, swaps) : null;
  const newer = newerPackage && !(onPad && heldAtEnd(program, sender, newerPackage)) ? "not a trade through the newer package with its least amount held at the end" : null;
  const fault = (rate === 0 || (onPad && !swaps) ? null : feeCountFault(kind, sender)) ?? pad ?? newer;
  return fault ? { allowed: false, code: "target_not_allowed", reason: fault, refusal: "no_route" } : decision;
}

function feeCountFault(kind: SponsorTransactionKind, sender: string): string | null {
  const fees = blastFees(kind, sender);
  return fees === 1 ? null : `an app trade pays Blast's fee once, not ${fees} times`;
}

/** How often an allowed trade pays Blast: each swap context takes the fee, except beside an Aftermath swap, where each coin sent away is one. */
function blastFees(kind: SponsorTransactionKind, sender: string): number {
  const { commands, inputs } = kind.ProgrammableTransaction!;
  const calls = commands.flatMap(({ MoveCall: call }) => (call ? [call] : []));
  if (!calls.some(isAftermathDaoSwap)) return calls.filter((call) => `${call.module}::${call.function}` === SWAP_CONTEXT.function).length;
  const own = normalizeSuiAddress(sender);
  return commands.reduce((sum, { TransferObjects: sent }) => {
    if (!sent) return sum;
    const bytes = sent.address.$kind === "Input" ? inputs[sent.address.Input]?.Pure?.bytes : undefined;
    return bytes !== undefined && toHex(fromBase64(bytes)) !== own.slice(2) ? sum + sent.objects.length : sum;
  }, 0);
}
