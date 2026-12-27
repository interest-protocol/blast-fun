/**
 * The stub's chain: what its fullnode serves and what its sponsor and node execute against. It holds the mainnet
 * manifest's shared objects, one bonding-curve `Launch` per curve coin of the board, and the viewer's balance changes.
 * Every byte is the SDK's own encoding (`launchBcs`, `launchpadEventBcs`, the admin SDK's `PackageVersion`), every
 * trade follows the contract's rules through the SDK's previews, as packages/core's trade fixture node does, and it
 * starts from that fixture's curve. Nothing here reaches a real node; "executing" changes only this memory.
 *
 * - Curve coins (lanes "new" and "graduating") open Live at their board progress; a graduated coin's launch is
 *   Migrated. Buys and sells abort as the contract does: lifecycle (15), slippage (16).
 * - A gasless `0x2::balance::send_funds` (the USDC withdrawal) moves the viewer's address balance.
 * - A limit or a DCA (`order::create_order_…`) takes what it spends and its keeper's gas out of the viewer's wallet. Nothing fills it.
 * - Executed transactions land in a checkpoint at once, so a wait for one finds it.
 */
import { createHash } from "node:crypto";

import { BLAST_DEPLOYMENTS, sharedObjectEntries } from "@interest-protocol/blast-sdk/deployments";
import { launchBcs, launchpadEventBcs, memeAtomicSupply, previewBuy, previewSell, type CurveState } from "@interest-protocol/blast-sdk/launchpad";
import { venueWitnessType } from "@interest-protocol/blast-sdk/migrators";
import { bcs } from "@mysten/sui/bcs";
import { Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";
import { fromBase64, normalizeStructTag, normalizeSuiAddress, toBase58 } from "@mysten/sui/utils";
import { verifyTransactionSignature } from "@mysten/sui/verify";

// The same fixtures packages/core's trade and preflight tests read (relative, as web tests import them).
import { tradeFixtureCurve } from "../../../../packages/core/test/fixtures/launchpad/trade/trade-fixtures.ts";
import { fixtureSharedContent, runtimeFor } from "../../../../packages/core/test/fixtures/modules/launchpad-coin/deployment-runtime.ts";

import { launchIdOf, VIEWER, type BoardCoin } from "./board.ts";
import type { Board } from "./home-read.ts";

/** The deployment the app expects (`BLAST_NETWORK=mainnet`), and what the node reports for it. */
const mainnet = BLAST_DEPLOYMENTS.mainnet;
if (!mainnet) throw new Error("The SDK names no mainnet deployment.");
export const MANIFEST = mainnet;
export const EPOCH = 900n;
export const REFERENCE_GAS_PRICE = 1_000n;
export const SUI_TYPE = normalizeStructTag("0x2::sui::SUI");
const LAUNCHPAD = normalizeSuiAddress(MANIFEST.packages.launchpad.originalPackageId);
const RUNTIME = runtimeFor(MANIFEST);
const SHARED = new Map(sharedObjectEntries(MANIFEST.sharedObjects).map(([path, identity]) => [normalizeSuiAddress(identity.objectId), { path, identity }]));
const LAUNCH_SHARED_VERSION = 12n;
const CHECKPOINT_BASE = 250_000_000n;

export const digestOf = (seed: string) => toBase58(createHash("sha256").update(`digest:${seed}`).digest());
const idOf = (seed: string) => `0x${createHash("sha256").update(seed).digest("hex")}`;

type Lifecycle = "Live" | "MigrationReady" | "Migrated";
type Launch = { id: string; coin: BoardCoin; memeType: string; curve: CurveState; lifecycle: Lifecycle; pendingBurn: bigint; sellBurnBps: bigint; version: bigint };

/** An object as the node answers it; `owner.kind` is the gRPC owner kind (1 address, 3 shared). */
export type NodeObject = { objectId: string; version: bigint; digest: string; owner: { kind: number; address?: string; version?: bigint }; objectType: string; contents: Uint8Array };
export type ChainEvent = { packageId: string; module: string; sender: string; eventType: string; contents: Uint8Array };
export type Abort = { code: number; module: string; functionName: string; command: number };
/** A transaction the chain ran: simulated (checkpoint null) or executed (checkpointed at once). */
export type Ran = {
  digest: string;
  sender: string;
  bytes: Uint8Array;
  error: { description: string; abort: Abort | null } | null;
  events: ChainEvent[];
  changed: { objectId: string; objectType: string; inputVersion: bigint; outputVersion: bigint; initialSharedVersion: bigint }[];
  /** What the trades did to the sender's balances. */
  moved: readonly Moved[];
  checkpoint: bigint | null;
  timestampMs: number;
  /** Each trade's coin, side and SUI amount, for the live socket's activity line. */
  trades: readonly Traded[];
};
export type Moved = Readonly<{ coinType: string; amount: bigint }>;
export type Traded = { symbol: string; side: "buy" | "sell"; sui: number };
/** A trade through pools, which the stub chain has none of: it lands as the backend priced it. */
export type Swap = Traded & { from: string; target: string; amountIn: bigint; amountOut: bigint };

const launches = new Map<string, Launch>();
const landed = new Map<string, Ran>();
/** The pool trades of a built transaction, by its digest. */
const swaps = new Map<string, readonly Swap[]>();
/** The viewer's balance changes by coin type, since the board's starting wallet. */
export const walletDelta = new Map<string, bigint>();
let checkpoint = CHECKPOINT_BASE;

export function resetChain() {
  launches.clear();
  landed.clear();
  swaps.clear();
  walletDelta.clear();
  checkpoint = CHECKPOINT_BASE;
}

/** The fixture's curve, opened and bought up to `progressPct` of its graduation target through the SDK's preview. */
function curveAt(progressPct: number): CurveState {
  const start = { ...tradeFixtureCurve(), realQuoteReserve: 0n };
  const raised = (start.graduationTarget * BigInt(Math.round(Math.min(progressPct, 99) * 10))) / 1_000n;
  if (raised <= 0n) return start;
  const bought = previewBuy(start, (raised * 10_000n) / (10_000n - start.quoteFeeBps));
  return { ...start, memeReserve: bought.memeReserveAfter, realQuoteReserve: bought.realQuoteReserveAfter };
}

/** A board coin's launch, opened on first read from its board progress. */
function launchOf(board: Board, objectId: string): Launch | null {
  const id = normalizeSuiAddress(objectId);
  const known = launches.get(id);
  if (known) return known;
  // A presale coin with a pool has no launch.
  const coin = [...board.coins.values()].find((c) => !c.presale && normalizeSuiAddress(launchIdOf(c.n)) === id);
  if (!coin) return null;
  const launch: Launch = {
    id, coin, memeType: normalizeStructTag(coin.coinType), curve: curveAt(coin.seed[4]),
    lifecycle: coin.kind === "graduated" ? "Migrated" : "Live", pendingBurn: 0n, sellBurnBps: 200n, version: 40n,
  };
  launches.set(id, launch);
  return launch;
}

/** Move the stub curve as if another wallet bought before the viewer signed. */
export function advanceCurve(board: Board, symbol: string, quoteAmount: bigint): boolean {
  const coin = board.bySymbol(symbol);
  const launch = launchOf(board, launchIdOf(coin.n));
  if (!launch || launch.lifecycle !== "Live" || quoteAmount <= 0n) return false;
  const buy = previewBuy(launch.curve, quoteAmount);
  if (buy.crossedThreshold) return false;
  launch.curve = { ...launch.curve, memeReserve: buy.memeReserveAfter, realQuoteReserve: buy.realQuoteReserveAfter };
  launch.version += 1n;
  return true;
}

/** Names the pool trades that a transaction built here stands for. */
export const standsFor = (digest: string, trades: readonly Swap[]) => swaps.set(digest, trades);

const launchType = (launch: Launch) => `${LAUNCHPAD}::launch::Launch<${launch.memeType}, ${SUI_TYPE}>`;

/** The launch's `Launch` BCS, laid out as packages/core's trade fixture encodes it. */
function launchContents(launch: Launch): Uint8Array {
  const zero = 0n;
  return launchBcs.serialize({
    id: { id: { bytes: launch.id } },
    lifecycle: { [launch.lifecycle]: true } as never,
    public_start_ms: BigInt(Date.now() - 3_600_000), opening_round_ms: zero, opening_round_bids: zero, opening_round_quote: zero, opening_round_meme: zero,
    sell_burn_bps: launch.sellBurnBps,
    virtual_quote: launch.curve.virtualQuote, graduation_target: launch.curve.graduationTarget,
    quote_fee_bps: launch.curve.quoteFeeBps, meme_fee_bps: launch.curve.memeFeeBps,
    venue: venueWitnessType(MANIFEST.packages.migrators, "bluefin"),
    lp_fee_split: { routes: [{ destination: { kind: "Owner" }, bps: 5000n }, { destination: { kind: "AutoLp" }, bps: 2500n }, { destination: { kind: "HolderRewards" }, bps: 2500n }] },
    atomic_supply: memeAtomicSupply(9),
    meme_reserve: launch.curve.memeReserve, real_quote_reserve: launch.curve.realQuoteReserve, pending_burn: launch.pendingBurn,
    allocation_plan: { curveMemeBps: 6_900n, lpMemeBps: 2_000n, lpQuoteBps: 9_450n, protocolMemeBps: 100n, protocolQuoteBps: 100n, recipients: [] },
    allocated_meme: zero,
    protocol_fees: { packageWitness: `${LAUNCHPAD}::blast_fun::PackageWitness`, origin: launch.id, partnerId: null, meme: zero, quote: zero, sui: zero },
    creator_meme_fees: zero, creator_quote_fees: zero,
    metadata_cap: { id: { id: { bytes: idOf(`cap:${launch.id}`) } } },
    curve_fee_cap_reassignment: { parent: launch.id, key: null, delay_ms: 172_800_000n, pending: null },
    creator_metadata_cap_reassignment: { parent: launch.id, key: null, delay_ms: 172_800_000n, pending: null },
    creator: null, curve_fee_cap_id: null, creator_metadata_cap_id: null, partner_id: null,
  }).toBytes();
}

/** An object the chain holds: a manifest shared object, or a board coin's launch; null for any other id. */
export function objectOf(board: Board, objectId: string): NodeObject | null {
  const id = normalizeSuiAddress(objectId);
  const shared = SHARED.get(id);
  if (shared) {
    return {
      objectId: id, version: 90n, digest: digestOf(`object:${id}:90`),
      owner: { kind: 3, version: BigInt(shared.identity.initialSharedVersion) },
      objectType: RUNTIME.sharedObjects[shared.path]!.type, contents: fixtureSharedContent(shared.path, id),
    };
  }
  const launch = launchOf(board, id);
  if (!launch) return null;
  return {
    objectId: id, version: launch.version, digest: digestOf(`object:${id}:${launch.version}`),
    owner: { kind: 3, version: LAUNCH_SHARED_VERSION }, objectType: launchType(launch), contents: launchContents(launch),
  };
}

type Data = ReturnType<Transaction["getData"]>;
type Balances = (coinType: string) => bigint;
const inputIndex = (argument: unknown) => (argument as { Input?: number }).Input;

function pureU64(data: Data, argument: unknown): bigint | null {
  const index = inputIndex(argument);
  const bytes = index === undefined ? undefined : data.inputs[index]?.Pure?.bytes;
  return bytes ? BigInt(bcs.u64().parse(fromBase64(bytes))) : null;
}

/**
 * The amount a coin or balance argument carries: a split's amount, an address-balance withdrawal's reservation,
 * a whole owned coin (the sender's balance of that type), or what a redeem or into_balance call passes on.
 */
function amountOf(data: Data, argument: unknown, balance: Balances, coinType: string): bigint | null {
  const index = inputIndex(argument);
  if (index !== undefined) {
    const input = data.inputs[index] as { FundsWithdrawal?: { reservation: { MaxAmountU64?: string } }; Object?: { ImmOrOwnedObject?: unknown } } | undefined;
    if (input?.FundsWithdrawal?.reservation.MaxAmountU64) return BigInt(input.FundsWithdrawal.reservation.MaxAmountU64);
    return input?.Object?.ImmOrOwnedObject ? balance(coinType) : null;
  }
  const nested = (argument as { NestedResult?: [number, number] }).NestedResult;
  const result = (argument as { Result?: number }).Result ?? nested?.[0];
  const command = result === undefined ? undefined : data.commands[result];
  if (command?.SplitCoins) return pureU64(data, command.SplitCoins.amounts[nested?.[1] ?? 0]);
  const call = command?.MoveCall;
  if (call && ["redeem_funds", "into_balance", "from_balance"].includes(call.function)) return amountOf(data, call.arguments[0], balance, coinType);
  return null;
}

const failure = (description: string): Outcome => ({ error: { description, abort: null } });
function aborted(fn: string, code: number, command: number) {
  return { error: { description: `MoveAbort in command ${command}, abort code: ${code}, in '${LAUNCHPAD}::launch::${fn}'`, abort: { code, module: "launch", functionName: fn, command } } };
}
const move = (coinType: string, amount: bigint) => walletDelta.set(normalizeStructTag(coinType), (walletDelta.get(normalizeStructTag(coinType)) ?? 0n) + amount);

type Outcome = Pick<Ran, "error"> & Partial<Pick<Ran, "events" | "changed" | "moved"> & { trade: Traded }>;

/** Every curve buy and sell of a transaction, under the contract's checks: all of them land, or none. `commit` applies them. */
function curveTrades(board: Board, data: Data, sender: string, balance: Balances, commit: boolean): Outcome[] | null {
  const calls = data.commands.flatMap((c, at) => c.MoveCall?.module === "launch" && ["buy", "sell"].includes(c.MoveCall.function) ? [at] : []);
  if (calls.length === 0) return null;
  const tried = calls.map((at) => curveTrade(board, data, at, sender, balance, false));
  const failed = tried.find((outcome) => outcome.error);
  if (failed) return [failed];
  return commit ? calls.map((at) => curveTrade(board, data, at, sender, balance, true)) : tried;
}

/** The curve buy or sell at command `at`. */
function curveTrade(board: Board, data: Data, at: number, sender: string, balance: Balances, commit: boolean): Outcome {
  const call = data.commands[at]!.MoveCall!;
  const launch = call.arguments.map((a) => inputIndex(a)).map((i) => (i === undefined ? undefined : data.inputs[i]?.Object?.SharedObject?.objectId))
    .map((id) => (id ? launchOf(board, id) : null)).find(Boolean);
  if (!launch) return failure("The e2e chain has no launch for this trade.");
  const side = call.function as "buy" | "sell";
  const amount = amountOf(data, call.arguments[3], balance, side === "buy" ? SUI_TYPE : launch.memeType);
  const minimum = pureU64(data, call.arguments[4]);
  if (amount === null || minimum === null) return failure("The trade's coin or minimum could not be read.");
  if (launch.lifecycle !== "Live") return aborted(side, 15, at);
  const before = launch.version;
  const trade: CurveTrade = {
    launch, at, amount, minimum, balance, commit,
    changed: [{ objectId: launch.id, objectType: launchType(launch), inputVersion: before, outputVersion: before + 1n, initialSharedVersion: LAUNCH_SHARED_VERSION }],
    event: (name, contents) => ({ packageId: LAUNCHPAD, module: "launch", sender, eventType: `${LAUNCHPAD}::events::${name}<${launch.memeType},${SUI_TYPE}>`, contents }),
  };
  return side === "buy" ? curveBuy(trade) : curveSell(trade);
}

type CurveTrade = Readonly<{
  launch: Launch; at: number; amount: bigint; minimum: bigint; balance: Balances; commit: boolean;
  changed: Ran["changed"]; event(name: "Bought" | "Sold", contents: Uint8Array): ChainEvent;
}>;

function curveBuy({ launch, at, amount, minimum, balance, commit, changed, event }: CurveTrade): Outcome {
  if (balance(SUI_TYPE) < amount) return failure("InsufficientCoinBalance: the coin cannot cover this purchase.");
  const p = previewBuy(launch.curve, amount);
  if (p.memeOutNet < minimum) return aborted("buy", 16, at);
  const moved = [{ coinType: SUI_TYPE, amount: p.quoteRefund - p.quoteInGross }, { coinType: launch.memeType, amount: p.memeOutNet }];
  if (commit) {
    launch.curve = { ...launch.curve, memeReserve: p.memeReserveAfter, realQuoteReserve: p.realQuoteReserveAfter };
    if (p.crossedThreshold) launch.lifecycle = "MigrationReady";
    launch.version += 1n;
    for (const each of moved) move(each.coinType, each.amount);
  }
  const contents = launchpadEventBcs.Bought.serialize({
    launch_id: launch.id, quote_in: p.quoteInGross, meme_out_gross: p.memeOutGross, meme_out_net: p.memeOutNet, quote_refund: p.quoteRefund,
    protocol_meme_fee: 0n, creator_meme_fee: p.memeFee, protocol_quote_fee: p.quoteFee, creator_quote_fee: 0n,
    meme_reserve: p.memeReserveAfter, real_quote_reserve: p.realQuoteReserveAfter,
  }).toBytes();
  return { error: null, events: [event("Bought", contents)], changed, moved, trade: { symbol: launch.coin.symbol, side: "buy", sui: Number(p.quoteInGross - p.quoteRefund) / 1e9 } };
}

function curveSell({ launch, at, amount, minimum, balance, commit, changed, event }: CurveTrade): Outcome {
  if (balance(launch.memeType) < amount) return failure("InsufficientCoinBalance: the coin cannot cover this sale.");
  const p = previewSell(launch.curve, amount, launch.sellBurnBps);
  if (p.quoteOutNet < minimum) return aborted("sell", 16, at);
  const moved = [{ coinType: launch.memeType, amount: -amount }, { coinType: SUI_TYPE, amount: p.quoteOutNet }];
  if (commit) {
    launch.curve = { ...launch.curve, memeReserve: p.memeReserveAfter, realQuoteReserve: p.realQuoteReserveAfter };
    launch.pendingBurn += p.pendingBurnDelta;
    launch.version += 1n;
    for (const each of moved) move(each.coinType, each.amount);
  }
  const contents = launchpadEventBcs.Sold.serialize({
    launch_id: launch.id, meme_in_gross: p.memeInGross, pending_burn: p.pendingBurnDelta, quote_out_gross: p.quoteOutGross,
    protocol_meme_fee: p.memeFee, creator_meme_fee: 0n, protocol_quote_fee: p.quoteFee, creator_quote_fee: 0n,
    meme_reserve: p.memeReserveAfter, real_quote_reserve: p.realQuoteReserveAfter,
  }).toBytes();
  return { error: null, events: [event("Sold", contents)], changed, moved, trade: { symbol: launch.coin.symbol, side: "sell", sui: Number(p.quoteOutNet) / 1e9 } };
}

/** `0x2::balance::send_funds<T>(balance, recipient)`: the gasless transfer from the sender's address balance. */
function sendFunds(data: Data, balance: Balances, commit: boolean): Outcome | null {
  const call = data.commands.map((c) => c.MoveCall).find((c) => c?.module === "balance" && c.function === "send_funds");
  if (!call) return null;
  const coinType = call.typeArguments[0] ?? "";
  const amount = amountOf(data, call.arguments[0], balance, coinType);
  if (amount === null) return failure("The transfer's balance could not be read.");
  if (balance(coinType) < amount) return failure("InsufficientFundsForWithdraw: the address balance cannot cover this transfer.");
  if (commit) move(coinType, -amount);
  return { error: null };
}

const ROUTER = `0x${"7".repeat(64)}`;
/** The router's receipt of one swap, in Move field order. */
const swapReceipt = bcs.struct("ConfirmSwapEventV3", {
  quote_id: bcs.string(), from: bcs.string(), target: bcs.string(),
  quote_amount_in: bcs.u64(), quote_amount_out: bcs.u64(), slippage: bcs.u64(),
  amount_in: bcs.u64(), amount_out: bcs.u64(), amount_out_limit: bcs.u64(),
  fee_amount: bcs.u64(), fee_rate: bcs.u32(), fee_recipient: bcs.Address,
});

function receiptOf({ from, target, amountIn, amountOut }: Swap, sender: string): ChainEvent {
  const contents = swapReceipt.serialize({
    // The router writes types as Move prints them, with no 0x in front.
    quote_id: "e2e", from: normalizeStructTag(from).slice(2), target: normalizeStructTag(target).slice(2),
    quote_amount_in: amountIn, quote_amount_out: amountOut, slippage: 50n, amount_in: amountIn, amount_out: amountOut, amount_out_limit: amountOut,
    fee_amount: 0n, fee_rate: 0, fee_recipient: ROUTER,
  }).toBytes();
  return { packageId: ROUTER, module: "router", sender, eventType: `${ROUTER}::router::ConfirmSwapEventV3`, contents };
}

/** What a transaction costs its sender on this chain, as its effects say. */
export const NETWORK_FEE = 1_000n;

/** Aftermath's `order::create_order_…<Pay, Get>(config, config, pay, gas, …)`: both coins leave the wallet until the order fills or ends. */
function createOrder(data: Data, balance: Balances, commit: boolean): Outcome | null {
  const call = data.commands.map((c) => c.MoveCall).find((c) => c?.module === "order" && c.function.startsWith("create_order"));
  if (!call) return null;
  const coinType = call.typeArguments[0] ?? "";
  const spent = amountOf(data, call.arguments[2], balance, coinType);
  const gas = amountOf(data, call.arguments[3], balance, SUI_TYPE);
  if (spent === null || gas === null) return failure("The order's coins could not be read.");
  if (balance(coinType) < spent || balance(SUI_TYPE) < gas) return failure("InsufficientCoinBalance: the wallet cannot cover this order.");
  const moved = [{ coinType, amount: -spent }, { coinType: SUI_TYPE, amount: -gas - NETWORK_FEE }];
  if (commit) for (const each of moved) move(each.coinType, each.amount);
  return { error: null, moved };
}

function run(board: Board, bytes: Uint8Array, sender: string, balanceOf: (owner: string, coinType: string) => bigint, commit: boolean): Ran {
  const data = Transaction.from(bytes).getData();
  const balance: Balances = (coinType) => balanceOf(sender, coinType);
  const digest = TransactionDataBuilder.getDigestFromBytes(bytes);
  const swapped = swaps.get(digest) ?? [];
  const other = sendFunds(data, balance, commit) ?? createOrder(data, balance, commit);
  const ran = curveTrades(board, data, sender, balance, commit) ?? (other ? [other] : []);
  const error = ran.find((outcome) => outcome.error)?.error
    ?? (ran.length + swapped.length === 0 ? failure("The e2e chain runs curve buys and sells, new orders and gasless balance transfers only.").error : null);
  const done = error ? [] : ran;
  return {
    digest, sender, bytes, error,
    events: [...done.flatMap((outcome) => outcome.events ?? []), ...(error ? [] : swapped.map((swap) => receiptOf(swap, sender)))],
    changed: done.flatMap((outcome) => outcome.changed ?? []),
    moved: error ? [] : [...done.flatMap((outcome) => outcome.moved ?? []), ...swapped.flatMap(({ from, target, amountIn, amountOut }) => [{ coinType: from, amount: -amountIn }, { coinType: target, amount: amountOut }])],
    checkpoint: null, timestampMs: Date.now(),
    trades: error ? [] : [...done.flatMap((outcome) => outcome.trade ?? []), ...swapped],
  };
}

/** Dry-runs signed-or-not bytes as their sender; nothing changes. */
export function simulate(board: Board, bytes: Uint8Array, balanceOf: (owner: string, coinType: string) => bigint): Ran {
  return run(board, bytes, normalizeSuiAddress(Transaction.from(bytes).getData().sender ?? "0x0"), balanceOf, false);
}

/**
 * Executes bytes the sender signed (`signature` must verify for the sender); lands them in the next checkpoint.
 * Executing the same digest again answers what landed.
 */
export async function execute(board: Board, bytes: Uint8Array, signature: string, balanceOf: (owner: string, coinType: string) => bigint): Promise<Ran> {
  const digest = TransactionDataBuilder.getDigestFromBytes(bytes);
  const seen = landed.get(digest);
  if (seen) return seen;
  const sender = normalizeSuiAddress(Transaction.from(bytes).getData().sender ?? "0x0");
  await verifyTransactionSignature(bytes, signature, { offline: true, address: sender });
  const ran = { ...run(board, bytes, sender, balanceOf, true), checkpoint: (checkpoint += 1n) };
  landed.set(digest, ran);
  return ran;
}

export const transactionOf = (digest: string): Ran | null => landed.get(digest) ?? null;

/** The viewer's starting balance plus what the chain moved. */
export const viewerOwns = (owner: string) => normalizeSuiAddress(owner) === VIEWER.address;
