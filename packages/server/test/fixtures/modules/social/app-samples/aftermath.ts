import { bcs } from "@mysten/sui/bcs";
import type { ClientWithCoreApi } from "@mysten/sui/client";
import { Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";
import { deriveObjectID, fromBase64, toBase64 } from "@mysten/sui/utils";

import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { endingAt } from "@blast/core/modules/sponsor/end-time.ts";
import { AFTERMATH_PACKAGE, AFTERMATH_TYPES, ACCOUNT_CAP_TYPE, REGISTRY } from "@blast/core/modules/perps/aftermath/contract.ts";
import { stopDetails, stopHash, stopProof, WHOLE_POSITION, type StopTicket } from "@blast/core/modules/perps/aftermath/stops.ts";
import {
  addMarginTransaction, closeTransaction, flipTransaction, openTransaction, removeMarginTransaction, settleTransaction, stopTransaction, withdrawTransaction, type Opening,
} from "@blast/server/modules/social/app-orders/perps/aftermath/transactions.ts";

/**
 * Sample transactions for the iPhone app's own checks: good ones, and changed ones that it must refuse. Every person,
 * account and ticket is invented; the contract's own objects are the real ones.
 */

export const SENDER = `0x${"a7".repeat(32)}`;
export const STRANGER = `0x${"bad0".repeat(16)}`;
const BLAST_GAS = `0x${"5e".repeat(32)}`;
const EXECUTOR = `0x${"e7".repeat(32)}`;
const COIN = `0x${"c0".repeat(32)}`;
export const TICKET = `0x${"71".repeat(32)}`;
export const OLD_TICKET = `0x${"72".repeat(32)}`;
const DIGEST = "11111111111111111111111111111111";
const MAINNET = "4btiuiMPvEENsttpZC7CZ53DruC3MAgfznDbASZ7DR6S";
const USDC = `sui:${USDC_COIN_TYPE}`;
export const G = 10n ** 9n;
export const WAD = 10n ** 18n;
export const DAY = 86_400_000n;
export const NOW = 1_798_410_000_000n;
/** Every transaction for the phone stops by Sui's clock, 2.5 minutes after it was built. */
const ENDS_AT = Number(NOW) + 150_000;

const accountOf = (number: bigint) => {
  const account = deriveObjectID(REGISTRY.objectId, `${AFTERMATH_TYPES}::keys::AccountKey`, bcs.u64().serialize(number).toBytes());
  const capKey = ACCOUNT_CAP_TYPE.replace("::AuthorityCap<", "::AuthorityCapKey<");
  return { number, account: { objectId: account, initialSharedVersion: "21" }, cap: { objectId: deriveObjectID(account, capKey, new Uint8Array([0])), initialSharedVersion: "21" } };
};
/** Numbers no real account has. */
export const ACCOUNT = accountOf(9_000_000_000_001n);
const OTHER_ACCOUNT = accountOf(9_000_000_000_002n);

export const SUI_MARKET = {
  clearingHouse: { objectId: "0xa97dacdd972a0414363290ec5752cb93ac47443c3e7710df145cc7f337575002", initialSharedVersion: "967141142" },
  price: { objectId: "0xa963d9abc71d27918befc697d0b584aa7906fd8fa698e8c8d0e982acc288d97c", initialSharedVersion: "967141073" },
};
export const ETH_MARKET = {
  clearingHouse: { objectId: "0x69f182c8d2cf3e128fe6073242e9ad62af57e71ca3069647b496399cf30ae0db", initialSharedVersion: "967141142" },
  price: { objectId: "0xd98176408c7341a5a3efe8a9a7babcb76df555ead88948ce3927cb4cb732a711", initialSharedVersion: "967141072" },
};

/** Knows one wallet's USDC, as one coin object or as an address balance: the phone must accept both. */
function wallet(kind: "coin" | "balance"): ClientWithCoreApi {
  const money = "500000000";
  return { core: {
    resolveTransactionPlugin: () => undefined,
    getBalance: async () => ({ balance: { coinType: USDC_COIN_TYPE, balance: money, coinBalance: kind === "coin" ? money : "0", addressBalance: kind === "coin" ? "0" : money } }),
    listCoins: async () => ({
      objects: kind === "coin" ? [{ objectId: COIN, version: "11", digest: DIGEST, balance: money, type: `0x2::coin::Coin<${USDC_COIN_TYPE}>` }] : [],
      hasNextPage: false, cursor: null,
    }),
  } } as unknown as ClientWithCoreApi;
}

async function bytesOf(tx: Transaction, money: "coin" | "balance" = "coin"): Promise<Uint8Array> {
  const whole = Transaction.fromKind(endingAt(await tx.build({ client: wallet(money), onlyTransactionKind: true }), ENDS_AT));
  whole.setSender(SENDER);
  whole.setGasOwner(BLAST_GAS);
  whole.setGasPayment([]);
  whole.setGasPrice(750);
  whole.setGasBudget(20_000_000);
  whole.setExpiration({ ValidDuring: { minEpoch: "1354", maxEpoch: "1355", minTimestamp: null, maxTimestamp: null, chain: MAINNET, nonce: 7 } });
  return whole.build();
}

type Data = ReturnType<typeof bcs.TransactionData.parse>;
type Money = Readonly<{ pay?: bigint; receive?: bigint; promised?: boolean }>;
type Proof = ReturnType<typeof stopProof>;

function toApprove(bytes: Uint8Array, money: Money, proof: Proof | null) {
  return {
    step: 1, attempt: 1, approve_by_ms: Number(NOW + 60_000n), type: "sui_transaction", wallet_id: "sample-wallet", address: SENDER,
    bytes: toBase64(bytes), digest: TransactionDataBuilder.getDigestFromBytes(bytes),
    amounts: {
      pay: money.pay === undefined ? null : { asset_id: USDC, atoms: String(money.pay) },
      receive: money.receive === undefined ? null : { asset_id: USDC, min_atoms: String(money.receive), to: SENDER, promised: true },
    },
    ...(proof && { proof }),
  };
}

/** The same bytes with one thing changed. The end stays right and last, unless the change is of the end itself. */
function changed(bytes: Uint8Array, { change, ofEnd }: Refusal): Uint8Array {
  const data = bcs.TransactionData.parse(bytes);
  const { commands } = data.V1!.kind.ProgrammableTransaction!;
  const end = ofEnd ? [] : commands.splice(-3);
  change(data.V1!, callsOf(data));
  if (!ofEnd) {
    const first = commands.length;
    end[1]!.MoveCall!.arguments[1] = { $kind: "Result", Result: first };
    end[2]!.MoveCall!.arguments[0] = { $kind: "Result", Result: first + 1 };
    commands.push(...end);
  }
  return bcs.TransactionData.serialize(data).toBytes();
}

type Calls = ReturnType<typeof callsOf>;
/** Finds calls by name, and gives them inputs of their own, so that a change stays in one place. */
function callsOf(data: Data) {
  const program = data.V1!.kind.ProgrammableTransaction!;
  const find = (name: string, nth = 0) => {
    const call = program.commands.filter((command) => command.MoveCall?.function === name)[nth]?.MoveCall;
    if (!call) throw new Error(`the sample has no ${name}`);
    return call;
  };
  const input = (value: (typeof program.inputs)[number]) => ({ $kind: "Input", Input: program.inputs.push(value) - 1 }) as const;
  const pure = (value: Uint8Array) => input({ $kind: "Pure", Pure: { bytes: toBase64(value) } });
  return {
    program, find, pure,
    set: (name: string, argument: number, value: Uint8Array, nth = 0) => { find(name, nth).arguments[argument] = pure(value); },
    /** Every use of one shared object becomes another. */
    swapObject: (from: string, to: Readonly<{ objectId: string; initialSharedVersion: string }>) => {
      for (const { Object: object } of program.inputs) if (object?.SharedObject?.objectId === from) Object.assign(object.SharedObject, to);
    },
    add: (command: (typeof program.commands)[number]) => program.commands.push(command),
    shared: (ref: Readonly<{ objectId: string; initialSharedVersion: string }>) => {
      const at = program.inputs.findIndex(({ Object: object }) => object?.SharedObject?.objectId === ref.objectId);
      return at >= 0 ? ({ $kind: "Input", Input: at } as const) : input({ $kind: "Object", Object: { $kind: "SharedObject", SharedObject: { ...ref, mutable: true } } });
    },
  };
}

export const u64 = (value: bigint) => bcs.u64().serialize(value).toBytes();
export const bool = (value: boolean) => bcs.bool().serialize(value).toBytes();
export const address = (value: string) => bcs.Address.serialize(value).toBytes();

export type Refusal = Readonly<{ name: string; check: string; change: (data: Data["V1"] & object, calls: Calls) => void; ofEnd?: true; /** The proof tells of this stop, just as the changed bytes do. */ proof?: StopTicket }>;

const EVERYWHERE: readonly Refusal[] = [
  { name: "another sender", check: "sender", change: (data) => { data.sender = STRANGER; } },
  { name: "this wallet pays the network fee", check: "fee_payer", change: (data) => { data.gasData.owner = SENDER; } },
  { name: "another network", check: "chain", change: (data) => { Object.assign(data.expiration.ValidDuring!, { chain: "11111111111111111111111111111111" }); } },
  { name: "an unknown package with a known function name", check: "program", change: (_, { program }) => { program.commands.find((command) => command.MoveCall?.package === AFTERMATH_PACKAGE)!.MoveCall!.package = STRANGER; } },
  { name: "a known package with an unknown function", check: "program", change: (_, { program }) => { program.commands.find((command) => command.MoveCall?.package === AFTERMATH_PACKAGE)!.MoveCall!.function = "new_assistant_account_cap"; } },
  { name: "no time at which it stops", check: "end", ofEnd: true, change: (_, { program }) => { program.commands.splice(-3); } },
  { name: "a stop that comes too late", check: "end", ofEnd: true, change: (_, { set }) => { set("checked_sub", 0, u64(NOW + 600_000n)); } },
  { name: "the time is read but never tested", check: "end", ofEnd: true, change: (_, { program }) => { program.commands.splice(-1); } },
  { name: "something after the end", check: "end", ofEnd: true, change: (_, { program }) => { program.commands.push(program.commands.at(-4)!); } },
  { name: "the end is tested against itself, not the clock", check: "end", ofEnd: true, change: (_, { find }) => { const left = find("checked_sub"); left.arguments[1] = left.arguments[0]!; } },
  { name: "the network fee's coin goes to someone", check: "extra", change: (_, { add, pure }) => { add({ $kind: "TransferObjects", TransferObjects: { objects: [{ $kind: "GasCoin", GasCoin: true }], address: pure(address(STRANGER)) } }); } },
];

/** For an account that is there already. */
export const EXISTING: readonly Refusal[] = [
  { name: "another account and its key", check: "account", change: (_, { swapObject }) => { swapObject(ACCOUNT.account.objectId, OTHER_ACCOUNT.account); swapObject(ACCOUNT.cap.objectId, OTHER_ACCOUNT.cap); } },
  { name: "the account's key goes to someone else", check: "extra", change: (_, { add, shared, pure }) => {
    add({ $kind: "TransferObjects", TransferObjects: { objects: [shared(ACCOUNT.cap)], address: pure(address(STRANGER)) } });
  } },
  { name: "someone else gets a key that may trade", check: "extra", change: (_, { add, shared, pure, program }) => {
    add({ $kind: "MoveCall", MoveCall: { package: AFTERMATH_PACKAGE, module: "account", function: "new_assistant_account_cap", typeArguments: [USDC_COIN_TYPE], arguments: [shared(ACCOUNT.account), shared(ACCOUNT.cap), shared(REGISTRY)] } });
    add({ $kind: "TransferObjects", TransferObjects: { objects: [{ $kind: "Result", Result: program.commands.length - 1 }], address: pure(address(STRANGER)) } });
  } },
];

export const order = (long: boolean): readonly Refusal[] => [
  { name: "another market", check: "market", change: (_, { swapObject }) => { swapObject(SUI_MARKET.clearingHouse.objectId, ETH_MARKET.clearingHouse); swapObject(SUI_MARKET.price.objectId, ETH_MARKET.price); } },
  { name: "the price of another coin", check: "market", change: (_, { swapObject }) => { swapObject(SUI_MARKET.price.objectId, ETH_MARKET.price); } },
  { name: "the other direction", check: "side", change: (_, { set }) => { set("place_limit_order", 1, bool(long)); } },
  { name: "another size than shown", check: "size", change: (_, { set }) => { set("place_limit_order", 2, u64(110n * G)); } },
  { name: "a worse price", check: "price", change: (_, { set }) => { set("place_limit_order", 3, u64(long ? 600_000_000n : 500_000_000n)); } },
  { name: "an order that waits in the book", check: "order_type", change: (_, { set }) => { set("place_limit_order", 4, u64(0n)); } },
  { name: "the order takes margin from the account's free money", check: "end_session", change: (_, { set }) => { set("end_session", 3, bool(true)); } },
  { name: "a fee nobody showed", check: "fee", change: (_, { program, find, pure }) => {
    const none = program.commands.find((command) => command.MoveCall?.module === "option")!.MoveCall!;
    Object.assign(none, { package: AFTERMATH_PACKAGE, module: "account", function: "create_integrator_info", typeArguments: [], arguments: [pure(bcs.u32().serialize(66).toBytes()), pure(bcs.u32().serialize(10_000_000).toBytes())] });
    find("start_session");
  } },
];

export const opening = (long: boolean): readonly Refusal[] => [
  ...order(long),
  { name: "more margin than shown", check: "margin", change: (_, { set }) => { set("allocate_collateral", 3, u64(25_000_000n)); } },
  { name: "another leverage", check: "leverage", change: (_, { set }) => { set("set_position_initial_margin_ratio", 3, bcs.u256().serialize(WAD / 10n).toBytes()); } },
  { name: "it only makes a position smaller", check: "reduce_only", change: (_, { set }) => { set("place_limit_order", 6, bool(true)); } },
];
export const MORE_LEAVES: Refusal = { name: "more leaves the wallet", check: "pay_amount", change: (_, { program, pure }) => { program.commands.find((command) => command.SplitCoins)!.SplitCoins!.amounts[0] = pure(u64(400_000_000n)); } };
export const OTHER_POSITION: Refusal = { name: "it trades on another position than the one shown", check: "position", change: (_, { set }) => { set("singleton", 0, bcs.u256().serialize(50n * WAD).toBytes()); } };
export const TO_STRANGER: Refusal = { name: "another receiving address", check: "recipient", change: (_, { program, pure }) => { program.commands.findLast((command) => command.TransferObjects)!.TransferObjects!.address = pure(address(STRANGER)); } };
const OTHER_MARKET: Refusal = { name: "another market", check: "market", change: (_, { swapObject }) => { swapObject(SUI_MARKET.clearingHouse.objectId, ETH_MARKET.clearingHouse); } };
/** The long on the screen, in the contract's billionths. */
export const HOLDS = 100n * G;
const LESS_AT_LEAST: Refusal = { name: "a lower least amount than shown", check: "receive_amount", change: (_, { program, pure }) => { program.commands.findLast((command) => command.SplitCoins)!.SplitCoins!.amounts[0] = pure(u64(9_000_000n)); } };

export const closing = (long: boolean): readonly Refusal[] => [
  ...order(!long),
  TO_STRANGER,
  { name: "it can open the other way", check: "reduce_only", change: (_, { set }) => { set("place_limit_order", 6, bool(false)); } },
];

const setsStop = (nameOfCall: string, hashAt: number): readonly Refusal[] => [
  { name: "a hash of other values", check: "stop_hash", change: (_, { set }) => { set(nameOfCall, hashAt, bcs.vector(bcs.u8()).serialize(stopHash(stopOf({ stopLoss: 540n * WAD / 1000n }))).toBytes()); } },
];
export const newStop: readonly Refusal[] = [
  ...setsStop("create_stop_order_ticket", 7),
  { name: "another address may run the stop", check: "stop_executor", change: (_, { set }) => { set("create_stop_order_ticket", 3, bcs.vector(bcs.Address).serialize([STRANGER]).toBytes()); } },
  { name: "a second address may run the stop", check: "stop_executor", change: (_, { set }) => { set("create_stop_order_ticket", 3, bcs.vector(bcs.Address).serialize([EXECUTOR, STRANGER]).toBytes()); } },
  { name: "a kind of ticket that can open a position", check: "stop_type", change: (_, { set }) => { set("create_stop_order_ticket", 6, u64(1n)); } },
];

const SALT = Uint8Array.from({ length: 16 }, (_, at) => at + 1);
export const stopOf = (change: Partial<StopTicket> = {}): StopTicket => ({
  executor: EXECUTOR, market: SUI_MARKET.clearingHouse.objectId, direction: "long", stopLoss: 500n * WAD / 1000n, takeProfit: 700n * WAD / 1000n,
  expiresAtMs: NOW + 30n * DAY, salt: SALT, fee: null, ...change,
});

export type Sample = Readonly<{
  file: string; name: string; tx: () => Transaction; money: Money;
  /** What the person saw, in the contract's exact numbers. */
  perp: Readonly<Record<string, unknown>>;
  stop?: StopTicket;
  /** Money comes from the wallet, so the bytes have two good shapes. */
  pays?: boolean;
  /** Blast's number at the venue. The list has it once Blast is registered, and until then the app refuses this file's good ones too. */
  partner?: number;
  refuse: readonly Refusal[];
}>;

export const OPENING: Opening = {
  sender: SENDER, market: SUI_MARKET, account: ACCOUNT, direction: "long", size: 100n * G, worstPrice: 575_000_000n, fee: null, spend: 20_000_000n,
  leverage: 5, holds: 0n, approveFee: null, stop: null, cancelTickets: [], cancelOrders: [],
};
export const CLOSING = { sender: SENDER, market: SUI_MARKET, account: ACCOUNT, direction: "long", size: 100n * G, worstPrice: 545_000_000n, fee: null } as const;
export const seen = (action: string, change: Readonly<Record<string, unknown>> = {}) => ({
  venue: "aftermath", action, market: SUI_MARKET.clearingHouse.objectId, direction: "long", account_id: ACCOUNT.account.objectId, key_id: ACCOUNT.cap.objectId,
  ...change,
});
export const OPEN_SEEN = { size: "100000000000", worst_price: "575000000", margin: "20000000", leverage: 5, order_type: 1, holds: "0", cancel_tickets: [], cancel_orders: [] };
/** `size` is what the order in the bytes closes. All of a position is the largest number there is. */
export const CLOSE_SEEN = { size: String(WHOLE_POSITION), worst_price: "545000000", order_type: 1, cancel_tickets: [], cancel_orders: [] };

const SAMPLES: readonly Sample[] = [
  {
    file: "sui-aftermath-first-trade", name: "First trade: makes the account and opens a long", pays: true, money: { pay: 20_000_000n },
    tx: () => openTransaction({ ...OPENING, account: null, holds: null }),
    perp: seen("open", { ...OPEN_SEEN, account_id: null, key_id: null, new_account: true, holds: null }),
    refuse: [...opening(true), MORE_LEAVES,
      { name: "the account's key goes to someone else", check: "recipient", change: (_, { set }) => { set("single_owner", 0, address(STRANGER)); } }],
  },
  {
    file: "sui-aftermath-first-trade-with-stop", name: "First trade with a stop loss and a take profit", pays: true, money: { pay: 20_000_000n }, stop: stopOf(),
    tx: () => openTransaction({ ...OPENING, account: null, holds: null, stop: stopOf() }),
    perp: seen("open", { ...OPEN_SEEN, account_id: null, key_id: null, new_account: true, holds: null, stop_loss_usd: "0.5000", take_profit_usd: "0.7000" }),
    refuse: [...opening(true), MORE_LEAVES, ...newStop],
  },
  {
    file: "sui-aftermath-open", name: "Open a short in an account that is there, and clear what an old position left", pays: true, money: { pay: 20_000_000n },
    tx: () => openTransaction({ ...OPENING, direction: "short", worstPrice: 545_000_000n, cancelTickets: [OLD_TICKET], cancelOrders: [77n] }),
    perp: seen("open", { ...OPEN_SEEN, direction: "short", worst_price: "545000000", cancel_tickets: [OLD_TICKET], cancel_orders: ["77"] }),
    refuse: [...EXISTING, ...opening(false), MORE_LEAVES, OTHER_POSITION],
  },
  {
    file: "sui-aftermath-open-with-stop", name: "Open a long with a stop loss and a take profit", pays: true, money: { pay: 20_000_000n }, stop: stopOf(),
    tx: () => openTransaction({ ...OPENING, stop: stopOf() }), perp: seen("open", { ...OPEN_SEEN, stop_loss_usd: "0.5000", take_profit_usd: "0.7000" }),
    refuse: [...EXISTING, ...opening(true), MORE_LEAVES, OTHER_POSITION, ...newStop],
  },
  {
    file: "sui-aftermath-open-new-market", name: "Open a long in a market that this account never used", pays: true, money: { pay: 20_000_000n },
    tx: () => openTransaction({ ...OPENING, holds: null }), perp: seen("open", { ...OPEN_SEEN, holds: null }),
    refuse: [...EXISTING, ...opening(true), MORE_LEAVES,
      { name: "the market is entered with someone else's account", check: "account", change: (_, { find, shared }) => { find("create_market_position").arguments[2] = shared(OTHER_ACCOUNT.account); } },
      { name: "the market is entered with someone else's key", check: "account", change: (_, { find, shared }) => { find("create_market_position").arguments[1] = shared(OTHER_ACCOUNT.cap); } }],
  },
  {
    file: "sui-aftermath-increase", name: "Add to a long", pays: true, money: { pay: 20_000_000n },
    tx: () => openTransaction({ ...OPENING, holds: 100n * G }), perp: seen("increase", { ...OPEN_SEEN, holds: "100000000000" }), refuse: [...EXISTING, ...opening(true), MORE_LEAVES, OTHER_POSITION],
  },
  {
    file: "sui-aftermath-close", name: "Close all of a long, drop its stop and bring the money back", money: { receive: 19_000_000n },
    tx: () => closeTransaction({ ...CLOSING, returns: { of: "all", least: 19_000_000n }, cancelTickets: [TICKET], cancelOrders: [77n] }),
    perp: seen("close", { ...CLOSE_SEEN, share_bps: 10_000, cancel_tickets: [TICKET], cancel_orders: ["77"] }),
    refuse: [...EXISTING, ...closing(true),
      LESS_AT_LEAST,
      { name: "margin stays in the closed position", check: "end_session", change: (_, { set }) => { set("end_session", 4, bool(false)); } },
      { name: "another ticket is dropped, and the position's own stays", check: "cancel_tickets", change: (_, { set }) => { set("cancel", 3, address(OLD_TICKET)); } }],
  },
  {
    file: "sui-aftermath-close-settled", name: "Bring the money out of a market that Aftermath has closed for good", money: { receive: 19_000_000n },
    tx: () => settleTransaction({ sender: SENDER, market: SUI_MARKET, account: ACCOUNT, least: 19_000_000n, cancelTickets: [TICKET], cancelOrders: [77n] }),
    perp: seen("close", { share_bps: 10_000, settled: true, cancel_tickets: [TICKET], cancel_orders: ["77"] }),
    refuse: [...EXISTING, TO_STRANGER, LESS_AT_LEAST,
      OTHER_MARKET],
  },
  {
    file: "sui-aftermath-close-part", name: "Close half of a long, with an exact amount back", money: { receive: 9_500_000n },
    tx: () => closeTransaction({ ...CLOSING, size: 50n * G, returns: { of: "part", atoms: 9_500_000n, holds: HOLDS }, cancelTickets: [], cancelOrders: [] }),
    perp: seen("close", { ...CLOSE_SEEN, size: "50000000000", share_bps: 5_000, holds: String(HOLDS) }),
    refuse: [...EXISTING, OTHER_POSITION, ...closing(true),
      { name: "less comes back", check: "receive_amount", change: (_, { set }) => { set("withdraw_collateral", 3, u64(5_000_000n)); } },
      { name: "more margin leaves the position than comes back", check: "margin", change: (_, { set }) => { set("deallocate_collateral", 5, u64(15_000_000n)); } },
      { name: "all spare margin leaves the position", check: "end_session", change: (_, { set }) => { set("end_session", 4, bool(true)); } }],
  },
  {
    file: "sui-aftermath-flip", name: "Turn a long into a short of the same size", pays: true, money: { pay: 1_000_000n },
    tx: () => flipTransaction({ ...CLOSING, leverage: 5, holds: HOLDS, add: 1_000_000n, approveFee: null, stop: null, cancelTickets: [TICKET], cancelOrders: [] }),
    perp: seen("flip", { ...CLOSE_SEEN, new_size: "100000000000", margin: "1000000", leverage: 5, holds: String(HOLDS), cancel_tickets: [TICKET] }),
    refuse: [...EXISTING, MORE_LEAVES, OTHER_POSITION, ...order(false),
      { name: "the new position is larger", check: "size", change: (_, { set }) => { set("place_limit_order", 2, u64(200n * G), 1); } },
      { name: "the first order opens too", check: "reduce_only", change: (_, { set }) => { set("place_limit_order", 6, bool(false)); } }],
  },
  {
    file: "sui-aftermath-add-margin", name: "Add margin", pays: true, money: { pay: 5_000_000n },
    tx: () => addMarginTransaction({ sender: SENDER, market: SUI_MARKET, account: ACCOUNT, atoms: 5_000_000n, holds: HOLDS }), perp: seen("add_margin", { margin: "5000000", holds: String(HOLDS) }),
    refuse: [...EXISTING, MORE_LEAVES, OTHER_POSITION,
      OTHER_MARKET,
      { name: "less margin than the money that leaves", check: "margin", change: (_, { set }) => { set("allocate_collateral", 3, u64(1_000_000n)); } }],
  },
  {
    file: "sui-aftermath-remove-margin", name: "Take margin out", money: { receive: 4_000_000n },
    tx: () => removeMarginTransaction({ sender: SENDER, market: SUI_MARKET, account: ACCOUNT, atoms: 4_000_000n, holds: HOLDS }), perp: seen("remove_margin", { margin: "4000000", holds: String(HOLDS) }),
    refuse: [...EXISTING, TO_STRANGER, OTHER_POSITION,
      { name: "more margin leaves the position", check: "margin", change: (_, { set }) => { set("deallocate_collateral", 5, u64(9_000_000n)); } },
      { name: "less comes back", check: "receive_amount", change: (_, { set }) => { set("withdraw_collateral", 3, u64(1_000_000n)); } }],
  },
  {
    file: "sui-aftermath-withdraw", name: "Bring free money back to the wallet, for example after a stop ran", money: { receive: 19_900_000n },
    tx: () => withdrawTransaction({ sender: SENDER, account: ACCOUNT, atoms: 19_900_000n }), perp: seen("withdraw", { market: null, direction: null }),
    refuse: [...EXISTING, TO_STRANGER, { name: "less comes back", check: "receive_amount", change: (_, { set }) => { set("withdraw_collateral", 3, u64(1_000_000n)); } }],
  },
  {
    file: "sui-aftermath-set-stop", name: "Set a stop loss and a take profit on an open long", money: {}, stop: stopOf(),
    tx: () => stopTransaction({ sender: SENDER, account: ACCOUNT, set: { ticket: null, stop: stopOf(), market: SUI_MARKET, holds: HOLDS }, cancelTickets: [] }),
    perp: seen("set_stop", { ticket_id: null, stop_loss_usd: "0.5000", take_profit_usd: "0.7000", holds: String(HOLDS) }), refuse: [...EXISTING, OTHER_POSITION, OTHER_MARKET, ...newStop],
  },
  {
    file: "sui-aftermath-change-stop", name: "Change a stop, or give it a new date", money: {}, stop: stopOf({ stopLoss: 520n * WAD / 1000n, takeProfit: null }),
    tx: () => stopTransaction({ sender: SENDER, account: ACCOUNT, set: { ticket: { id: TICKET, executor: EXECUTOR }, stop: stopOf({ stopLoss: 520n * WAD / 1000n, takeProfit: null }), market: SUI_MARKET, holds: HOLDS }, cancelTickets: [] }),
    perp: seen("set_stop", { ticket_id: TICKET, stop_loss_usd: "0.5200", take_profit_usd: null, holds: String(HOLDS) }),
    refuse: [...EXISTING, OTHER_POSITION, OTHER_MARKET, ...setsStop("edit_stop_order_ticket_details", 4),
      { name: "another ticket", check: "ticket", change: (_, { set }) => { set("edit_stop_order_ticket_details", 3, address(OLD_TICKET)); } }],
  },
  {
    file: "sui-aftermath-remove-stop", name: "Remove a stop", money: {},
    tx: () => stopTransaction({ sender: SENDER, account: ACCOUNT, set: null, cancelTickets: [TICKET] }), perp: seen("remove_stop", { cancel_tickets: [TICKET] }),
    refuse: [...EXISTING, { name: "another ticket", check: "ticket", change: (_, { set }) => { set("cancel", 3, address(OLD_TICKET)); } }],
  },
];

export async function sampleFile(sample: Sample) {
  const bytes = await bytesOf(sample.tx());
  const proof = sample.stop ? stopProof(sample.stop) : null;
  const approve = (changedBytes: Uint8Array, its = proof) => toApprove(changedBytes, sample.money, its);
  const { pay, receive } = sample.money;
  return {
    format: 1, name: sample.name, source: "invented", contracts_version: null, ...(sample.partner !== undefined && { blast_partner: sample.partner }),
    screen: {
      wallets: { sui: SENDER },
      pay: pay === undefined ? null : { asset_id: USDC, most_atoms: String(pay) },
      receive: receive === undefined ? null : { asset_id: USDC, least_atoms: String(receive), to: SENDER },
      highest_fee_usd: "0.00", slippage_bps: null, now_ms: Number(NOW), perp: sample.perp,
    },
    good: [
      { name: "as built", to_approve: approve(bytes) },
      ...(sample.pays ? [{ name: "paid from the address balance", to_approve: approve(await bytesOf(sample.tx(), "balance")) }] : []),
    ],
    refuse: [...EVERYWHERE, ...sample.refuse].map((refusal) => ({ name: refusal.name, check: refusal.check, to_approve: approve(changed(bytes, refusal), refusal.proof && stopProof(refusal.proof)) })),
  };
}

/** One worked example of a ticket's hash, step by step. */
function hashExample() {
  const example = (name: string, stop: StopTicket) => ({
    name, market: stop.market, ...stopProof(stop), details_bytes: Buffer.from(stopDetails(stop)).toString("hex"), hash: Buffer.from(stopHash(stop)).toString("hex"),
  });
  return {
    format: 1, name: "How a stop's hash is worked out",
    recipe: "blake2b with 32 bytes of output, over details_bytes. Those are the details in BCS, in the order given here, then the salt without a length.",
    examples: [
      example("stop loss and take profit on a long", stopOf()),
      example("only a stop loss", stopOf({ takeProfit: null })),
      example("a stop loss that pays Blast 0.05%, to an invented partner number", stopOf({ takeProfit: null, fee: { integratorId: 4_242, fee: 500_000 } })),
      example("only a take profit, on a short", stopOf({ direction: "short", stopLoss: null, takeProfit: 450n * WAD / 1000n })),
    ],
  };
}

/** How an account's id and its key's id follow from its number. */
const accountExample = {
  format: 1, name: "How the ids of an account and its owner key are worked out",
  recipe: "Sui's derived object id: the account from the registry and the account's number, the key from the account.",
  registry: REGISTRY.objectId, account_key_type: `${AFTERMATH_TYPES}::keys::AccountKey`, owner_key_type: ACCOUNT_CAP_TYPE.replace("::AuthorityCap<", "::AuthorityCapKey<"),
  examples: [ACCOUNT, OTHER_ACCOUNT].map(({ number, account, cap }) => ({ account_number: String(number), account_id: account.objectId, key_id: cap.objectId })),
};

export async function aftermathSamples(): Promise<ReadonlyMap<string, object>> {
  const files = await Promise.all(SAMPLES.map(async (sample) => [sample.file, await sampleFile(sample)] as const));
  return new Map<string, object>([...files, ["sui-aftermath-stop-hash", hashExample()], ["sui-aftermath-account-ids", accountExample]]);
}

export const decoded = (base64: string) => bcs.TransactionData.parse(fromBase64(base64)).V1!;
