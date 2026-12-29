import assert from "node:assert/strict";
import test from "node:test";
import { bcs } from "@mysten/sui/bcs";
import { fromBase64, normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";

import { PresaleRouteError } from "@blast/core/modules/presale/route-kit/errors.ts";
import { tradeBatchBuildSchema, tradeBatchRequestSchema, type BatchTrade } from "@blast/core/modules/social/contracts/trade-batch.ts";
import { minOut } from "@blast/core/modules/social/trades/amounts.ts";
import { createSemaphore, SemaphoreTimeoutError } from "@blast/server/lib/concurrency.ts";
import { NON_PRODUCTION_MANIFEST } from "../../../../../core/test/fixtures/modules/launchpad-coin/manifest-fixtures.ts";
import { createTradeFixtureChain, TRADE_LAUNCH_ID, TRADE_MEME_TYPE } from "../../../../../core/test/fixtures/launchpad/trade/trade-fixtures.ts";
import {
  AGGREGATOR_PACKAGE,
  balanceKey,
  offlineTradeChain,
  replayRouter,
  SENDER,
  simulationAbort,
  simulationSuccess,
  SUI,
  TEST_BLAST_FEE,
  USDC,
} from "../../../../test/fixtures/modules/social/trades/fixtures.ts";
import type { TradeRoute, TradeRouter } from "./aggregator.ts";
import type { TradeSimulationResult } from "./chain.ts";
import { sealTradeQuote, tradeQuoteKey } from "./quote-token.ts";
import { pricedOverEarlierPackage } from "../../../../test/fixtures/modules/social/trades/aftermath-fixtures.ts";
import { buildTradeBatch, sponsorTradeBatch } from "./trade-batch.ts";

const HELD = 1_000_000n;
const PAYS = 2_000_000_000n;
const meme = (n: number) => normalizeStructTag(`0x${(0xabc000 + n).toString(16)}::meme_${n}::MEME_${n}`);
const sales = (count: number, minOutAtoms = 1n, payout: "sui" | "usdc" = "sui") =>
  Array.from({ length: count }, (_, n) => ({ kind: "sale" as const, coin_type: meme(n), amount: HELD.toString(), min_out: minOutAtoms.toString(), payout, slippage_bps: 100 }));
const names = (trades: readonly BatchTrade[]) => trades.map((trade) => trade.coin_type);

const KEY = tradeQuoteKey("trade-batch-offline-test-key-at-least-32-characters");
const OWNER = { accountId: "00000000-0000-4000-8000-000000000001", sender: SENDER };
const NOW = 1_700_000_000_000;
/** What one press spends. */
const PRESS = 1_000_000_000n;

type Kind = NonNullable<ReturnType<typeof bcs.TransactionKind.parse>["ProgrammableTransaction"]>;
const programmable = (kind: Uint8Array): Kind => bcs.TransactionKind.parse(kind).ProgrammableTransaction!;
const dryRun = (bytes: Uint8Array): Kind => bcs.TransactionData.parse(bytes).V1!.kind.ProgrammableTransaction!;
const u64 = (kind: Kind, argument: { Input?: number }) => BigInt(bcs.u64().fromBase64(kind.inputs[argument.Input!]!.Pure!.bytes));
/** The swap legs of `coin`'s own sale, as command numbers. */
const legsOf = (kind: Kind, coin: string) => kind.commands.flatMap((command, at) =>
  command.MoveCall?.typeArguments.some((type) => normalizeStructTag(type) === coin) && command.MoveCall.package === AGGREGATOR_PACKAGE ? [at] : []);

const failedAt = (command: number | undefined, result = simulationAbort(AGGREGATOR_PACKAGE, "errors", 1)) => {
  const error = result.FailedTransaction!.effects.status.error as { command?: number };
  error.command = command;
  return result;
};

/** A wallet holding `count` memes, each with its own pool, and one coin still on its curve. */
async function wallet(options: Readonly<{ curve?: Parameters<typeof createTradeFixtureChain>[0]; simulation?: (bytes: Uint8Array) => TradeSimulationResult; legs?: number; route?: Partial<TradeRouter>; held?: Readonly<Record<string, bigint>> }> = {}) {
  const { router: real } = replayRouter(undefined, TEST_BLAST_FEE);
  const recorded = await real.findRoute({ from: SUI, target: USDC, amount: 1_000_000_000n, byAmountIn: true });
  assert.equal(recorded.status, "route");
  const [leg] = (recorded as { route: TradeRoute }).route.paths;
  const router: TradeRouter = {
    ...real,
    async findRoute({ from, target, amount }) {
      const hops = [from, ...Array.from({ length: (options.legs ?? 1) - 1 }, (_, hop) => meme(900 + hop)), target];
      const fee = PAYS / 200n;
      return { status: "route", route: {
        requestId: "", amountIn: amount, amountOut: PAYS - fee, blastFee: fee, aggregatorPackage: AGGREGATOR_PACKAGE, deviationRatio: null,
        paths: hops.slice(1).map((next, hop) => ({
          ...leg!, from: hops[hop]!, target: next, amountIn: hop === 0 ? amount : PAYS, amountOut: PAYS,
          poolId: normalizeSuiAddress(`0x${(from === SUI ? target : from).split("::")[0]!.slice(-6)}${hop + 1}`),
        })),
      } };
    },
    ...options.route,
  };
  const balances = Object.fromEntries(Array.from({ length: 100 }, (_, n) => [balanceKey(SENDER, meme(n)), HELD]));
  const offline = offlineTradeChain({ simulation: options.simulation, balances: { ...balances, [balanceKey(SENDER, TRADE_MEME_TYPE)]: 100_000_000_000n, ...options.held } });
  const curve = createTradeFixtureChain({ quoteType: SUI, ...options.curve });
  const core = {
    ...curve.client.core,
    getBalance: offline.client.core.getBalance,
    getMoveFunction: offline.client.core.getMoveFunction,
    resolveTransactionPlugin: offline.client.core.resolveTransactionPlugin,
    async getObjects(input: { objectIds: string[] }) {
      const found = await curve.client.core.getObjects(input);
      const other = await offline.client.core.getObjects(input);
      return { objects: found.objects.map((object, at) => object instanceof Error ? other.objects[at]! : object) };
    },
    // Each coin object is its own: the shared fixture names them by the length of the type.
    async listCoins(input: { owner: string; coinType: string }) {
      const listed = await offline.client.core.listCoins(input);
      return { ...listed, objects: listed.objects.map((coin) => ({ ...coin, objectId: normalizeSuiAddress(`0xc${input.coinType.split("::")[0]!.slice(-8)}`) })) };
    },
  };
  const chain = { ...offline, client: { core } as typeof offline.client };
  /** A press on a pool coin: SUI for it, as the quote service seals the offer. */
  async function buy(n: number, { ageMs = 0, ...change }: Partial<Parameters<typeof sealTradeQuote>[1]> & { ageMs?: number } = {}): Promise<BatchTrade> {
    const { route } = await router.findRoute({ from: SUI, target: meme(n), amount: PRESS, byAmountIn: true }) as { route: TradeRoute };
    return { kind: "quote", coin_type: meme(n), quote_id: sealTradeQuote(KEY, {
      ...OWNER, side: "buy", inCoin: SUI, outCoin: meme(n), amountIn: PRESS, amountOut: route.amountOut, minOut: minOut(route.amountOut, 100), slippageBps: 100,
      priceImpactBps: 0, blastFeeBps: TEST_BLAST_FEE.bps, issuedAtMs: NOW - ageMs, expiresAtMs: NOW - ageMs + 20_000, route, ...change,
    }) };
  }
  return {
    log: offline.log,
    buy,
    dependencies: {
      now: () => NOW, quoteKey: KEY,
      chain, router, manifest: NON_PRODUCTION_MANIFEST, mode: "non-production" as const,
      tradeCoins: async (types: readonly string[]) => new Map(types.map((type) => [type, { aftermathPool: null }])),
      slots: createSemaphore(8), gasCapMist: 300_000_000n,
    },
  };
}

const curveSale = { kind: "sale" as const, coin_type: TRADE_MEME_TYPE, amount: "1000000000", min_out: "1", launch_id: TRADE_LAUNCH_ID, payout: "sui" as const, slippage_bps: 100 };
const curveBuy = { kind: "curve_buy" as const, coin_type: TRADE_MEME_TYPE, launch_id: TRADE_LAUNCH_ID, amount: "1000000", min_out: "77" };
const count = (kind: Kind, name: string) => kind.commands.filter((command) => command.MoveCall?.function === name).length;
/** The commands that hold a coin to at least `atoms`. */
const checksOf = (kind: Kind, atoms: bigint) =>
  kind.commands.flatMap((command, at) => command.SplitCoins?.amounts.some((amount) => amount.Input !== undefined && u64(kind, amount) === atoms) ? [at] : []);
/** The trade a failing command belongs to, as the site finds it. */
const tradeAt = (kind: Kind, trades: readonly { coin_type: string; commands_after: number }[], command: number) =>
  trades.find((trade) => kind.commands.length - command - 1 >= trade.commands_after)?.coin_type;

test("twelve pool coins and a curve coin leave the wallet in one transaction, and it gets one coin object", async () => {
  const { dependencies, log } = await wallet();
  for (const payout of ["sui", "usdc"] as const) {
    const batch = await buildTradeBatch(dependencies, { trades: [...sales(12, 1n, payout), { ...curveSale, payout }] }, OWNER);
    assert.deepEqual([batch.trades.length, batch.later, batch.left_out], [13, [], []]);
    const kind = programmable(batch.kind!.sponsored);
    assert.equal(count(kind, "sell"), 1);
    // The curve already pays SUI, so only a USDC sale converts it.
    assert.equal(count(kind, "confirm_swap_v3"), payout === "sui" ? 12 : 13);
    assert.equal(kind.commands.at(-1)!.TransferObjects!.objects.length, 1);
  }
  assert.equal(log.filter((entry) => entry.kind === "simulate").length, 2, "one dry run a transaction when nothing fails");
});

test("quick buys in pools and on a curve share one transaction, each with its own limit", async () => {
  const { dependencies, buy } = await wallet({ held: { [balanceKey(SENDER, SUI)]: 10n * PRESS } });
  const trades = [await buy(0), curveBuy, await buy(1), ...sales(3).slice(2)];
  const batch = await buildTradeBatch(dependencies, { trades }, OWNER);
  assert.deepEqual([batch.trades.map((trade) => trade.coin_type), batch.later, batch.left_out], [names(trades), [], []]);
  const kind = programmable(batch.kind!.sponsored);
  assert.deepEqual([count(kind, "confirm_swap_v3"), count(kind, "buy")], [3, 1]);
  const bought = minOut(PAYS - PAYS / 200n, 100).toString();
  assert.deepEqual(batch.trades.map((trade) => trade.min_out), [bought, "77", bought, bought]);
  const onCurve = kind.commands.find((command) => command.MoveCall?.function === "buy")!.MoveCall!;
  assert.ok(onCurve.arguments.some((argument) => argument.Input !== undefined && kind.inputs[argument.Input]!.Pure && u64(kind, argument) === 77n), "the curve itself holds the buy to its limit");
  // Two bought coins, the curve's coin, and one SUI coin with the sale's SUI and the curve's change.
  assert.equal(kind.commands.at(-1)!.TransferObjects!.objects.length, 4);
  for (const n of [0, 1, 2]) for (const command of legsOf(kind, meme(n))) assert.equal(tradeAt(kind, batch.trades, command), meme(n));
  assert.equal(tradeAt(kind, batch.trades, kind.commands.findIndex((command) => command.MoveCall?.function === "buy")), TRADE_MEME_TYPE);

  const alone = programmable((await buildTradeBatch(dependencies, { trades: [curveBuy] }, OWNER)).kind!.sponsored);
  assert.equal(alone.commands.at(-1)!.TransferObjects!.objects.length, 2, "the coin, and the SUI the curve did not take");
});

test("a limit above what the swap promises is checked for that coin alone", async () => {
  const { dependencies } = await wallet();
  const expected = PAYS - PAYS / 200n;
  const [first, second] = sales(2);
  const batch = await buildTradeBatch(dependencies, { trades: [first!, { ...second!, min_out: expected.toString() }] }, OWNER);
  const kind = programmable(batch.kind!.sponsored);
  const checks = checksOf(kind, expected);
  assert.equal(checks.length, 1);
  assert.equal(tradeAt(kind, batch.trades, checks[0]!), meme(1));
  assert.deepEqual(batch.trades.map((trade) => trade.min_out), [minOut(expected, 100).toString(), expected.toString()]);

  // Short of it on Sui, the reason is the price, though Sui only says a coin was too small.
  const simulation = (bytes: Uint8Array) => {
    const run = dryRun(bytes);
    const [at] = checksOf(run, expected);
    if (at === undefined) return simulationSuccess();
    const result = failedAt(at);
    Object.assign(result.FailedTransaction!.effects.status.error!, { $kind: "Unknown", message: "InsufficientCoinBalance in command", MoveAbort: undefined });
    return result;
  };
  const moved = await buildTradeBatch((await wallet({ simulation })).dependencies, { trades: [first!, { ...second!, min_out: expected.toString() }] }, OWNER);
  assert.deepEqual(moved.left_out, [{ coin_type: meme(1), reason: "price_moved" }]);
});

test("a route's own payout check says the price moved too, wherever its trade stands", async () => {
  const expected = PAYS - PAYS / 200n;
  const checked = minOut(expected, 100);
  const { dependencies: { router } } = await wallet();
  const appendSwap: TradeRouter["appendSwap"] = async (tx, route, coin, slippageBps) => {
    const out = await router.appendSwap(tx, route, coin, slippageBps);
    const [payout] = tx.splitCoins(out, [tx.pure.u64(checked)]);
    tx.mergeCoins(out, [payout!]);
    return out;
  };
  const simulation = (bytes: Uint8Array) => {
    const run = dryRun(bytes);
    const at = checksOf(run, checked).find((check) => check > (legsOf(run, meme(1)).at(-1) ?? Infinity));
    if (at === undefined) return simulationSuccess();
    const result = failedAt(at);
    Object.assign(result.FailedTransaction!.effects.status.error!, { $kind: "Unknown", message: "InsufficientCoinBalance in command", MoveAbort: undefined });
    return result;
  };
  const [first, second, third] = sales(3);
  const { dependencies } = await wallet({ simulation, route: { appendSwap } });
  const batch = await buildTradeBatch(dependencies, { trades: [first!, { ...second!, min_out: expected.toString() }, third!] }, OWNER);
  assert.deepEqual(batch.left_out, [{ coin_type: meme(1), reason: "price_moved" }]);
  assert.deepEqual(batch.trades.map((trade) => trade.coin_type), [meme(0), meme(2)]);
});

test("a curve sale paid in USDC is held to its own limit after the swap", async () => {
  const { dependencies } = await wallet();
  const batch = await buildTradeBatch(dependencies, { trades: [{ ...curveSale, payout: "usdc" }, ...sales(1, 1n, "usdc")] }, OWNER);
  const kind = programmable(batch.kind!.sponsored);
  const least = minOut(PAYS - PAYS / 200n, 100);
  assert.equal(batch.trades[0]!.min_out, least.toString());
  assert.deepEqual(checksOf(kind, least).map((command) => tradeAt(kind, batch.trades, command)), [TRADE_MEME_TYPE], "and the coin sold in its pool needs no second check");
});

test("a buy that swaps into the curve's coin first says what the wallet gives, not the curve", async () => {
  const { dependencies } = await wallet({ held: { [balanceKey(SENDER, USDC)]: PRESS } });
  const { route } = await dependencies.router.findRoute({ from: USDC, target: SUI, amount: PRESS, byAmountIn: true }) as { route: TradeRoute };
  const quote_id = sealTradeQuote(KEY, {
    ...OWNER, side: "buy", inCoin: USDC, outCoin: SUI, amountIn: PRESS, amountOut: route.amountOut, minOut: minOut(route.amountOut, 100), slippageBps: 100,
    priceImpactBps: 0, blastFeeBps: TEST_BLAST_FEE.bps, issuedAtMs: NOW, expiresAtMs: NOW + 20_000, route,
  });
  const batch = await buildTradeBatch(dependencies, { trades: [{ ...curveBuy, amount: undefined, quote_id }] }, OWNER);
  assert.deepEqual(batch.trades.map(({ in_coin, amount_in, out_coin, min_out }) => [in_coin, amount_in, out_coin, min_out]), [[USDC, PRESS.toString(), TRADE_MEME_TYPE, "77"]]);
  const kind = programmable(batch.kind!.sponsored);
  assert.deepEqual([count(kind, "confirm_swap_v3"), count(kind, "buy")], [1, 1]);
});

test("a coin that left its curve while the page was open is sold in its pools", async () => {
  const { dependencies } = await wallet({ curve: { lifecycle: "Migrated" } });
  const batch = await buildTradeBatch(dependencies, { trades: [curveSale, ...sales(1)] }, OWNER);
  assert.deepEqual([batch.trades.map((trade) => trade.coin_type), batch.left_out], [[TRADE_MEME_TYPE, meme(0)], []]);
  const kind = programmable(batch.kind!.sponsored);
  assert.deepEqual([count(kind, "sell"), legsOf(kind, TRADE_MEME_TYPE).length > 0], [0, true]);

  const nowhere = await buildTradeBatch({ ...dependencies, tradeCoins: async () => new Map() }, { trades: [curveSale] }, OWNER);
  assert.deepEqual(nowhere.left_out, [{ coin_type: TRADE_MEME_TYPE, reason: "no_market" }]);
});

test("presses are paid in their order until the SUI runs out", async () => {
  const { dependencies, buy } = await wallet({ held: { [balanceKey(SENDER, SUI)]: 2n * PRESS + 5_000_000n } });
  const batch = await buildTradeBatch(dependencies, { trades: [await buy(0), await buy(1), await buy(2), curveBuy] }, OWNER);
  assert.deepEqual(batch.trades.map((trade) => trade.coin_type), [meme(0), meme(1), TRADE_MEME_TYPE]);
  assert.deepEqual(batch.left_out, [{ coin_type: meme(2), reason: "insufficient_balance" }]);
});

test("a price waits 90 seconds for the wallet, for its own account and its DAO-fee package only", async () => {
  const { dependencies, buy } = await wallet({ held: { [balanceKey(SENDER, SUI)]: 10n * PRESS } });
  const { route } = await dependencies.router.findRoute({ from: SUI, target: meme(3), amount: PRESS, byAmountIn: true }) as { route: TradeRoute };
  const stale = await buy(3, { route: await pricedOverEarlierPackage(route) });
  const batch = await buildTradeBatch(dependencies, { trades: [await buy(0, { ageMs: 90_000 }), await buy(1, { ageMs: 90_001 }), await buy(2, { blastFeeBps: 1 }), stale] }, OWNER);
  assert.deepEqual(batch.trades.map((trade) => trade.coin_type), [meme(0)]);
  assert.deepEqual(batch.left_out, [{ coin_type: meme(1), reason: "try_again" }, { coin_type: meme(2), reason: "try_again" }, { coin_type: meme(3), reason: "try_again" }]);
  for (const other of [{ accountId: "00000000-0000-4000-8000-000000000002" }, { sender: normalizeSuiAddress("0x5") }]) {
    await assert.rejects(buildTradeBatch(dependencies, { trades: [await buy(0), await buy(1, other)] }, OWNER), { code: "invalid_request" });
  }
  await assert.rejects(buildTradeBatch(dependencies, { trades: [{ ...await buy(0), coin_type: meme(1) } as BatchTrade] }, OWNER), { code: "invalid_request" });
});

test("a coin that fails on Sui is left out with its reason and the others trade", async () => {
  // Two coins fail: one below its minimum, one its contract refuses to move.
  const simulation = (bytes: Uint8Array) => {
    const kind = dryRun(bytes);
    const slipped = legsOf(kind, meme(1)).at(-1);
    if (slipped !== undefined) return failedAt(slipped);
    const refused = legsOf(kind, meme(3))[0];
    return refused === undefined ? simulationSuccess() : failedAt(refused, simulationAbort("0x999", "guard", 7));
  };
  const { dependencies } = await wallet({ simulation });
  const batch = await buildTradeBatch(dependencies, { trades: sales(5) }, OWNER);
  assert.deepEqual(batch.left_out, [{ coin_type: meme(1), reason: "price_moved" }, { coin_type: meme(3), reason: "cannot_trade" }]);
  assert.deepEqual(batch.trades.map((trade) => trade.coin_type), [meme(0), meme(2), meme(4)]);
  const kind = programmable(batch.kind!.sponsored);
  assert.deepEqual([legsOf(kind, meme(1)), legsOf(kind, meme(3))], [[], []]);

  // A curve refuses a buy or sale that brings less than its limit.
  const curve = await wallet({ simulation: (bytes) => {
    const at = dryRun(bytes).commands.findIndex((command) => command.MoveCall?.function === "sell");
    return at < 0 ? simulationSuccess() : failedAt(at, simulationAbort("0x999", "launch", 7));
  } });
  const sold = await buildTradeBatch(curve.dependencies, { trades: [curveSale, ...sales(1)] }, OWNER);
  assert.deepEqual(sold.left_out, [{ coin_type: TRADE_MEME_TYPE, reason: "price_moved" }]);
});

test("the coin Sui names is tried alone, to its last command", async () => {
  const simulation = (bytes: Uint8Array) => {
    const last = legsOf(dryRun(bytes), meme(1)).at(-1);
    return last === undefined ? simulationSuccess() : failedAt(last);
  };
  const { dependencies, buy, log } = await wallet({ simulation, held: { [balanceKey(SENDER, SUI)]: 10n * PRESS } });
  const batch = await buildTradeBatch(dependencies, { trades: [await buy(0), await buy(1), await buy(2)] }, OWNER);
  assert.deepEqual([batch.trades.length, batch.left_out], [2, [{ coin_type: meme(1), reason: "price_moved" }]]);
  assert.equal(log.filter((entry) => entry.kind === "simulate").length, 3, "all, that coin alone, and the others");
});

test("a trade that only fails beside another waits for the next transaction", async () => {
  // Both go through one pool: the second gets a worse price once the first is in it.
  const simulation = (named: boolean) => (bytes: Uint8Array) => {
    const kind = dryRun(bytes);
    const second = legsOf(kind, meme(1)).at(-1);
    return second !== undefined && legsOf(kind, meme(0)).length > 0 ? failedAt(named ? second : undefined) : simulationSuccess();
  };
  for (const named of [true, false]) {
    const batch = await buildTradeBatch((await wallet({ simulation: simulation(named) })).dependencies, { trades: sales(2) }, OWNER);
    assert.deepEqual([batch.trades.map((trade) => trade.coin_type), batch.later, batch.left_out], [[meme(0)], [meme(1)], []]);
  }
});

test("when Sui refuses the transaction without naming a coin, each trade is tried alone", async () => {
  const blocked = meme(2);
  const simulation = (bytes: Uint8Array) => {
    if (legsOf(dryRun(bytes), blocked).length === 0) return simulationSuccess();
    throw Object.assign(new Error("Address is denied for coin"), { code: "INVALID_ARGUMENT" });
  };
  const { dependencies } = await wallet({ simulation });
  const batch = await buildTradeBatch(dependencies, { trades: sales(4) }, OWNER);
  assert.deepEqual(batch.left_out, [{ coin_type: blocked, reason: "cannot_trade" }]);
  assert.equal(batch.trades.length, 3);

  const silent = await wallet({ simulation: () => { throw new Error("no answer"); } });
  const none = await buildTradeBatch(silent.dependencies, { trades: sales(1) }, OWNER);
  assert.deepEqual([none.kind, none.left_out], [null, [{ coin_type: meme(0), reason: "try_again" }]]);
});

test("a busy moment costs the coin that waited in vain, never the others", async () => {
  // Priced in three slots, then each is tried alone: the second finds no slot in time, the third is refused.
  const simulation = (bytes: Uint8Array) => {
    if (legsOf(dryRun(bytes), meme(2)).length === 0) return simulationSuccess();
    throw Object.assign(new Error("Address is denied for coin"), { code: "INVALID_ARGUMENT" });
  };
  const { dependencies } = await wallet({ simulation });
  let asked = 0;
  const slots = { ...dependencies.slots, acquire: async () => {
    if ((asked += 1) === 5) throw new SemaphoreTimeoutError();
    return () => {};
  } };
  const batch = await buildTradeBatch({ ...dependencies, slots }, { trades: sales(3) }, OWNER);
  assert.deepEqual(batch.left_out, [{ coin_type: meme(1), reason: "try_again" }, { coin_type: meme(2), reason: "cannot_trade" }]);
  assert.deepEqual(batch.trades.map((trade) => trade.coin_type), [meme(0)]);
});

test("one request holds six of the shared slots at most", async () => {
  const { dependencies } = await wallet();
  const slots = createSemaphore(12);
  let most = 0;
  const router: TradeRouter = { ...dependencies.router, async findRoute(request) {
    await new Promise((resolve) => setImmediate(resolve));
    most = Math.max(most, slots.active);
    return dependencies.router.findRoute(request);
  } };
  const batch = await buildTradeBatch({ ...dependencies, router, slots }, { trades: sales(16) }, OWNER);
  assert.deepEqual([batch.trades.length, most, slots.active], [16, 6, 0]);
});

test("a long wallet sells sixteen coins a transaction, and fewer when the sponsor's bytes or gas are full", async () => {
  const trades = sales(60);
  const simple = await buildTradeBatch((await wallet()).dependencies, { trades }, OWNER);
  assert.deepEqual([simple.trades.length, simple.later.length], [16, 44]);
  assert.deepEqual([...simple.trades.map((trade) => trade.coin_type), ...simple.later], names(trades), "the first asked go first and none is lost");

  const wide = await buildTradeBatch((await wallet({ legs: 12 })).dependencies, { trades }, OWNER);
  assert.ok(wide.kind!.sponsored.length <= 16_384 && wide.trades.length > 1 && wide.trades.length < 16);
  assert.deepEqual([...wide.trades.map((trade) => trade.coin_type), ...wide.later], names(trades));

  // 0.02 SUI of gas a coin: twelve cost 0.24 SUI and a thirteenth passes 85% of the pool's 0.3 SUI.
  const gas = (bytes: Uint8Array) => {
    const swaps = BigInt(count(dryRun(bytes), "confirm_swap_v3"));
    return simulationSuccess({ computation: 0n, storage: swaps * 20_000_000n, rebate: swaps * 19_000_000n });
  };
  const costly = await buildTradeBatch((await wallet({ simulation: gas })).dependencies, { trades }, OWNER);
  assert.deepEqual([costly.trades.length, costly.later.length], [12, 48]);
});

test("when nothing trades among those priced first, the others still wait for the next transaction", async () => {
  const { dependencies } = await wallet();
  const batch = await buildTradeBatch({ ...dependencies, tradeCoins: async () => new Map() }, { trades: sales(18) }, OWNER);
  assert.deepEqual([batch.kind, batch.left_out.length, batch.later], [null, 16, [meme(16), meme(17)]]);
});

test("a coin with no buyer, a lower price, a smaller balance or no answer is named before anything is built", async () => {
  const { dependencies } = await wallet({ held: { [balanceKey(SENDER, meme(2))]: HELD - 1n } });
  const { findRoute } = dependencies.router;
  const batch = await buildTradeBatch({
    ...dependencies,
    router: { ...dependencies.router, findRoute: async (request) =>
      request.from === meme(0) ? { status: "no_route" } : request.from === meme(3) ? { status: "unavailable", reason: "timeout" } : findRoute(request) },
    tradeCoins: async (types) => new Map(types.filter((type) => type !== meme(4)).map((type) => [type, { aftermathPool: null }])),
  }, { trades: sales(6).map((trade, n) => n === 1 ? { ...trade, min_out: PAYS.toString() } : trade) }, OWNER);
  assert.deepEqual(batch.left_out.map(({ reason }) => reason), ["no_market", "price_moved", "insufficient_balance", "try_again", "no_market"]);
  assert.deepEqual(batch.trades.map((trade) => trade.coin_type), [meme(5)]);

  // A curve buy that would bring less than its limit, and a coin whose curve is another one's.
  const curve = await buildTradeBatch((await wallet({ held: { [balanceKey(SENDER, SUI)]: PRESS } })).dependencies,
    { trades: [{ ...curveBuy, min_out: "18000000000000000000" }, { ...curveBuy, coin_type: meme(1) }, ...sales(1)] }, OWNER);
  assert.deepEqual(curve.left_out, [{ coin_type: TRADE_MEME_TYPE, reason: "price_moved" }, { coin_type: meme(1), reason: "no_market" }]);
  assert.equal(curve.trades.length, 1);
});

test("Blast pays the gas; only an outside wallet falls back to its own", async () => {
  const { dependencies, buy } = await wallet({ held: { [balanceKey(SENDER, SUI)]: 10n * PRESS } });
  const batch = await buildTradeBatch(dependencies, { trades: [await buy(0), await buy(1)] }, OWNER);
  const request = { sender: SENDER, ip: "127.0.0.1", now: () => 1_000 } as const;
  const privy = { kind: "privy", did: "did:privy:a", subject: "a" } as const;
  const outside = { kind: "wallet", address: SENDER, subject: "b" } as const;
  const reservation = { reservation_id: "00000000-0000-4000-8000-000000000001", transaction_bytes: "AAAA", sponsor_signature: "" as const, expires_at_ms: 9_000, gas_budget: "1" as const };
  const paid = tradeBatchBuildSchema.parse(await sponsorTradeBatch(async (call) => {
    assert.deepEqual([call.intent, call.sender, call.kindBytes], ["trade", SENDER, batch.kind!.sponsored]);
    return reservation;
  }, batch, { ...request, caller: privy }));
  assert.equal(paid.transaction!.payer, "blast");

  const full = async () => { throw new PresaleRouteError("budget_exceeded", { extra: { reason: "open_reservations" }, retryAfterSeconds: 30 }); };
  await assert.rejects(sponsorTradeBatch(full, batch, { ...request, caller: privy }), { code: "sponsorship_unavailable" });
  const own = tradeBatchBuildSchema.parse(await sponsorTradeBatch(full, batch, { ...request, caller: outside }));
  assert.equal(own.transaction!.payer, "wallet");
  // Its SUI pays the gas too, so the buys are split from the gas coin; Blast's own transaction never touches it.
  const fromGas = (kind: Kind) => kind.commands.some((command) => command.SplitCoins?.coin.$kind === "GasCoin");
  const { transaction } = own;
  assert.ok(transaction?.payer === "wallet" && fromGas(programmable(fromBase64(transaction.transaction_kind_bytes))));
  assert.ok(!fromGas(programmable(batch.kind!.sponsored)));
  await assert.rejects(sponsorTradeBatch(async () => { throw new PresaleRouteError("service_unavailable"); }, batch, { ...request, caller: outside }), { code: "service_unavailable" });
});

test("a price that moves before the sponsor looks asks every coin again, and none is sent", async () => {
  const { dependencies } = await wallet({ held: { [balanceKey(SENDER, meme(1))]: 0n } });
  const batch = await buildTradeBatch(dependencies, { trades: sales(18) }, OWNER);
  const moved = async () => { throw new PresaleRouteError("dry_run_failed", { extra: { move_abort: null, reason: "external_abort" } }); };
  const answer = tradeBatchBuildSchema.parse(await sponsorTradeBatch(moved, batch, { sender: SENDER, ip: "127.0.0.1", now: () => 1_000, caller: { kind: "wallet", address: SENDER, subject: "b" } }));
  assert.deepEqual([answer.transaction, answer.trades, answer.later], [null, [], [meme(16), meme(17)]]);
  assert.deepEqual(answer.left_out[0], { coin_type: meme(1), reason: "insufficient_balance" });
  assert.deepEqual(answer.left_out.slice(1).map(({ reason }) => reason), Array.from({ length: 15 }, () => "try_again"));
});

test("a request names each coin once, never sells what it is paid in, and pays a curve one way", () => {
  const [one, two] = sales(2, 1n, "usdc");
  const accepted = (trades: readonly unknown[]) => tradeBatchRequestSchema.safeParse({ trades }).success;
  assert.ok(accepted([one, two, curveBuy, { kind: "quote", coin_type: meme(5), quote_id: "q1.x" }]));
  const quoted = { ...curveBuy, amount: undefined, quote_id: "q1.x" };
  assert.ok(accepted([quoted]));
  for (const bad of [
    [one, one], [{ ...one, coin_type: USDC }], [{ ...one, coin_type: SUI }], [], [{ ...one, slippage_bps: 501 }],
    [{ ...curveBuy, quote_id: "q1.x" }], [{ ...curveBuy, amount: undefined }],
  ]) assert.ok(!accepted(bad));
});
