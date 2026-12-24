import assert from "node:assert/strict";
import test from "node:test";

import { defineBlastDeployment, launchpadDeployment } from "@interest-protocol/blast-sdk/deployments";
import { LaunchpadTransactions } from "@interest-protocol/blast-sdk/launchpad";
import { bcs } from "@mysten/sui/bcs";
import type { Argument, Transaction } from "@mysten/sui/transactions";
import { normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";

import { CREATE_QUOTE_TYPE, CREATE_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import type { LaunchPublishCoin } from "@blast/core/modules/social/contracts/launch.ts";
import { blankLaunchDraft, type LaunchDraft, type LaunchRules } from "@blast/core/modules/social/launch/model.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { createLaunchOptions, createLaunchWithCoins, launchStepTransaction, type LaunchStepInput } from "@blast/server/modules/social/launch/chain.ts";
import { LaunchStepError } from "@blast/server/modules/social/launch/errors.ts";
import { assertRoutedLaunchRuns, type LaunchRouting } from "@blast/server/modules/social/launch/routed-payment.ts";
import type { SealedTradeQuote } from "@blast/server/modules/social/trades/quote-token.ts";
import { migrationManifest } from "../../../../../core/test/fixtures/modules/launch-migration/fixtures.ts";
import { AGGREGATOR_PACKAGE, balanceKey, replayRouter, simulationAbort, SUI, TEST_BLAST_FEE } from "../../../../test/fixtures/modules/social/trades/fixtures.ts";
import { launchTradeChain, routedQuote } from "../../../../test/fixtures/modules/social/launch/routed-fixtures.ts";

const DEPLOYMENT = defineBlastDeployment(migrationManifest());
const DIGEST = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
const id = (tag: string) => `0x${tag.padStart(64, "0")}`;
const CREATOR = normalizeSuiAddress(id("c1"));
const WAL = normalizeStructTag(`0x${"a".repeat(64)}::wal::WAL`);
const DEEP = normalizeStructTag(`0x${"b".repeat(64)}::deep::DEEP`);
const NOW = 1_800_000_000_000;
const COIN: LaunchPublishCoin = {
  coin_type: `${id("abc")}::pip::PIP`,
  ticket: { object_id: id("7c"), version: "12", digest: DIGEST },
  sealed_treasury_cap: { object_id: id("7b"), version: "12", digest: DIGEST },
  currency: { object_id: id("cc"), initial_shared_version: "13" },
};
/** A creation fee, so both legs exist; mainnet charges none today. */
const FEE = 2_000_000_000n;
const RULES: LaunchRules = {
  meme_decimals: [6, 9], quote_fee_bps: 100, meme_fee_bps: 50,
  protocol_meme_bps: 250, protocol_quote_bps: 150, creation_fee: String(FEE),
  protocol_fee_share_bps: 6_500, pool_fee_meme_bps: 5_000, pool_fee_quote_bps: 1_500,
  quotes: [CREATE_SUI_QUOTE_TYPE, CREATE_QUOTE_TYPE],
  cetus_tiers: { [CREATE_SUI_QUOTE_TYPE]: [[200, 10_000]], [CREATE_QUOTE_TYPE]: [[200, 10_000]] },
  bluefin_options: { status: "ready", min_tick: -443_636, max_tick: 443_636 },
};
const draft = (change: Partial<LaunchDraft> = {}): LaunchDraft => ({
  ...blankLaunchDraft(CREATE_SUI_QUOTE_TYPE), virtual_quote: 1_694, graduation_target: 4_800,
  name: "Pip", symbol: "PIP", description: "The smallest seed on Sui.", first_buy: 100, ...change,
});
const usdcDraft = (change: Partial<LaunchDraft> = {}) => draft({ quote_type: CREATE_QUOTE_TYPE, ...change });

const step = (change: Partial<LaunchStepInput>): LaunchStepInput => ({
  step: "create_launch", deployment: DEPLOYMENT, draft: draft(), rules: RULES,
  logoUrl: "https://blob.example/logo.png", creator: CREATOR, creatorRecipient: null,
  template: { bytecode: async () => "" }, coin: COIN, sponsored: true, ...change,
});

type Data = ReturnType<Transaction["getData"]>;
type Normalized = Readonly<{ target: string; typeArguments: readonly string[]; arguments: readonly string[] }> | Readonly<{ transfer: readonly string[]; to: string }>;
const targetOf = (entry: Normalized): string | null => "target" in entry ? entry.target : null;
const json = (value: unknown) => JSON.stringify(value, (_, inner: unknown) => typeof inner === "bigint" ? String(inner) : inner);
const inputOf = (value: Argument): number => {
  assert.equal(value.$kind, "Input");
  return (value as Extract<Argument, { $kind: "Input" }>).Input;
};

/**
 * The Move calls and transfers in order, each argument named by what it is
 * rather than where it sits: an input by its value, a coin source (a balance
 * intent or a split) by its coin and amount, any other result by the call
 * that made it. Two sequences that differ only in how their coins were
 * sourced compare equal. `from` skips the commands before it (a routed
 * step's swaps), counting calls from there; `anyCoin` names every coin
 * source alike, so a split swap output and a wallet coin compare equal, and
 * names an object input by its ID alone, since a swap that used the same
 * object first leaves it for the build to resolve.
 */
function normalized(tx: Transaction, options: Readonly<{ from?: number; anyCoin?: boolean }> = {}): Normalized[] {
  const data: Data = tx.getData();
  const from = options.from ?? 0;
  const calls = new Map<number, number>();
  data.commands.forEach((command, index) => {
    if (command.MoveCall && index >= from) calls.set(index, calls.size);
  });
  const source = (index: number): string => {
    const command = data.commands[index]!;
    if (command.$Intent) return options.anyCoin ? "coin" : `coin(${String(command.$Intent.data.type)}, ${String(command.$Intent.data.balance)})`;
    if (command.SplitCoins) return options.anyCoin ? "coin" : "coin(split)";
    return `call#${calls.get(index)}`;
  };
  const argument = (value: Argument): string => {
    if (value.$kind === "GasCoin") return "gas";
    if (value.$kind === "Input") {
      const input = data.inputs[value.Input]!;
      const objectId = input.UnresolvedObject?.objectId ?? input.Object?.SharedObject?.objectId;
      return options.anyCoin && objectId ? `object(${normalizeSuiAddress(objectId)})` : JSON.stringify(input);
    }
    if (value.$kind === "Result") return source(value.Result);
    if (value.$kind === "NestedResult") {
      const made = source(value.NestedResult[0]);
      return options.anyCoin && made === "coin" ? made : `${made}[${value.NestedResult[1]}]`;
    }
    return assert.fail(`unexpected argument ${JSON.stringify(value)}`);
  };
  return data.commands.slice(from).flatMap((command): Normalized[] => command.MoveCall
    ? [{ target: `${normalizeSuiAddress(command.MoveCall.package)}::${command.MoveCall.module}::${command.MoveCall.function}`, typeArguments: command.MoveCall.typeArguments, arguments: command.MoveCall.arguments.map(argument) }]
    : command.TransferObjects ? [{ transfer: command.TransferObjects.objects.map(argument), to: argument(command.TransferObjects.address) }] : []);
}

async function assertParity(venue: "cetus" | "bluefin", quoteType: string, firstBuy: number, sponsored: boolean) {
  const label = `${venue}, ${quoteType}, first buy ${firstBuy}, sponsored ${sponsored}`;
  const options = createLaunchOptions({ deployment: DEPLOYMENT, draft: draft({ venue, quote_type: quoteType, first_buy: firstBuy }), rules: RULES, creator: CREATOR, coin: COIN });
  const builder = new LaunchpadTransactions(launchpadDeployment(DEPLOYMENT), { useGasCoin: !sponsored });
  const sdk = builder.createLaunch(options);
  const buy = options.preShareBuy;
  const ours = createLaunchWithCoins(builder, options, {
    creationFee: (tx) => tx.coin({ type: SUI, balance: options.creationFee, useGasCoin: !sponsored }),
    quoteCoin: buy ? (tx) => tx.coin({ type: normalizeStructTag(options.quoteType), balance: buy.quoteAmount, useGasCoin: !sponsored }) : null,
  });
  const expected = normalized(sdk);
  assert.deepEqual(normalized(ours), expected, label);
  // The production path without quotes is still the SDK's own builder.
  assert.deepEqual(normalized(await launchStepTransaction(step({ draft: draft({ venue, quote_type: quoteType, first_buy: firstBuy }), sponsored }))), expected, label);
  const targets = expected.flatMap((entry) => targetOf(entry)?.split("::").slice(1).join("::") ?? []);
  assert.deepEqual(targets.slice(-3), firstBuy > 0 ? ["launch::finalize", "launch::buy", "launch::share"] : ["launch::set_lp_fee_split", "launch::finalize", "launch::share"], label);
}

test("the hand-built creation makes the SDK's Move calls for both venues and quote coins, with and without a first buy", async () => {
  const cases = (["cetus", "bluefin"] as const).flatMap((venue) => [CREATE_SUI_QUOTE_TYPE, CREATE_QUOTE_TYPE].flatMap((quoteType) =>
    [0, 100].flatMap((firstBuy) => [true, false].map((sponsored) => [venue, quoteType, firstBuy, sponsored] as const))));
  assert.equal(cases.length, 16);
  for (const [venue, quoteType, firstBuy, sponsored] of cases) await assertParity(venue, quoteType, firstBuy, sponsored);
});

test("the hand-built creation refuses settings it does not copy", () => {
  const options = createLaunchOptions({ deployment: DEPLOYMENT, draft: draft(), rules: RULES, creator: CREATOR, coin: COIN });
  const builder = new LaunchpadTransactions(launchpadDeployment(DEPLOYMENT), { useGasCoin: false });
  const coins = { creationFee: (tx: Transaction) => tx.coin({ balance: 0n, useGasCoin: false }), quoteCoin: (tx: Transaction) => tx.coin({ balance: 1n, useGasCoin: false }) };
  for (const change of [{ openingRoundMs: 60_000n }, { partner: { objectId: id("9a"), initialSharedVersion: "4" } }]) {
    assert.throws(() => createLaunchWithCoins(builder, { ...options, ...change }, coins),
      (error: unknown) => error instanceof LaunchStepError && error.code === "launch_step_routing_unsupported", json(change));
  }
});

/** A sealed quote over a recorded route, retargeted to the coins a leg swaps. */
const quote = (inCoin: string, outCoin: string, minOut: bigint): Promise<SealedTradeQuote> =>
  routedQuote({ accountId: "00000000-0000-4000-8000-000000000001", sender: CREATOR, inCoin, outCoin, minOut, issuedAtMs: NOW });

const u64Input = (data: Data, value: Argument) => BigInt(bcs.u64().parse(Buffer.from(data.inputs[inputOf(value)]!.Pure!.bytes, "base64")));
const callOf = (data: Data, fn: string) => data.commands.findIndex((command) => `${command.MoveCall?.module}::${command.MoveCall?.function}` === fn);

/** The `SplitCoins` a call's argument came from, as `[source coin, amount]`. */
function splitOf(data: Data, value: Argument): readonly [Argument, bigint] {
  assert.equal(value.$kind, "NestedResult");
  const split = data.commands[value.NestedResult![0]]!.SplitCoins;
  assert.ok(split, "the coin is split from a swap's output");
  assert.equal(split.amounts.length, 1);
  return [split.coin, u64Input(data, split.amounts[0]!)];
}

function assertNoGasCoin(data: Data) {
  assert.ok(!json(data.commands).includes("GasCoin"), "nothing is taken from the gas coin");
  assert.ok(data.commands.every((command) => command.$Intent?.data.type !== "gas"), "no balance intent falls back to the gas coin");
}

test("a routed creation swaps first, splits exactly the fee and the first buy, and returns the rest to the creator", async () => {
  const firstBuy = 100_000_000n;
  for (const venue of ["cetus", "bluefin"] as const) {
    const routing: LaunchRouting = {
      router: replayRouter(undefined, TEST_BLAST_FEE).router,
      fee: await quote(WAL, SUI, FEE),
      firstBuy: await quote(DEEP, normalizeStructTag(CREATE_QUOTE_TYPE), firstBuy),
    };
    const tx = await launchStepTransaction(step({ draft: usdcDraft({ venue }), routing }));
    const data = tx.getData();
    assertNoGasCoin(data);
    const intents = data.commands.flatMap((command) => command.$Intent ? [command.$Intent.data] : []);
    assert.deepEqual(intents.map(({ type, balance }) => [type, BigInt(balance as bigint)]), [[WAL, routing.fee!.amountIn], [DEEP, routing.firstBuy!.amountIn]], "each quote's exact input, and nothing paid directly");
    const finalize = callOf(data, "launch::finalize");
    const buy = callOf(data, "launch::buy");
    const swaps = data.commands.flatMap((command, index) => command.MoveCall?.function === "confirm_swap_v3" ? [index] : []);
    assert.equal(swaps.length, 2);
    assert.ok(swaps.every((index) => index < finalize), "both swaps run before the launch is finalized");
    const [feeSource, feeAmount] = splitOf(data, data.commands[finalize]!.MoveCall!.arguments[5]!);
    const [buySource, buyAmount] = splitOf(data, data.commands[buy]!.MoveCall!.arguments[3]!);
    assert.equal(feeAmount, FEE);
    assert.equal(buyAmount, firstBuy);
    const change = data.commands.at(-1)!.TransferObjects!;
    assert.deepEqual(change.objects, [feeSource, buySource], "both swap outputs, less what the launch took, go back");
    assert.equal(bcs.Address.parse(Buffer.from(data.inputs[inputOf(change.address)]!.Pure!.bytes, "base64")), CREATOR);
    assert.equal(data.sender, CREATOR);
    // Apart from how its coins are sourced, the launch is the SDK's: every
    // call after the swaps, with its type arguments and arguments, and the
    // first buy's transfer; then only the change goes back.
    const sdkTx = await launchStepTransaction(step({ draft: usdcDraft({ venue }) }));
    const sdk = normalized(sdkTx, { anyCoin: true });
    const sdkFirst = sdkTx.getData().commands.find((command) => command.MoveCall)!.MoveCall!;
    const from = data.commands.findIndex((command) => command.MoveCall?.package === sdkFirst.package &&
      command.MoveCall.module === sdkFirst.module && command.MoveCall.function === sdkFirst.function);
    assert.ok(from > swaps.at(-1)!, "the launch starts after the last swap");
    assert.deepEqual(normalized(tx, { from, anyCoin: true }).slice(0, -1), sdk);
  }
});

test("with a SUI quote coin one quote pays the fee and the first buy, and a routed leg may sit beside a direct one", async () => {
  const firstBuy = 100_000_000_000n;
  const routing: LaunchRouting = { router: replayRouter(undefined, TEST_BLAST_FEE).router, fee: null, firstBuy: await quote(WAL, SUI, FEE + firstBuy) };
  const data = (await launchStepTransaction(step({ routing }))).getData();
  assertNoGasCoin(data);
  const [feeSource, feeAmount] = splitOf(data, data.commands[callOf(data, "launch::finalize")]!.MoveCall!.arguments[5]!);
  const [buySource, buyAmount] = splitOf(data, data.commands[callOf(data, "launch::buy")]!.MoveCall!.arguments[3]!);
  assert.deepEqual([feeAmount, buyAmount], [FEE, firstBuy]);
  assert.deepEqual(feeSource, buySource, "both are split from the one swap's output");
  assert.deepEqual(data.commands.at(-1)!.TransferObjects!.objects, [buySource]);

  // Only the first buy routed from SUI, the fee paid directly: a sponsored step
  // takes both from the wallet's own SUI, a wallet-paid one from its gas coin.
  for (const sponsored of [true, false]) {
    const buyOnly: LaunchRouting = { router: routing.router, fee: null, firstBuy: await quote(SUI, normalizeStructTag(CREATE_QUOTE_TYPE), 100_000_000n) };
    const built = (await launchStepTransaction(step({ draft: usdcDraft(), routing: buyOnly, sponsored }))).getData();
    const types = built.commands.flatMap((command) => command.$Intent ? [command.$Intent.data.type] : []);
    assert.deepEqual(types, sponsored ? [normalizeStructTag(SUI), normalizeStructTag(SUI)] : ["gas", "gas"], `sponsored ${sponsored}`);
    if (sponsored) assertNoGasCoin(built);
  }
});

test("a routed creation is dry-run whole before it is offered, and a failing one is refused", async () => {
  const firstBuy = 100_000_000n;
  const routing: LaunchRouting = { router: replayRouter(undefined, TEST_BLAST_FEE).router, fee: await quote(WAL, SUI, FEE), firstBuy: await quote(WAL, normalizeStructTag(CREATE_QUOTE_TYPE), firstBuy) };
  const balances = { [balanceKey(CREATOR, WAL)]: routing.fee!.amountIn + routing.firstBuy!.amountIn };
  for (const venue of ["cetus", "bluefin"] as const) {
    const passing = launchTradeChain({ balances });
    await assertRoutedLaunchRuns(passing, await launchStepTransaction(step({ draft: usdcDraft({ venue }), routing })), routing, CREATOR);
    assert.deepEqual(passing.log.map((entry) => entry.kind).sort(), ["price", "simulate"], venue);
  }

  const slipping = launchTradeChain({ balances, simulation: () => simulationAbort(AGGREGATOR_PACKAGE, "errors", 1) });
  await assert.rejects(assertRoutedLaunchRuns(slipping, await launchStepTransaction(step({ draft: usdcDraft(), routing })), routing, CREATOR),
    (error: unknown) => error instanceof SocialRouteError && error.code === "dry_run_failed" && error.extra.reason === "slippage" &&
      error.extra.abort_module === "errors" && error.extra.abort_function === "f" && error.extra.abort_code === "1");
  // An abort in the launch itself says where.
  const launchAbort = launchTradeChain({ balances, simulation: () => simulationAbort(id("1a"), "launch", 7) });
  await assert.rejects(assertRoutedLaunchRuns(launchAbort, await launchStepTransaction(step({ draft: usdcDraft(), routing })), routing, CREATOR),
    (error: unknown) => error instanceof SocialRouteError && error.code === "dry_run_failed" &&
      json(error.extra) === json({ reason: "abort", abort_code: "7", abort_module: "launch", abort_function: "f" }));
});

test("a routed creation never carries a post-quantum fee", async () => {
  const routing: LaunchRouting = { router: replayRouter(undefined, TEST_BLAST_FEE).router, fee: null, firstBuy: await quote(WAL, SUI, FEE + 100_000_000_000n) };
  await assert.rejects(launchStepTransaction(step({ routing, postQuantum: { worker: id("e1"), fee_mist: "1000" } })),
    (error: unknown) => error instanceof LaunchStepError && error.code === "launch_step_routing_unsupported");
});

/** What each transfer to `recipient` carries, in MIST: a balance intent's amount or a split's. */
function paidTo(data: Data, recipient: string): bigint[] {
  return data.commands.flatMap(({ TransferObjects: transfer }) => {
    if (!transfer || bcs.Address.parse(Buffer.from(data.inputs[inputOf(transfer.address)]!.Pure!.bytes, "base64")) !== recipient) return [];
    return transfer.objects.map((coin) => {
      const made = coin.$kind === "NestedResult" ? coin.NestedResult[0] : coin.$kind === "Result" ? coin.Result : assert.fail("not a made coin");
      const intent = data.commands[made]!.$Intent;
      return intent ? BigInt(intent.data.balance as bigint) : splitOf(data, coin)[1];
    });
  });
}

test("a launch pays Blast's own fee to the treasury beside the contract's, from the wallet or from the quote that pays the contract's", async () => {
  const treasury = id("7a");
  const launchFee = { treasury, amountMist: 1_000_000_000n };
  const free = { ...RULES, creation_fee: "0" };
  for (const sponsored of [true, false]) {
    const data = (await launchStepTransaction(step({ rules: free, launchFee, sponsored }))).getData();
    assert.deepEqual(paidTo(data, treasury), [1_000_000_000n]);
    if (sponsored) assertNoGasCoin(data);
  }
  // Mainnet's contract charges nothing today, so the first buy's one SUI quote pays only Blast's fee and the buy.
  const { router } = replayRouter(undefined, TEST_BLAST_FEE);
  const shared: LaunchRouting = { router, fee: null, firstBuy: await quote(WAL, SUI, 101_000_000_000n) };
  const one = (await launchStepTransaction(step({ rules: free, launchFee, routing: shared }))).getData();
  assert.deepEqual(paidTo(one, treasury), [1_000_000_000n]);
  assert.deepEqual(one.commands.flatMap((command) => command.$Intent ? [command.$Intent.data.type] : []), [WAL], "the wallet pays only the quote's coin");
  const feeOnly: LaunchRouting = { router, fee: await quote(WAL, SUI, FEE + 1_000_000_000n), firstBuy: null };
  const two = (await launchStepTransaction(step({ draft: usdcDraft({ first_buy: 0 }), launchFee, routing: feeOnly }))).getData();
  assert.deepEqual(paidTo(two, treasury), [1_000_000_000n]);
  assert.equal(splitOf(two, two.commands[callOf(two, "launch::finalize")]!.MoveCall!.arguments[5]!)[1], FEE);
});
