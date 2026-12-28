import { fromBase64, normalizeSuiAddress, toHex } from "@mysten/sui/utils";

import { readEnd } from "@blast/core/lib/sui/read-end.ts";

import type { SponsorArgumentKind } from "./argument-kinds.ts";
import first from "./app-contracts/1.json" with { type: "json" };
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
  arguments: readonly Readonly<{ name: string; kinds: readonly string[]; object?: string; address?: string }>[];
}>;
export type AppContracts = Readonly<{
  contracts_version: number;
  sui: Readonly<{
    /** Jose, 2026-12-27: in the app, a trade on a Blast curve carries no Blast fee, its USDC and SUI swap included. */
    blast_fee: Readonly<{ parts_per_million: number; launch_parts_per_million: number; receiver: string }>;
    trade: readonly AppCall[];
    /** The last three calls of every trade and of every `withdraw`, not of `withdraw_usdc`: past the time they name, Sui aborts all of it (`end-time.ts`). */
    trade_end: readonly AppCall[];
    withdraw: readonly AppCall[];
    withdraw_usdc: readonly AppCall[];
  }>;
}>;

export const APP_CONTRACTS: ReadonlyMap<number, AppContracts> = new Map([[first.contracts_version, first]]);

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

const LAUNCH_MODULE = "launch";

function launchCalls(calls: readonly AppCall[]): ReadonlyMap<string, SponsorDerivedCall> {
  return new Map(calls.filter((call) => call.target.split("::")[1] === LAUNCH_MODULE).map((call) => [call.target, {
    target: call.target,
    argumentCount: call.arguments.length,
    typeArgumentCount: call.type_arguments,
    argumentKinds: call.arguments.map(({ kinds }) => kinds as readonly SponsorArgumentKind[]),
    recipientArguments: [],
    fixedArguments: [],
    sharedObjects: call.arguments.flatMap(({ kinds, object }, position) => (kinds.includes("shared") ? [{ position, objectId: object ?? null }] : [])),
  }]));
}

type Program = NonNullable<SponsorTransactionKind["ProgrammableTransaction"]>;

const targetOf = (command: Program["commands"][number] | undefined) => {
  const call = command?.MoveCall;
  return call ? `${normalizeSuiAddress(call.package)}::${call.module}::${call.function}` : null;
};

/** Until when Sui lets a trade run, and the trade without the listed calls that say so (`readEnd`). */
export function tradeEnd(kind: SponsorTransactionKind, contractsVersion: number, lists = APP_CONTRACTS): Readonly<{ endMs: number; rest: Program }> | null {
  const listed = lists.get(contractsVersion)?.sui.trade_end.map(({ target }) => target);
  return kind.ProgrammableTransaction && listed ? readEnd(kind.ProgrammableTransaction, listed) : null;
}

/**
 * Whether the built kind of one app trade holds only what the app's file names: the listed functions with their fixed
 * objects, exactly the listed Blast fee for its kind of trade, and everything else to the sender. Run it on the final
 * kind, before Blast's gas is put on it. With `endsBy` (ms), it must also end by then (`tradeEnd`); without it, a kind
 * that names an end is refused.
 */
export function evaluateAppTrade(
  { kind: built, sender, contractsVersion, endsBy = null }: Readonly<{ kind: SponsorTransactionKind; sender: string; contractsVersion: number; endsBy?: number | null }>,
  lists = APP_CONTRACTS,
): SponsorPolicyDecision & { refusal?: AppContractsRefusal } {
  const end = endsBy === null ? null : tradeEnd(built, contractsVersion, lists);
  if (endsBy !== null && !(end && end.endMs <= endsBy)) return { allowed: false, code: "target_not_allowed", reason: "a trade that does not end in time", refusal: "no_route" };
  const kind: SponsorTransactionKind = end ? { $kind: "ProgrammableTransaction", ProgrammableTransaction: end.rest } : built;
  const targets = (kind.ProgrammableTransaction?.commands ?? []).flatMap((command) => targetOf(command) ?? []);
  const unknown = refusal(contractsVersion, ({ sui }) => {
    const known = new Set(sui.trade.map((call) => call.target));
    return targets.every((target) => known.has(target));
  }, lists);
  if (unknown) return { allowed: false, code: "target_not_allowed", reason: `not in the app's contracts ${contractsVersion}: ${unknown}`, refusal: unknown };
  const { trade, blast_fee: fee } = lists.get(contractsVersion)!.sui;
  const curves = launchCalls(trade);
  const rate = targets.some((target) => curves.has(target)) ? fee.launch_parts_per_million : fee.parts_per_million;
  const decision = evaluateTradePolicy({
    kind,
    sender,
    swapTargets: trade.map(({ target }) => target.split("::")).filter(([id, module]) => packageOf(id!) !== packageOf("0x2") && module !== LAUNCH_MODULE)
      .map(([packageId, module]) => ({ packageId: packageId!, module: module! })),
    fee: rate === 0 ? null : { ppm: rate, bps: rate / 100, receiver: fee.receiver },
    launchCalls: curves,
  });
  if (!decision.allowed) return { ...decision, refusal: "no_route" };
  const fees = rate === 0 ? 0 : blastFees(kind, sender);
  return rate === 0 || fees === 1 ? decision
    : { allowed: false, code: "target_not_allowed", reason: `an app trade pays Blast's fee once, not ${fees} times`, refusal: "no_route" };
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
