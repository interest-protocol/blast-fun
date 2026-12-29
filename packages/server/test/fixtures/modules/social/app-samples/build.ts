import { bcs } from "@mysten/sui/bcs";
import { TransactionDataBuilder } from "@mysten/sui/transactions";
import { fromBase64, normalizeStructTag, normalizeSuiAddress, toBase64 } from "@mysten/sui/utils";
import { Env } from "@cetusprotocol/aggregator-sdk";

import type { BlastTradeFee } from "@blast/core/lib/blast-trade-fee.ts";
import { withdrawTransaction } from "@blast/core/lib/sui/withdraw-transaction.ts";
import { APP_CONTRACTS, tradeEnd, type NewerPackage } from "@blast/core/modules/sponsor/app-contracts.ts";
import { endingAt } from "@blast/core/modules/sponsor/end-time.ts";
import type { BatchTrade } from "@blast/core/modules/social/contracts/trade-batch.ts";
import { minOut } from "@blast/core/modules/social/trades/amounts.ts";
import { blastTradeFeeAtoms } from "@blast/core/lib/blast-trade-fee.ts";
import { SWAP_SLIPPAGE_BPS } from "@blast/server/modules/social/app-orders/sui/swap.ts";
import { wholeSwaps } from "@blast/server/modules/social/app-orders/sui/whole-swaps.ts";
import { createSemaphore } from "@blast/server/lib/concurrency.ts";
import { createAftermathDaoRouter } from "@blast/server/modules/social/trades/aftermath.ts";
import { createCetusTradeRouter, type TradeRoute, type TradeRouter } from "@blast/server/modules/social/trades/aggregator.ts";
import { sealTradeQuote, tradeQuoteKey } from "@blast/server/modules/social/trades/quote-token.ts";
import { buildTradeBatch } from "@blast/server/modules/social/trades/trade-batch.ts";
import { createTradeFixtureChain, TRADE_LAUNCH_ID, TRADE_MEME_TYPE } from "../../../../../../core/test/fixtures/launchpad/trade/trade-fixtures.ts";
import { NON_PRODUCTION_MANIFEST } from "../../../../../../core/test/fixtures/modules/launchpad-coin/manifest-fixtures.ts";
import { recordedPools, YUM, YUM_POOL } from "../trades/aftermath-fixtures.ts";
import { CURVES, NOW, padWorld, WALLET as PAD_WALLET, type CurveName } from "../app-orders/pads.ts";
import { balanceKey, offlineTradeChain, SUI, USDC } from "../trades/fixtures.ts";

/**
 * The Sui transactions the iPhone app's own check is tested against: each kind of order built by the server's builders
 * against offline objects, and copies with one thing changed that the phone must refuse. Every wallet, coin and pool is
 * made up. The format is the app servers' samples format, shared with the other chains.
 */

type Data = ReturnType<typeof bcs.TransactionData.parse>;
type V1 = NonNullable<Data["V1"]>;
type Kind = NonNullable<V1["kind"]["ProgrammableTransaction"]>;
type Amounts = Readonly<{
  pay: Readonly<{ asset_id: string; atoms: string }>;
  receive: Readonly<{ asset_id: string; min_atoms: string; to: string; promised: true }>;
}>;
type Refused = Readonly<{ name: string; check: string; change: (data: V1, kind: Kind) => void; /** The change is of the finished transaction, its end included. */ finished?: true }>;

const list = APP_CONTRACTS.get(1)!.sui;
const targetOf = (name: string) => list.trade.find(({ target }) => target.endsWith(name))!.target;
const packageOf = (name: string) => targetOf(name).split("::")[0]!;
const FEE: BlastTradeFee = { bps: list.blast_fee.parts_per_million / 100, ppm: list.blast_fee.parts_per_million, receiver: list.blast_fee.receiver };

const madeUp = (seed: string) => `0x${seed.repeat(32)}`;
const WALLET = madeUp("a7");
const OTHER = madeUp("b9");
const FRIEND = madeUp("c4");
const GAS_PAYER = madeUp("5e");
const COIN = normalizeStructTag(`${madeUp("d1")}::pepper::PEPPER`);
const OTHER_COIN = normalizeStructTag(`${madeUp("d2")}::salt::SALT`);
const UNKNOWN_PACKAGE = madeUp("e6");
const MAINNET = "4btiuiMPvEENsttpZC7CZ53DruC3MAgfznDbASZ7DR6S";
const TESTNET = "69WiPg3DAQiwdxfncX6wYQ2siKwAe6L9BZthQea3JNMD";
/** The server gives a trade 2.5 minutes; the phone takes no more than 3. */
const ENDS_AT = NOW + 150_000;
export const LATEST_END = NOW + 180_000;
const KEY = tradeQuoteKey("app-samples-offline-test-key-at-least-32-characters");
const OWNER = { accountId: "00000000-0000-4000-8000-000000000001", sender: WALLET };
const SLIPPAGE = 100;
const CLOCK = normalizeSuiAddress("0x6");

/** 3 USDC for a SUI, 2 coins of 6 decimals for a SUI atom's thousandth: round figures, so a reader can check them. */
const RATE: Readonly<Record<string, readonly [bigint, bigint]>> = {
  [`${SUI}>${USDC}`]: [3n, 1_000n], [`${USDC}>${SUI}`]: [1_000n, 3n],
  [`${SUI}>${COIN}`]: [2n, 1n], [`${COIN}>${SUI}`]: [1n, 2n],
};

/** Cetus and Bluefin through the listed packages, at the fixed rates; a coin's own pool is with SUI. */
function router(fee: BlastTradeFee | null): TradeRouter {
  const real = createCetusTradeRouter({ aggregator: { env: Env.Mainnet }, providers: ["CETUS", "BLUEFIN"], fee });
  return {
    ...real,
    async findRoute({ from, target, amount }) {
      const hops = from === USDC && target === COIN ? [USDC, SUI, COIN] : from === COIN && target === USDC ? [COIN, SUI, USDC] : [from, target];
      let held = amount;
      const paths = hops.slice(1).map((next, at) => {
        const [out, per] = RATE[`${hops[at]!}>${next}`]!;
        const bluefin = next === COIN || hops[at] === COIN;
        const leg = {
          poolId: madeUp(bluefin ? "f2" : "f1"), provider: bluefin ? "BLUEFIN" : "CETUS", direction: next !== COIN, from: hops[at]!, target: next, feeRate: "0.0025",
          amountIn: held, amountOut: held * out / per, publishedAt: packageOf(bluefin ? "::bluefin::swap" : "::cetus::swap"),
        };
        held = leg.amountOut;
        return leg;
      });
      const blastFee = blastTradeFeeAtoms(held, fee);
      return { status: "route", route: { requestId: "sample", amountIn: amount, amountOut: held - blastFee, blastFee, paths, aggregatorPackage: packageOf("::router::confirm_swap_v3"), deviationRatio: null } };
    },
  };
}

/** The offline launch's identities as the live ones, all 32 bytes long. */
const LIVE_IDS = [
  [NON_PRODUCTION_MANIFEST.packages.launchpad.packageId, packageOf("::launch::buy")],
  [NON_PRODUCTION_MANIFEST.sharedObjects.launchpad.packageVersion.objectId, list.trade[0]!.arguments[1]!.object!],
  [NON_PRODUCTION_MANIFEST.sharedObjects.launchpad.runtimeConfig.objectId, list.trade[0]!.arguments[2]!.object!],
] as const;
function liveIds(kind: Uint8Array): Uint8Array {
  const hex = LIVE_IDS.reduce((text, [test, live]) => text.replaceAll(normalizeSuiAddress(test).slice(2), live.slice(2)), Buffer.from(kind).toString("hex"));
  const live = bcs.TransactionKind.parse(Buffer.from(hex, "hex"));
  // Sui gives its clock only to read. Offline, every object of a swap counts as changed.
  for (const { Object: object } of live.ProgrammableTransaction!.inputs) if (object?.SharedObject?.objectId === CLOCK) object.SharedObject.mutable = false;
  return bcs.TransactionKind.serialize(live).toBytes();
}

async function chainWith(curveQuote: string) {
  const held = Object.fromEntries([SUI, USDC, COIN, YUM, TRADE_MEME_TYPE].map((type) => [balanceKey(WALLET, type), 10n ** 15n]));
  const offline = offlineTradeChain({ balances: held });
  const curve = createTradeFixtureChain({ quoteType: curveQuote });
  const core = {
    ...curve.client.core,
    getBalance: offline.client.core.getBalance,
    getMoveFunction: offline.client.core.getMoveFunction,
    resolveTransactionPlugin: offline.client.core.resolveTransactionPlugin,
    listCoins: offline.client.core.listCoins,
    async getObjects(input: { objectIds: string[] }) {
      const [found, other] = [await curve.client.core.getObjects(input), await offline.client.core.getObjects(input)];
      return { objects: found.objects.map((object, at) => (object instanceof Error ? other.objects[at]! : object)) };
    },
  };
  return { ...offline, client: { core } as typeof offline.client };
}

type Order = Readonly<{ pay: string; receive: string; amount: bigint; curveQuote?: string; aftermath?: boolean }>;

/** One order as the server builds it: the kind, and what the person pays and gets at least. */
async function trade({ pay, receive, amount, curveQuote, aftermath }: Order) {
  const fee = curveQuote || receive === USDC ? null : FEE;
  const own = aftermath ? createAftermathDaoRouter({ pools: recordedPools(), base: router(null), fee }) : router(fee);
  const chain = await chainWith(curveQuote ?? SUI);
  const quote = async (from: string, target: string, side: "buy" | "sell") => {
    const answer = await own.findRoute({ from, target, amount, byAmountIn: true, aftermath: aftermath ? { coinType: YUM, poolId: YUM_POOL } : null });
    if (answer.status !== "route") throw new Error(answer.status);
    const route: TradeRoute = answer.route;
    const slippageBps = curveQuote ? SWAP_SLIPPAGE_BPS : SLIPPAGE;
    return sealTradeQuote(KEY, {
      ...OWNER, side, inCoin: from, outCoin: target, amountIn: amount, amountOut: route.amountOut, minOut: minOut(route.amountOut, slippageBps), slippageBps,
      priceImpactBps: 0, blastFeeBps: fee?.bps ?? 0, issuedAtMs: NOW, expiresAtMs: NOW + 20_000, route,
    });
  };
  const sale = { kind: "sale" as const, coin_type: pay, amount: amount.toString(), min_out: "1", payout: "usdc" as const, slippage_bps: SLIPPAGE };
  let asked: BatchTrade;
  if (curveQuote && pay === TRADE_MEME_TYPE) asked = { ...sale, launch_id: TRADE_LAUNCH_ID };
  else if (curveQuote) asked = { kind: "curve_buy", coin_type: receive, launch_id: TRADE_LAUNCH_ID, min_out: "1000", ...(curveQuote === pay ? { amount: amount.toString() } : { quote_id: await quote(pay, curveQuote, "sell") }) };
  else asked = receive === USDC ? sale : { kind: "quote", coin_type: receive, quote_id: await quote(pay, receive, "buy") };
  const build = (order: BatchTrade) => buildTradeBatch({
    chain, router: wholeSwaps(own, pay), spendsWholeSwap: true, quoteKey: KEY, manifest: NON_PRODUCTION_MANIFEST, mode: "non-production", now: () => NOW,
    tradeCoins: async (types) => new Map(types.map((type) => [type, { aftermathPool: aftermath ? YUM_POOL : null }])),
    slots: createSemaphore(4), gasCapMist: 300_000_000n,
  }, { trades: [order] }, OWNER);
  // A curve buy holds the person's least amount of the coin, which is of what the curve gives now.
  const now = asked.kind === "curve_buy" ? (await build(asked)).trades[0] : null;
  const batch = await build(now ? { ...asked, min_out: minOut(BigInt(now.expected_out), SLIPPAGE).toString() } as BatchTrade : asked);
  if (!batch.kind) throw new Error(JSON.stringify(batch.left_out));
  return { kind: liveIds(batch.kind.sponsored), least: batch.trades[0]!.min_out };
}

const assetId = (type: string) => `sui:${type}`;

/** An amount, not a rate, so only the phone can hold it to the price on the screen. */
export const AFTERMATH_FEE_AMOUNT = "a higher Blast fee in its own transfer";

/** Blast's gas on the kind, as the sponsor puts it. */
function sponsored(kind: Uint8Array): Uint8Array {
  return bcs.TransactionData.serialize({ V1: {
    kind: bcs.TransactionKind.parse(kind), sender: WALLET,
    gasData: { payment: [], owner: GAS_PAYER, price: "750", budget: "20000000" },
    expiration: { ValidDuring: { minEpoch: "900", maxEpoch: "901", minTimestamp: null, maxTimestamp: null, chain: MAINNET, nonce: 7 } },
  } }).toBytes();
}

function toApprove(bytes: Uint8Array, amounts: Amounts, newerPackage?: NewerPackage) {
  return {
    step: 1, attempt: 1, approve_by_ms: NOW + 60_000, type: "sui_transaction", wallet_id: "sample-wallet", address: WALLET,
    bytes: toBase64(bytes), digest: TransactionDataBuilder.getDigestFromBytes(bytes), amounts, ...(newerPackage && { newer_package: newerPackage }),
  };
}

const callAt = (kind: Kind, name: string) => kind.commands.find(({ MoveCall: call }) => call && `${call.module}::${call.function}` === name)?.MoveCall;
const callOf = (kind: Kind, name: string) => callAt(kind, name) ?? (() => { throw new Error(`no ${name}`); })();
const setPure = (kind: Kind, argument: { Input?: number }, bytes: Uint8Array) => { kind.inputs[argument.Input!]!.Pure!.bytes = toBase64(bytes); };
const readU64 = (kind: Kind, argument: { Input?: number }) => BigInt(bcs.u64().fromBase64(kind.inputs[argument.Input!]!.Pure!.bytes));
const setU64 = (kind: Kind, argument: { Input?: number }, change: (now: bigint) => bigint) => setPure(kind, argument, bcs.u64().serialize(change(readU64(kind, argument))).toBytes());
const addressInput = (kind: Kind, address: string) => ({ $kind: "Input" as const, Input: kind.inputs.push({ $kind: "Pure", Pure: { bytes: bcs.Address.serialize(address).toBase64() } }) - 1 });
const nineTenths = (amount: bigint) => amount * 9n / 10n;
const lastTransfer = (kind: Kind) => kind.commands.at(-1)!.TransferObjects!;
const replaceType = (kind: Kind, from: string, to: string) => kind.commands.forEach(({ MoveCall: call }) => {
  if (call) call.typeArguments = call.typeArguments.map((type) => (normalizeStructTag(type) === from ? to : type));
});
const firstSplit = (kind: Kind) => kind.commands.find(({ SplitCoins: split }) => split)!.SplitCoins!;
/** The place that holds the person to the least amount, by kind of trade. */
function leastArgument(kind: Kind, receive: string): { Input?: number } {
  // A `SplitCoins` merged straight back, just before the last transfer, holds whatever came out to that amount.
  if (kind.commands.at(-2)?.MergeCoins && kind.commands.at(-3)?.SplitCoins) return kind.commands.at(-3)!.SplitCoins!.amounts[0]!;
  if (receive === TRADE_MEME_TYPE) return callOf(kind, "launch::buy").arguments[4]!;
  return callAt(kind, "swap::swap_exact_in")?.arguments[8] ?? callAt(kind, "launch::sell")?.arguments[4] ?? callOf(kind, "router::new_swap_context_v3").arguments[3]!;
}

const feeTransfer = (kind: Kind) => kind.commands.findIndex(({ TransferObjects: sent }, at) => sent && at < kind.commands.length - 1);
export const FEE_ON_SALE = "a Blast fee on a sale, in its own transfer";
/** Puts commands before the one at `at`. What later commands take from others keeps pointing at the same ones. */
function insertAt(kind: Kind, at: number, added: Kind["commands"]): void {
  const moved = (place: number) => (place >= at ? place + added.length : place);
  const later = JSON.parse(JSON.stringify(kind.commands.splice(at)), (key, value: unknown) => {
    if (key === "Result") return moved(value as number);
    return key === "NestedResult" ? [moved((value as number[])[0]!), (value as number[])[1]] : value;
  }) as Kind["commands"];
  kind.commands.push(...added, ...later);
}
/** One atom of what a sale gives goes to Blast, and the person still gets the least amount: only the fee is wrong. */
const feeOnSale: Refused = { name: FEE_ON_SALE, check: "blast_fee", change: (_, own) => {
  const held = own.commands.at(-2)?.MergeCoins && own.commands.at(-3)?.SplitCoins;
  const at = own.commands.length - (held ? own.commands.at(-4)?.MoveCall?.function === "value" ? 4 : 3 : 1);
  // Without a check at the end, the swap or the curve holds the least amount, before the fee is gone.
  if (!held) setU64(own, leastArgument(own, USDC), (now) => now + 1n);
  const amount = { $kind: "Input" as const, Input: own.inputs.push({ $kind: "Pure", Pure: { bytes: bcs.u64().serialize(1n).toBase64() } }) - 1 };
  insertAt(own, at, [
    { $kind: "SplitCoins", SplitCoins: { coin: lastTransfer(own).objects[0]!, amounts: [amount] } },
    { $kind: "TransferObjects", TransferObjects: { objects: [{ $kind: "NestedResult", NestedResult: [at, 0] }], address: addressInput(own, FEE.receiver) } },
  ]);
} };

/** The buy or the sale on another launchpad's curve. */
const PAD_CALLS = APP_CONTRACTS.get(2)!.sui.launchpads!.flatMap(({ trade: calls }) => calls).filter(({ target }) => /::(buy|sell)$/.test(target));
const padCallOf = (kind: Kind) => kind.commands.find(({ MoveCall: call }) => call && PAD_CALLS.some(({ target }) => target === `${call.package}::${call.module}::${call.function}`))?.MoveCall;
/** The made-up package that a launchpad's upgrade put in place of the listed one. */
const NEWER_PACKAGE = madeUp("8d");
/** The same bytes with one package for another. Ids are 32 bytes, so nothing else can hold one. */
const swapPackage = (bytes: Uint8Array, from: string, to: string) => new Uint8Array(Buffer.from(Buffer.from(bytes).toString("hex").replaceAll(from.slice(2), to.slice(2)), "hex"));

function padRefusals(kind: Kind): readonly Refused[] {
  const { package: id, module, function: name } = padCallOf(kind)!;
  const listed = PAD_CALLS.find(({ target }) => target === `${id}::${module}::${name}`)!.arguments;
  const refused: Refused[] = [
    { name: "a referral for the launchpad", check: "program", change: (_, own) => {
      const referral = padCallOf(own)!.arguments[listed.findIndex((argument) => argument.name === "referral")]!;
      setPure(own, referral, bcs.option(bcs.Address).serialize(OTHER).toBytes());
    } },
    { name: "a second trade on the launchpad", check: "extra", change: (_, own) => {
      own.commands.push({ $kind: "MoveCall", MoveCall: structuredClone(padCallOf(own)!) });
    } },
  ];
  refused.push({ name: "an object of the wallet goes to the launchpad", check: "extra", change: (_, own) => {
    const object = { objectId: madeUp("98"), version: "11", digest: MAINNET };
    padCallOf(own)!.arguments[listed.findIndex((argument) => argument.name === "coin_in")] = { $kind: "Input", Input: own.inputs.push({ $kind: "Object", Object: { $kind: "ImmOrOwnedObject", ImmOrOwnedObject: object } }) - 1 };
  } }, { name: "nothing holds the trade to the least amount at its end", check: "receive_amount", change: (_, own) => { own.commands.splice(-3, 2); } });
  const settings = listed.findIndex(({ object }) => object && object !== normalizeSuiAddress("0x6"));
  if (settings !== -1) refused.push({ name: "another settings object for the launchpad", check: "program", change: (_, own) => {
    own.inputs[padCallOf(own)!.arguments[settings]!.Input!]!.Object!.SharedObject!.objectId = madeUp("f9");
  } });
  if (feeTransfer(kind) !== -1) refused.push(
    { name: "a higher Blast fee", check: "blast_fee", change: (_, own) => setU64(own, own.commands[feeTransfer(own) - 1]!.SplitCoins!.amounts[0]!, (now) => now * 10n) },
    { name: "a fee to another address", check: "blast_fee", change: (_, own) => { own.commands[feeTransfer(own)]!.TransferObjects!.address = addressInput(own, OTHER); } },
  );
  return refused;
}

/** What is wrong for every kind of transaction. */
const always = (pay: string): readonly Refused[] => [
  { name: "another sender", check: "sender", change: (data) => { data.sender = OTHER; } },
  { name: "this wallet pays the network fee", check: "fee_payer", change: (data) => { data.gasData.owner = WALLET; } },
  { name: "another network", check: "chain", change: (data) => { data.expiration.ValidDuring!.chain = TESTNET; } },
  { name: "no end, so a signed one could run at any time", check: "expiry", change: (data) => { data.expiration = { $kind: "None", None: true }; } },
  { name: "an end without a beginning", check: "expiry", change: (data) => { data.expiration = { $kind: "Epoch", Epoch: 901 }; } },
  { name: "valid for more than two epochs", check: "expiry", change: (data) => { data.expiration.ValidDuring!.maxEpoch = "902"; } },
  { name: "another receiving address", check: "recipient", change: (_, kind) => { lastTransfer(kind).address = addressInput(kind, OTHER); } },
  { name: "more leaves the wallet", check: "pay_amount", change: (_, kind) => setU64(kind, firstSplit(kind).amounts[0]!, (now) => now * 2n) },
  { name: "the rest of the coin goes to someone else", check: "extra", change: (_, kind) => {
    kind.commands.push({ $kind: "TransferObjects", TransferObjects: { objects: [firstSplit(kind).coin], address: addressInput(kind, OTHER) } });
  } },
  { name: "another coin leaves", check: "asset", change: (_, kind) => replaceType(kind, pay, OTHER_COIN) },
];

const endCalls = (own: Kind) => own.commands.slice(-3).map(({ MoveCall: call }) => call!);

function tradeRefusals(kind: Kind, { pay, receive }: Order): readonly Refused[] {
  const has = (name: string) => callAt(kind, name) !== undefined;
  const first = kind.commands.find(({ MoveCall: call }) => call)!.MoveCall!;
  const pad = padCallOf(kind) !== undefined;
  const refused: Refused[] = [
    ...always(pay),
    ...(pad ? padRefusals(kind) : []),
    ...(pad && first !== padCallOf(kind) ? [{ name: "an unknown package for the launchpad", check: "program", change: (_: V1, own: Kind) => { padCallOf(own)!.package = UNKNOWN_PACKAGE; } }] : []),
    { name: "another coin comes back", check: "asset", change: (_, own) => replaceType(own, receive, OTHER_COIN) },
    { name: "less comes back", check: "receive_amount", change: (_, own) => setU64(own, leastArgument(own, receive), nineTenths) },
    { name: "an unknown package with a known function name", check: "program", change: (_, own) => { callOf(own, `${first.module}::${first.function}`).package = UNKNOWN_PACKAGE; } },
    { name: "a known package with an unknown function", check: "program", change: (_, own) => { callOf(own, `${first.module}::${first.function}`).function = "anything"; } },
    { name: "the coin is sent by a call that does not say where to", check: "program", change: (_, own) => {
      const sent = lastTransfer(own).objects[0]!;
      own.commands.pop();
      own.commands.push({ $kind: "MoveCall", MoveCall: { package: packageOf("::router::confirm_swap_v3"), module: "router", function: "transfer_or_destroy_coin", typeArguments: [receive], arguments: [sent] } });
    } },
  ];
  if (has("cetus::swap")) refused.push({ name: "another settings object for the exchange", check: "program", change: (_, own) => {
    const input = own.inputs[callOf(own, "cetus::swap").arguments[1]!.Input!]!;
    input.Object!.SharedObject!.objectId = madeUp("f9");
  } });
  if (has("launch::buy") || has("launch::sell")) refused.push({ name: "another settings object for the launch", check: "program", change: (_, own) => {
    own.inputs[(callAt(own, "launch::buy") ?? callOf(own, "launch::sell")).arguments[2]!.Input!]!.Object!.SharedObject!.objectId = madeUp("f9");
  } });
  if (receive === USDC) refused.push(feeOnSale);
  // An Aftermath buy pays Blast's fee in its own transfer, from a split of what came out.
  if (has("swap::swap_exact_in") && receive !== USDC) {
    refused.push(
      { name: AFTERMATH_FEE_AMOUNT, check: "blast_fee", change: (_, own) => setU64(own, own.commands[feeTransfer(own) - 1]!.SplitCoins!.amounts[0]!, (now) => now * 10n) },
      { name: "the Blast fee is sent to another address", check: "blast_fee", change: (_, own) => { own.commands[feeTransfer(own)]!.TransferObjects!.address = addressInput(own, OTHER); } },
    );
  }
  if (has("router::new_swap_context_v3")) {
    const context = (own: Kind) => callOf(own, "router::new_swap_context_v3").arguments;
    refused.push({ name: "a higher Blast fee", check: "blast_fee", change: (_, own) => {
      setPure(own, context(own)[6]!, bcs.u32().serialize(30_000).toBytes());
      setPure(own, context(own)[7]!, bcs.Address.serialize(FEE.receiver).toBytes());
    } }, { name: "a fee to another address", check: "blast_fee", change: (_, own) => {
      setPure(own, context(own)[6]!, bcs.u32().serialize(FEE.ppm).toBytes());
      setPure(own, context(own)[7]!, bcs.Address.serialize(OTHER).toBytes());
    } });
    if (receive === USDC) refused.push({ name: "a Blast fee on a sale, in the swap", check: "blast_fee", change: (_, own) => {
      setPure(own, context(own)[6]!, bcs.u32().serialize(FEE.ppm).toBytes());
      setPure(own, context(own)[7]!, bcs.Address.serialize(FEE.receiver).toBytes());
    } });
    // Only where the swap itself holds the person to the least amount and takes the coin on the screen.
    if (!pad && !has("launch::buy") && !has("launch::sell") && !has("swap::swap_exact_in")) refused.push({ name: "the price was made for a larger amount, which lowers the least amount", check: "receive_amount", change: (_, own) => setU64(own, context(own)[2]!, (now) => now * 2n) });
  }
  return [...refused,
    { name: "no time at which it stops", check: "end", finished: true, change: (_, own) => { own.commands.splice(-3); } },
    { name: "a stop that comes too late", check: "end", finished: true, change: (_, own) => setU64(own, endCalls(own)[1]!.arguments[0]!, () => BigInt(NOW + 600_000)) },
    { name: "the time is read but never tested", check: "end", finished: true, change: (_, own) => { own.commands.splice(-1); } },
    { name: "something after the end", check: "end", finished: true, change: (_, own) => { own.commands.push(own.commands.at(-4)!); } },
    { name: "the end is tested against itself, not the clock", check: "end", finished: true, change: (_, own) => { const [, left] = endCalls(own); left!.arguments[1] = left!.arguments[0]!; } },
  ];
}

const withdrawRefusals = (pay: string): readonly Refused[] => [
  ...always(pay),
  { name: "the coin's type is not named", check: "asset", change: (_, kind) => {
    const at = kind.commands.findIndex(({ MoveCall: call }) => call?.function === "value");
    if (at !== kind.commands.length - 2) throw new Error("the type is named just before the transfer");
    kind.commands.splice(at, 1);
  } },
  { name: "the type is named for another coin object", check: "asset", change: (_, kind) => {
    const other = { $kind: "Input" as const, Input: kind.inputs.push({ $kind: "Object", Object: { $kind: "ImmOrOwnedObject", ImmOrOwnedObject: { objectId: madeUp("99"), version: "11", digest: MAINNET } } }) - 1 };
    callOf(kind, "coin::value").arguments = [other];
  } },
  { name: "an unknown package", check: "program", change: (_, kind) => { callOf(kind, "coin::value").package = UNKNOWN_PACKAGE; } },
  { name: "no time at which it stops", check: "end", finished: true, change: (_, kind) => { kind.commands.splice(-3); } },
  { name: "a stop that comes too late", check: "end", finished: true, change: (_, kind) => setU64(kind, endCalls(kind)[1]!.arguments[0]!, () => BigInt(NOW + 600_000)) },
  { name: "the transfer comes after the end", check: "end", finished: true, change: (_, kind) => {
    const [transfer] = kind.commands.splice(-4, 1);
    movedBy(kind, -1);
    kind.commands.push(transfer!);
  } },
  { name: "it ends twice", check: "end", finished: true, change: (_, kind) => {
    kind.commands.push(...structuredClone(kind.commands.slice(-3)));
    movedBy(kind, 3);
  } },
  { name: "the end is tested against itself, not the clock", check: "end", finished: true, change: (_, kind) => { const [, left] = endCalls(kind); left!.arguments[1] = left!.arguments[0]!; } },
];
/** The last three calls feed each other by their number, so it changes with their place. */
function movedBy(kind: Kind, places: number): void {
  for (const { arguments: given } of endCalls(kind)) given.forEach((argument, at) => { if (argument.$kind === "Result") given[at] = { $kind: "Result", Result: argument.Result + places }; });
}

const usdcRefusals: readonly Refused[] = [
  ...always(USDC).filter(({ check }) => check === "sender" || check === "chain" || check === "expiry"),
  { name: "another wallet pays the network fee", check: "fee_payer", change: (data) => { data.gasData.owner = OTHER; } },
  { name: "a network fee", check: "fee_payer", change: (data) => { data.gasData.price = "750"; data.gasData.budget = "20000000"; } },
  { name: "another receiving address", check: "recipient", change: (_, kind) => setPure(kind, callOf(kind, "balance::send_funds").arguments[1]!, bcs.Address.serialize(OTHER).toBytes()) },
  { name: "another coin leaves", check: "asset", change: (_, kind) => replaceType(kind, USDC, OTHER_COIN) },
  { name: "more leaves the wallet", check: "pay_amount", change: (_, kind) => {
    const input = kind.inputs.find(({ FundsWithdrawal: withdrawal }) => withdrawal)!.FundsWithdrawal!;
    input.reservation = { $kind: "MaxAmountU64", MaxAmountU64: "40000000" };
  } },
  { name: "a time at which it stops, which USDC can't have", check: "end", change: (_, kind) => {
    const ended = endingAt(bcs.TransactionKind.serialize({ ProgrammableTransaction: kind }).toBytes(), ENDS_AT);
    Object.assign(kind, bcs.TransactionKind.parse(ended).ProgrammableTransaction!);
  } },
  { name: "an unknown package", check: "program", change: (_, kind) => { callOf(kind, "balance::send_funds").package = UNKNOWN_PACKAGE; } },
];

function sample(name: string, bytes: Uint8Array, amounts: Amounts, refusals: (kind: Kind) => readonly Refused[], slippageBps: number | null = null, contractsVersion = 1, ends = slippageBps !== null) {
  // A trade has a price limit. A trade, and a withdrawal of another coin than USDC, ends in minutes.
  const finish = (unfinished: Uint8Array) => {
    if (!ends) return unfinished;
    const data = bcs.TransactionData.parse(unfinished).V1!;
    return bcs.TransactionData.serialize({ V1: { ...data, kind: bcs.TransactionKind.parse(endingAt(bcs.TransactionKind.serialize(data.kind).toBytes(), ENDS_AT)) } }).toBytes();
  };
  // A trade that the app's own order code built has its end already. The changes are made without it.
  const whole = bcs.TransactionData.parse(bytes).V1!;
  const ended = tradeEnd(whole.kind, contractsVersion);
  const lastCalls = whole.kind.ProgrammableTransaction!.commands.slice(-3);
  // Its time, and a clock that nothing else uses, stand last among the inputs.
  const inputs = ended ? ended.rest.inputs.slice(0, lastCalls[1]!.MoveCall!.arguments[0]!.Input) : [];
  const open = ended ? bcs.TransactionData.serialize({ V1: { ...whole, kind: { ProgrammableTransaction: { ...ended.rest, inputs } } } }).toBytes() : bytes;
  const built = ended ? bytes : finish(bytes);
  const parsed = (from = open) => {
    const data = bcs.TransactionData.parse(from).V1!;
    return { data, kind: data.kind.ProgrammableTransaction! };
  };
  return {
    format: 1, name, source: "invented", contracts_version: contractsVersion,
    screen: {
      wallets: { sui: WALLET },
      pay: { asset_id: amounts.pay.asset_id, most_atoms: amounts.pay.atoms },
      receive: { asset_id: amounts.receive.asset_id, least_atoms: amounts.receive.min_atoms, to: amounts.receive.to },
      highest_fee_usd: "0.00",
      slippage_bps: slippageBps,
      now_ms: NOW,
    },
    good: [{ name: "as built", to_approve: toApprove(built, amounts) }],
    refuse: refusals(parsed().kind).map(({ name: changed, check, change, finished }) => {
      const { data, kind } = parsed(finished ? built : open);
      change(data, kind);
      const made = bcs.TransactionData.serialize({ V1: data }).toBytes();
      return { name: changed, check, to_approve: toApprove(finished ? made : finish(made), amounts) };
    }),
  };
}

const USDC_20 = 20_000_000n;
const TRADES: Readonly<Record<string, Order & { name: string }>> = {
  "sui-buy-launch": { name: "Buy a coin on its launch curve, which takes SUI", pay: USDC, receive: TRADE_MEME_TYPE, amount: USDC_20, curveQuote: SUI },
  "sui-sell-launch": { name: "Sell a coin on its launch curve, which pays SUI", pay: TRADE_MEME_TYPE, receive: USDC, amount: 10_000_000_000n, curveQuote: SUI },
  "sui-buy-launch-usdc": { name: "Buy a coin on its launch curve, which takes USDC", pay: USDC, receive: TRADE_MEME_TYPE, amount: USDC_20, curveQuote: USDC },
  "sui-sell-launch-usdc": { name: "Sell a coin on its launch curve, which pays USDC", pay: TRADE_MEME_TYPE, receive: USDC, amount: 1_000_000_000n, curveQuote: USDC },
  "sui-buy-coin": { name: "Buy a coin through Cetus and Bluefin", pay: USDC, receive: COIN, amount: USDC_20 },
  "sui-sell-coin": { name: "Sell a coin through Bluefin and Cetus", pay: COIN, receive: USDC, amount: 13_000_000_000n },
  "sui-buy-coin-aftermath": { name: "Buy a coin through Cetus and Aftermath", pay: USDC, receive: YUM, amount: USDC_20, aftermath: true },
  "sui-sell-coin-aftermath": { name: "Sell a coin through Aftermath and Cetus", pay: YUM, receive: USDC, amount: 1_000_000_000_000n, aftermath: true },
};

const PADS: Readonly<Record<CurveName, readonly [file: string, words: string]>> = {
  popular_sui: ["popular", "Popular, whose curve takes SUI"],
  popular_usdc: ["popular-usdc", "Popular, whose curve takes USDC"],
  suipump_first: ["suipump-1", "SuiPump, first contract"],
  suipump_second: ["suipump-2", "SuiPump, second contract"],
  suipump_third: ["suipump-3", "SuiPump, third contract"],
};

/** The trade as it is after the launchpad upgraded its contract: the same calls in the newer package, which `newer_package` names. */
function upgraded(file: ReturnType<typeof sample>, listed: string) {
  const newer = { listed, used: NEWER_PACKAGE };
  const swap = ({ to_approve }: (typeof file)["good"][number], mark: NewerPackage | undefined = newer) =>
    toApprove(swapPackage(fromBase64(to_approve.bytes), listed, NEWER_PACKAGE), to_approve.amounts, mark);
  const [good] = file.good;
  return {
    ...file, name: `${file.name}, after an upgrade`,
    good: [{ name: "as built", to_approve: swap(good!) }],
    refuse: [
      ...file.refuse.map((changed) => ({ ...changed, to_approve: swap(changed) })),
      { name: "the newer package is not named", check: "program", to_approve: toApprove(fromBase64(swap(good!).bytes), good!.to_approve.amounts) },
      { name: "another package is named than the one called", check: "program", to_approve: swap(good!, { listed, used: UNKNOWN_PACKAGE }) },
    ],
  };
}
/** Of these the samples also hold the trade after an upgrade. */
const UPGRADED: readonly CurveName[] = ["popular_sui", "popular_usdc", "suipump_third"];

/** Every sample of the launchpads by name. */
async function padSamples() {
  const files: Record<string, ReturnType<typeof sample>> = {};
  const signal = new AbortController().signal;
  for (const [curve, [file, words]] of Object.entries(PADS) as [CurveName, (typeof PADS)[CurveName]][]) for (const side of ["buy", "sell"] as const) {
    const { trades, ask, reserved } = padWorld(curve);
    const asked = ask(side);
    const price = await trades.price(asked, signal);
    if (!price || "refused" in price) throw new Error(`${file}: no price`);
    await trades.build({ ...asked, sender: PAD_WALLET, minReceiveAtoms: price.minReceiveAtoms }, signal);
    const coin = CURVES[curve].coinType;
    const [pay, receive] = side === "buy" ? [USDC, coin] : [coin, USDC];
    files[`sui-${side}-${file}`] = sample(`${side === "buy" ? "Buy" : "Sell"} a coin on ${words}`, sponsored(reserved[0]!), {
      pay: { asset_id: assetId(pay), atoms: asked.payAtoms.toString() },
      receive: { asset_id: assetId(receive), min_atoms: price.minReceiveAtoms.toString(), to: PAD_WALLET, promised: true },
    }, (own) => tradeRefusals(own, { pay, receive, amount: asked.payAtoms }), asked.slippageBps, asked.contractsVersion);
  }
  for (const curve of UPGRADED) for (const side of ["buy", "sell"]) {
    const file = `sui-${side}-${PADS[curve][0]}`;
    files[`${file}-upgraded`] = upgraded(files[file]!, CURVES[curve].kind.packageId);
  }
  return files;
}

/** Every sample file by name. */
export async function buildSuiSamples() {
  const files: Record<string, ReturnType<typeof sample>> = {};
  for (const [file, order] of Object.entries(TRADES)) {
    const { kind, least } = await trade(order);
    files[file] = sample(order.name, sponsored(kind), {
      pay: { asset_id: assetId(order.pay), atoms: order.amount.toString() },
      receive: { asset_id: assetId(order.receive), min_atoms: least, to: WALLET, promised: true },
    }, (own) => tradeRefusals(own, order), SLIPPAGE);
  }
  Object.assign(files, await padSamples());
  const chain = await chainWith(SUI);
  const sent = (type: string, atoms: bigint): Amounts => ({ pay: { asset_id: assetId(type), atoms: atoms.toString() }, receive: { asset_id: assetId(type), min_atoms: atoms.toString(), to: FRIEND, promised: true } });
  /** One withdrawal of the same 5 coins, from a wallet that holds these coin objects and this address balance. */
  const withdrawal = async (coins: readonly bigint[], addressBalance: bigint) => {
    const coinBalance = coins.reduce((sum, coin) => sum + coin, 0n);
    const client = { ...chain.client, core: {
      ...chain.client.core,
      getBalance: async () => ({ balance: { coinType: COIN, balance: `${coinBalance + addressBalance}`, coinBalance: `${coinBalance}`, addressBalance: `${addressBalance}` } }),
      listCoins: async () => ({ objects: coins.map((balance, at) => ({ objectId: madeUp(`8${at + 1}`), version: "11", digest: MAINNET, balance: `${balance}`, type: `0x2::coin::Coin<${COIN}>` })), hasNextPage: false, cursor: null }),
    } } as unknown as typeof chain.client;
    const kind = await withdrawTransaction({ coinType: COIN, atoms: 5_000_000n, recipient: FRIEND }, WALLET).build({ client, onlyTransactionKind: true });
    return sample("Withdraw a coin", sponsored(kind), sent(COIN, 5_000_000n), () => withdrawRefusals(COIN), null, 1, true);
  };
  const coin = await withdrawal([9_000_000n], 0n);
  const others = { "from several coins": await withdrawal([2_000_000n, 2_000_000n, 2_000_000n], 0n), "from the address balance": await withdrawal([], 9_000_000n), "from two coins and the address balance": await withdrawal([2_000_000n, 2_000_000n], 2_000_000n), "all of it": await withdrawal([5_000_000n], 0n) };
  files["sui-withdraw-coin"] = { ...coin, good: [...coin.good, ...Object.entries(others).map(([name, { good }]) => ({ ...good[0]!, name }))] };
  // Offline, the builder's own gasless steps: the coin leaves the address balance, and nobody pays a network fee.
  const usdc = withdrawTransaction({ coinType: USDC, atoms: USDC_20, recipient: FRIEND }, WALLET);
  usdc.setExpiration({ ValidDuring: { minEpoch: "900", maxEpoch: "901", minTimestamp: null, maxTimestamp: null, chain: MAINNET, nonce: 7 } });
  const balance = async () => ({ balance: { coinType: USDC, balance: "50000000", coinBalance: "0", addressBalance: "50000000" } });
  const client = { ...chain.client, core: { ...chain.client.core, getBalance: balance, listCoins: async () => ({ objects: [], hasNextPage: false, cursor: null }) } } as unknown as typeof chain.client;
  files["sui-withdraw-usdc"] = sample("Withdraw USDC", await usdc.build({ client }), sent(USDC, USDC_20), () => usdcRefusals);
  return files;
}
