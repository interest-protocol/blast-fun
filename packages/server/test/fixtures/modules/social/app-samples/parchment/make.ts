import type { ClientWithCoreApi } from "@mysten/sui/client";
import { Inputs, Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";
import { toBase64 } from "@mysten/sui/utils";

import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { endingAt } from "@blast/core/modules/sponsor/end-time.ts";
import { CLOCK, MARKETS, PACKAGES } from "@blast/server/modules/social/app-orders/perps/parchment/contracts.ts";
import { cancelTransaction, closeTransaction, openTransaction, withdrawTransaction, type Account, type Open } from "@blast/server/modules/social/app-orders/perps/parchment/transactions.ts";

/**
 * Sample transactions for the phone: good ones as the server builds them, and changed ones that it must refuse. Each
 * changed one differs in one thing and is still well formed. Every address is made up.
 */
type Data = ReturnType<Transaction["getData"]>;
type Change = Readonly<{ name: string; check: string; change: (data: Data) => void; ofEnd?: true }>;

const of = (byte: string) => `0x${byte.repeat(32)}`;
const [WALLET, SPONSOR, OTHER] = [of("a7"), of("5e"), of("c4")] as const;
const DIGEST = "11111111111111111111111111111111";
const MAINNET = "4btiuiMPvEENsttpZC7CZ53DruC3MAgfznDbASZ7DR6S";
const TESTNET = "69WiPg3DAQiwdxfncX6wYQ2siKwAe6L9BZthQea3JNMD";
const NOW = 1_798_410_000_000;
/** Every transaction for the phone stops by Sui's clock, 2.5 minutes after it was built. */
const ENDS_AT = NOW + 150_000;
const ASSET = `sui:${USDC_COIN_TYPE}`;
const market = (symbol: string) => MARKETS.find((candidate) => candidate.symbol === symbol)!;
const [BTC, ETH] = [market("BTC"), market("ETH")] as const;
const ACCOUNT: Account = { account: { objectId: of("ac"), initialSharedVersion: 1_200_000_000 }, cap: Inputs.ObjectRef({ objectId: of("ca"), version: "41", digest: DIGEST }) };
const ORDER = { objectId: of("0e"), initialSharedVersion: 1_200_000_001 };
const EXEC_FEE = 5_000n;
const OPEN: Open = { market: BTC, isLong: true, leverage: 100n, marginAtoms: 19_995_000n, depositAtoms: 20_000_000n, execFeeAtoms: EXEC_FEE, builder: null };

/** A wallet's USDC lies in coins, or in its address balance, or in both. The first steps of a deposit follow from that. */
const wallet = (coins: readonly number[], addressBalance: number) => ({
  core: {
    resolveTransactionPlugin: () => undefined,
    getBalance: async () => ({ balance: { coinType: USDC_COIN_TYPE, balance: String(coins.reduce((sum, coin) => sum + coin, addressBalance)), coinBalance: String(coins.reduce((sum, coin) => sum + coin, 0)), addressBalance: String(addressBalance) } }),
    listCoins: async () => ({ objects: coins.map((balance, index) => ({ objectId: of(`d${index}`), version: "11", digest: DIGEST, balance: String(balance), type: `0x2::coin::Coin<${USDC_COIN_TYPE}>` })), hasNextPage: false, cursor: null }),
  },
}) as unknown as ClientWithCoreApi;
const ONE_COIN = wallet([50_000_000], 0);
const OTHER_WALLETS = { "from the address balance": wallet([], 50_000_000), "from two coins and the address balance": wallet([9_000_000, 8_000_000], 5_000_000), "from a coin of exactly this much": wallet([20_000_000], 0) };

/** The built kind with its end and Blast's gas on it, as the sponsor returns it. */
async function sponsored(tx: Transaction, client = ONE_COIN): Promise<Data> {
  const kind = Transaction.fromKind(endingAt(await tx.build({ client, onlyTransactionKind: true }), ENDS_AT));
  const data = kind.getData();
  data.sender = WALLET;
  data.gasData = { owner: SPONSOR, price: "750", budget: "20000000", payment: [] };
  data.expiration = { $kind: "ValidDuring", ValidDuring: { minEpoch: "900", maxEpoch: "901", minTimestamp: null, maxTimestamp: null, chain: MAINNET, nonce: 7 } };
  return data;
}

const call = (data: Data, name: string) => {
  const found = data.commands.find((command) => command.MoveCall?.function === name)?.MoveCall;
  if (!found) throw new Error(`no call ${name}`);
  return found;
};
const position = (data: Data, name: string) => data.commands.findIndex((command) => command.MoveCall?.function === name);
/** The input's place. A shared object that is already there isn't added again, because Sui refuses that. */
function place(data: Data, input: Data["inputs"][number]): number {
  const id = input.Object?.SharedObject?.objectId;
  const known = id === undefined ? -1 : data.inputs.findIndex((other) => other.Object?.SharedObject?.objectId === id);
  return known === -1 ? data.inputs.push(input) - 1 : known;
}
/** Gives one argument of a call another input, so that nothing else that used the old one changes. */
function argument(data: Data, name: string, index: number, input: Data["inputs"][number]) {
  call(data, name).arguments[index] = { $kind: "Input", Input: place(data, input), type: input.$kind === "Pure" ? "pure" : "object" };
}
const pure = (make: (tx: Transaction) => unknown): Data["inputs"][number] => {
  const tx = new Transaction();
  make(tx);
  return tx.getData().inputs[0]!;
};
const u64 = (value: bigint) => pure((tx) => tx.pure.u64(value));
const address = (value: string) => pure((tx) => tx.pure.address(value));
const shared = (objectId: string, mutable: boolean, initialSharedVersion = 1_070_552_449) => Inputs.SharedObjectRef({ objectId, initialSharedVersion, mutable });
/** Puts commands before `at` and moves every later result reference along. */
function insert(data: Data, at: number, ...commands: Data["commands"]) {
  const move = (index: number) => (index >= at ? index + commands.length : index);
  const moved = JSON.parse(JSON.stringify(data.commands), (_key, value: Record<string, unknown>) => {
    if (value?.$kind === "Result") return { $kind: "Result", Result: move(value.Result as number) };
    if (value?.$kind === "NestedResult") {
      const [index, result] = value.NestedResult as [number, number];
      return { $kind: "NestedResult", NestedResult: [move(index), result] };
    }
    return value;
  }) as Data["commands"];
  data.commands = [...moved.slice(0, at), ...commands, ...moved.slice(at)];
}
function insertCall(data: Data, at: number, like: string, target: string, inputs: readonly Data["inputs"][number][], keep: readonly number[]) {
  const [packageId, module, name] = target.split("::") as [string, string, string];
  const { arguments: from, typeArguments } = call(data, like);
  const added = inputs.map((input) => ({ $kind: "Input" as const, Input: place(data, input) }));
  insert(data, at, { $kind: "MoveCall", MoveCall: { package: packageId, module, function: name, typeArguments, arguments: [...keep.map((index) => from[index]!), ...added] } } as Data["commands"][number]);
}

/** The same transaction with one thing changed. The end stays right and last, unless the change is of the end itself. */
function changed(good: Data, { change, ofEnd }: Change): Data {
  const data = structuredClone(good);
  const end = ofEnd ? [] : data.commands.splice(-3);
  change(data);
  if (!ofEnd) {
    const first = data.commands.length;
    end[1]!.MoveCall!.arguments[1] = { $kind: "Result", Result: first };
    end[2]!.MoveCall!.arguments[0] = { $kind: "Result", Result: first + 1 };
    data.commands.push(...end);
  }
  return data;
}

const everyTime: readonly Change[] = [
  { name: "another sender", check: "sender", change: (data) => { data.sender = of("b9"); } },
  { name: "this wallet pays the network fee", check: "fee_payer", change: (data) => { data.gasData.owner = WALLET; } },
  { name: "another network", check: "chain", change: (data) => { data.expiration!.ValidDuring!.chain = TESTNET; } },
  { name: "no time at which it stops", check: "end", ofEnd: true, change: (data) => { data.commands.splice(-3); } },
  { name: "a stop that comes too late", check: "end", ofEnd: true, change: (data) => argument(data, "checked_sub", 0, u64(BigInt(NOW + 600_000))) },
  { name: "the time is read but never tested", check: "end", ofEnd: true, change: (data) => { data.commands.splice(-1); } },
  { name: "something after the end", check: "end", ofEnd: true, change: (data) => { data.commands.push(structuredClone(data.commands.at(-4)!)); } },
  { name: "the end is tested against itself, not the clock", check: "end", ofEnd: true, change: (data) => { const left = call(data, "checked_sub"); left.arguments[1] = left.arguments[0]!; } },
  { name: "the network fee's coin goes to someone", check: "extra", change: (data) => { data.inputs.push(address(OTHER)); data.commands.push({ $kind: "TransferObjects", TransferObjects: { objects: [{ $kind: "GasCoin", GasCoin: true }], address: { $kind: "Input", Input: data.inputs.length - 1 } } }); } },
];
const program = (name: string, exchangeArgument = 0): readonly Change[] => [
  { name: "an unknown package", check: "program", change: (data) => { call(data, name).package = of("8a"); } },
  { name: "a known package with an unknown function", check: "program", change: (data) => { call(data, name).function = `${name}_as_delegate`; } },
  { name: "another exchange object", check: "program", change: (data) => argument(data, name, exchangeArgument, shared(of("8b"), true)) },
];
/** Rights for another key, by each function that gives them. `like` has the exchange, account, key and settings at `keep`. */
const otherKeys = (like: string, keep: readonly number[]): readonly Change[] => [
  { name: "another key may trade", check: "extra", change: (data) => insertCall(data, position(data, like), like, `${PACKAGES.core}::exchange::grant_delegate`, [address(OTHER), u64(1_900_000_000_000n), shared(CLOCK.objectId, false, CLOCK.initialSharedVersion)], keep) },
  { name: "another key may close positions", check: "extra", change: (data) => insertCall(data, position(data, like), like, `${PACKAGES.core}::exchange::grant_close_delegate`, [address(OTHER)], keep) },
];
/** The fee guard, and the empty coin that keeps the request from taking more. */
const request = (name: string, topUp: number): readonly Change[] => [
  { name: "nothing limits the fee of the request", check: "exec_fee", change: (data) => {
    const at = position(data, "assert_exec_fee_at_most");
    const kept = data.commands.splice(at, 1);
    if (kept.length !== 1) throw new Error("no fee guard");
    data.commands = JSON.parse(JSON.stringify(data.commands), (_key, value: Record<string, unknown>) => {
      if (value?.$kind === "Result" && (value.Result as number) > at) return { $kind: "Result", Result: (value.Result as number) - 1 };
      if (value?.$kind === "NestedResult" && (value.NestedResult as number[])[0]! > at) return { $kind: "NestedResult", NestedResult: [(value.NestedResult as number[])[0]! - 1, (value.NestedResult as number[])[1]!] };
      return value;
    }) as Data["commands"];
  } },
  { name: "the request may cost more than shown", check: "exec_fee", change: (data) => argument(data, "assert_exec_fee_at_most", 1, u64(5_000_000n)) },
  { name: "the fee limit names another market", check: "exec_fee", change: (data) => argument(data, "assert_exec_fee_at_most", 0, shared(ETH.objectId, false)) },
  { name: "a whole coin of the wallet goes along with the request", check: "pay_amount", change: (data) => argument(data, name, topUp, Inputs.ObjectRef({ objectId: of("d2"), version: "12", digest: DIGEST })) },
  { name: "another market", check: "market", change: (data) => argument(data, name, 1, shared(ETH.objectId, false)) },
  { name: "the request goes in twice", check: "extra", change: (data) => insert(data, position(data, name), structuredClone(data.commands[position(data, "zero")]!), { $kind: "MoveCall", MoveCall: { ...structuredClone(call(data, name)), arguments: call(data, name).arguments.map((given, index) => (index === topUp ? { $kind: "Result" as const, Result: position(data, name) } : given)) } } as Data["commands"][number]) },
];
const open: readonly Change[] = [
  ...everyTime, ...program("request_open"), ...request("request_open", 11),
  { name: "more leaves the wallet", check: "pay_amount", change: (data) => { data.inputs.push(u64(50_000_000n)); data.commands[0]!.SplitCoins!.amounts[0] = { $kind: "Input", Input: data.inputs.length - 1 }; } },
  { name: "the rest of the coin goes to someone else", check: "extra", change: (data) => { data.inputs.push(address(OTHER)); data.commands.push({ $kind: "TransferObjects", TransferObjects: { objects: [data.commands[0]!.SplitCoins!.coin], address: { $kind: "Input", Input: data.inputs.length - 1 } } }); } },
  { name: "another coin leaves", check: "asset", change: (data) => { call(data, "deposit").typeArguments = [`${of("d1")}::pepper::PEPPER`]; } },
  { name: "the other direction", check: "direction", change: (data) => argument(data, "request_open", 7, pure((tx) => tx.pure.bool(false))) },
  { name: "a higher leverage", check: "leverage", change: (data) => argument(data, "request_open", 6, u64(1_000n)) },
  { name: "less margin than shown", check: "margin", change: (data) => argument(data, "request_open", 5, u64(1_000_000n)) },
  { name: "a win may count on a part of the size", check: "win_size", change: (data) => argument(data, "request_open", 8, u64(3_000n)) },
  { name: "a fee for someone else", check: "blast_fee", change: (data) => argument(data, "request_open", 10, pure((tx) => tx.pure.option("u32", 77))) },
];
/** For a trade that pays Blast 1% of a win. The number is invented: the list has the real one once Blast is registered. */
const BUILDER = { id: 4_242, feeBps: 100 };
const u32 = (value: number) => pure((tx) => tx.pure.u32(value));
const openWithFee: readonly Change[] = [
  ...open.filter(({ check }) => check !== "blast_fee"),
  { name: "the fee goes to somebody else", check: "blast_fee", change: (data) => argument(data, "request_open", 10, pure((tx) => tx.pure.option("u32", 77))) },
  { name: "a higher most is allowed than shown", check: "fee_approval", change: (data) => argument(data, "approve_builder", 5, pure((tx) => tx.pure.u16(1_000))) },
  { name: "somebody else is allowed a fee", check: "fee_approval", change: (data) => argument(data, "approve_builder", 4, u32(77)) },
  { name: "somebody else is allowed a fee too", check: "fee_approval", change: (data) => insertCall(data, position(data, "approve_builder"), "approve_builder", `${PACKAGES.trade}::builder::approve_builder`, [u32(77), pure((tx) => tx.pure.u16(100))], [0, 1, 2, 3]) },
];
const close: readonly Change[] = [
  ...everyTime, ...program("request_close"), ...request("request_close", 7), ...otherKeys("request_close", [0, 2, 4, 3]),
  { name: "another position", check: "position", change: (data) => argument(data, "request_close", 5, u64(18_402n)) },
  { name: "another account", check: "account", change: (data) => argument(data, "request_close", 2, shared(of("ad"), true)) },
];
const partial: readonly Change[] = [
  ...everyTime, ...program("request_close_partial"), ...request("request_close_partial", 8), ...otherKeys("request_close_partial", [0, 2, 4, 3]),
  { name: "a larger part", check: "share", change: (data) => argument(data, "request_close_partial", 6, u64(9_000n)) },
  { name: "another position", check: "position", change: (data) => argument(data, "request_close_partial", 5, u64(18_402n)) },
];
const withdraw: readonly Change[] = [
  ...everyTime, ...program("withdraw"), ...otherKeys("withdraw", [0, 2, 1, 3]),
  { name: "another receiving address", check: "recipient", change: (data) => { data.inputs.push(address(OTHER)); data.commands.at(-1)!.TransferObjects!.address = { $kind: "Input", Input: data.inputs.length - 1 }; } },
  { name: "less comes back", check: "receive_amount", change: (data) => argument(data, "withdraw", 4, u64(1_000_000n)) },
  { name: "another account", check: "account", change: (data) => argument(data, "withdraw", 2, shared(of("ad"), false)) },
  { name: "a part goes to someone else", check: "extra", change: (data) => {
    data.inputs.push(u64(10_000_000n), address(OTHER));
    const last = data.commands.length - 1;
    const coin = data.commands[last]!.TransferObjects!.objects[0]!;
    data.commands.splice(last, 0, { $kind: "SplitCoins", SplitCoins: { coin, amounts: [{ $kind: "Input", Input: data.inputs.length - 2 }] } },
      { $kind: "TransferObjects", TransferObjects: { objects: [{ $kind: "NestedResult", NestedResult: [last, 0] }], address: { $kind: "Input", Input: data.inputs.length - 1 } } });
  } },
];
const cancel: readonly Change[] = [
  ...everyTime, ...program("cancel"), ...otherKeys("cancel", [0, 1, 3, 2]),
  { name: "another request", check: "order", change: (data) => argument(data, "cancel", 4, shared(of("0f"), true)) },
  { name: "another account", check: "account", change: (data) => argument(data, "cancel", 1, shared(of("ad"), true)) },
  { name: "money leaves the account in the same transaction", check: "extra", change: (data) => {
    insertCall(data, 1, "cancel", `${PACKAGES.core}::exchange::withdraw`, [u64(1_000_000n)], [0, 3, 1, 2]);
    data.inputs.push(address(OTHER));
    data.commands.push({ $kind: "TransferObjects", TransferObjects: { objects: [{ $kind: "Result", Result: 1 }], address: { $kind: "Input", Input: data.inputs.length - 1 } } });
  } },
];

const dollars = (atoms: bigint) => (Number(atoms) / 1e6).toFixed(2);
type Amounts = Readonly<{ pay: bigint; receive: bigint }>;

async function sample(name: string, perp: Readonly<Record<string, unknown>>, amounts: Amounts, tx: () => Transaction, changes: readonly Change[], partner?: number) {
  const good = await sponsored(tx());
  const others = amounts.pay === 0n ? [] : await Promise.all(Object.entries(OTHER_WALLETS).map(async ([from, client]) => ({ name: from, data: await sponsored(tx(), client) })));
  const approve = (data: Data) => {
    const bytes = TransactionDataBuilder.restore(data).build();
    return {
      step: 1, attempt: 1, approve_by_ms: NOW + 60_000, type: "sui_transaction", wallet_id: "sample-wallet", address: WALLET,
      bytes: toBase64(bytes), digest: TransactionDataBuilder.getDigestFromBytes(bytes),
      amounts: {
        pay: amounts.pay === 0n ? null : { asset_id: ASSET, atoms: String(amounts.pay) },
        receive: amounts.receive === 0n ? null : { asset_id: ASSET, min_atoms: String(amounts.receive), to: WALLET, promised: true },
      },
    };
  };
  return {
    format: 1, name, source: "invented", ...(partner !== undefined && { blast_partner: partner }),
    screen: {
      wallets: { sui: WALLET },
      pay: amounts.pay === 0n ? null : { asset_id: ASSET, most_atoms: String(amounts.pay) },
      receive: amounts.receive === 0n ? null : { asset_id: ASSET, least_atoms: String(amounts.receive), to: WALLET },
      highest_fee_usd: "0.00", slippage_bps: null, now_ms: NOW,
      perp: { venue: "parchment", ...perp },
    },
    good: [{ name: "as built", to_approve: approve(good) }, ...others.map(({ name: from, data }) => ({ name: from, to_approve: approve(data) }))],
    refuse: changes.map((one) => ({ name: one.name, check: one.check, to_approve: approve(changed(good, one)) })),
  };
}

const onOpen = { market_id: `parchment:${BTC.objectId}`, direction: "long", leverage: 100, margin_usd: "19.995", request_fee_usd: "0.005" };
const held = { account_id: ACCOUNT.account.objectId };
const closing = { ...held, position_id: "parchment:18401", market_id: `parchment:${BTC.objectId}`, direction: "long", request_fee_usd: "0.005" };

export async function makeSamples() {
  const none = { pay: 0n, receive: 0n };
  const paid = { pay: OPEN.depositAtoms, receive: 0n };
  const withFee: Open = { ...OPEN, builder: BUILDER };
  const fee = { partner: BUILDER.id, bps: BUILDER.feeBps, allows: BUILDER.feeBps };
  return {
    "sui-parchment-open-first": await sample("First trade on Parchment: account, deposit and open", { ...onOpen, new_account: true }, paid, () => openTransaction(WALLET, PACKAGES, null, OPEN, false), [
      ...open, ...otherKeys("request_open", [0, 2, 4, 3]),
      { name: "the money goes in, but the account is made in another package", check: "program", change: (data) => { call(data, "new_account").package = of("8a"); } },
    ]),
    "sui-parchment-open": await sample("Another trade on Parchment", { ...onOpen, ...held, new_account: false }, paid, () => openTransaction(WALLET, PACKAGES, ACCOUNT, OPEN, false), [
      ...open, ...otherKeys("request_open", [0, 2, 4, 3]),
      { name: "another account", check: "account", change: (data) => argument(data, "deposit", 2, shared(of("ad"), true)) },
    ]),
    "sui-parchment-fee-open-first": await sample("First trade on Parchment with Blast's fee: account, deposit, the most that Blast may take, and open", { ...onOpen, new_account: true, fee }, paid,
      () => openTransaction(WALLET, PACKAGES, null, withFee, true), [...openWithFee, ...otherKeys("request_open", [0, 2, 4, 3])], BUILDER.id),
    "sui-parchment-fee-open": await sample("Another trade on Parchment with Blast's fee", { ...onOpen, ...held, new_account: false, fee }, paid, () => openTransaction(WALLET, PACKAGES, ACCOUNT, withFee, true), [
      ...openWithFee, ...otherKeys("request_open", [0, 2, 4, 3]),
      { name: "another account", check: "account", change: (data) => argument(data, "deposit", 2, shared(of("ad"), true)) },
    ], BUILDER.id),
    "sui-parchment-close": await sample("Close a position on Parchment", { ...closing, share_bps: 10_000 }, none, () => closeTransaction(WALLET, PACKAGES, ACCOUNT, { market: BTC, positionId: 18_401n, shareBps: 10_000, execFeeAtoms: EXEC_FEE }, true), close),
    "sui-parchment-close-part": await sample("Close half of a position on Parchment", { ...closing, share_bps: 5_000 }, none, () => closeTransaction(WALLET, PACKAGES, ACCOUNT, { market: BTC, positionId: 18_401n, shareBps: 5_000, execFeeAtoms: EXEC_FEE }, true), partial),
    "sui-parchment-cancel": await sample("Take back a request on Parchment that nobody filled", { ...held, order_id: ORDER.objectId }, none, () => cancelTransaction(WALLET, PACKAGES, ACCOUNT, ORDER), cancel),
    "sui-parchment-withdraw": await sample("Take the dollars back from Parchment", { ...held, returns_usd: dollars(21_580_000n) }, { pay: 0n, receive: 21_580_000n }, () => withdrawTransaction(WALLET, PACKAGES, ACCOUNT, 21_580_000n), withdraw),
  };
}

if (import.meta.main) {
  const { writeFileSync } = await import("node:fs");
  for (const [name, content] of Object.entries(await makeSamples())) writeFileSync(new URL(`./${name}.json`, import.meta.url), `${JSON.stringify(content, null, 2)}\n`);
}
