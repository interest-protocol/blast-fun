import assert from "node:assert/strict";
import test from "node:test";
import { previewBuy } from "@interest-protocol/blast-sdk/launchpad";
import { bcs } from "@mysten/sui/bcs";
import { TransactionDataBuilder } from "@mysten/sui/transactions";
import { normalizeSuiAddress, toBase64 } from "@mysten/sui/utils";

import { APP_CONTRACTS } from "@blast/core/modules/sponsor/app-contracts.ts";
import { PresaleRouteError } from "@blast/core/modules/presale/route-kit/errors.ts";
import { createSemaphore } from "@blast/server/lib/concurrency.ts";
import type { BlastTradeFee } from "@blast/core/lib/blast-trade-fee.ts";
import type { TradeCoin } from "@blast/server/modules/social/trades/coins.ts";
import { tradeQuoteKey } from "@blast/server/modules/social/trades/quote-token.ts";
import type { TradeRoute, TradeRouter } from "@blast/server/modules/social/trades/aggregator.ts";
import { createTradeFixtureChain, tradeFixtureCurve, TRADE_LAUNCH_ID, TRADE_MEME_TYPE } from "../../../../../../core/test/fixtures/launchpad/trade/trade-fixtures.ts";
import { NON_PRODUCTION_MANIFEST } from "../../../../../../core/test/fixtures/modules/launchpad-coin/manifest-fixtures.ts";
import { SUI_MAINNET_CHAIN_IDENTIFIER } from "../../../../../../core/test/fixtures/modules/presale/deployment/fixtures.ts";
import { AGGREGATOR_PACKAGE, balanceKey, offlineTradeChain, replayRouter, SENDER, SUI, USDC } from "../../../../../test/fixtures/modules/social/trades/fixtures.ts";
import type { TradeAsk } from "../chains.ts";
import { createSuiGas, type SuiFacts } from "./gas.ts";
import { createSuiTrades } from "./trades.ts";

const { receiver, parts_per_million: ppm } = APP_CONTRACTS.get(1)!.sui.blast_fee;
const FEE: BlastTradeFee = { bps: ppm / 100, ppm, receiver };
const POOL_COIN = `0x${"ab".repeat(32)}::dog::DOG`;
const coin = (coinType: string): TradeCoin => ({ coinType, symbol: "X", decimals: 6, usdPrice: "1", presaleId: null, aftermathPool: null });
const ask = (assetId: string, change: Partial<TradeAsk> = {}): TradeAsk =>
  ({ side: "buy", assetId: `sui:${assetId}`, payAtoms: 20_000_000n, slippageBps: 100, feeBps: 30, contractsVersion: 1, ...change });

/** One pool per pair, twice as many atoms out as in, with the router's own fee on what comes out. */
async function world(quoteType = SUI, published?: string) {
  const asked: string[] = [];
  const recorded = await replayRouter(undefined, FEE).router.findRoute({ from: SUI, target: USDC, amount: 1_000_000_000n, byAmountIn: true }) as { route: TradeRoute };
  const [path] = recorded.route.paths;
  const router = (fee: BlastTradeFee | null, name: string): TradeRouter => ({
    ...replayRouter(undefined, fee ?? undefined).router,
    fee,
    async findRoute({ from, target, amount }) {
      asked.push(name);
      const blastFee = amount * 2n * BigInt(fee?.ppm ?? 0) / 1_000_000n;
      return { status: "route", route: {
        requestId: "", amountIn: amount, amountOut: amount * 2n - blastFee, blastFee, aggregatorPackage: AGGREGATOR_PACKAGE, deviationRatio: null,
        paths: [{ ...path!, from, target, amountIn: amount, amountOut: amount * 2n, ...(published && { publishedAt: published }) }],
      } };
    },
  });
  const offline = offlineTradeChain({ balances: { [balanceKey(SENDER, USDC)]: 50_000_000n, [balanceKey(SENDER, POOL_COIN)]: 50_000_000n } });
  const curve = createTradeFixtureChain({ quoteType });
  const chain = { ...offline, client: { core: {
    ...curve.client.core,
    getBalance: offline.client.core.getBalance,
    getMoveFunction: offline.client.core.getMoveFunction,
    listCoins: offline.client.core.listCoins,
    resolveTransactionPlugin: offline.client.core.resolveTransactionPlugin,
    async getObjects(input: { objectIds: string[] }) {
      const found = await curve.client.core.getObjects(input);
      const other = await offline.client.core.getObjects(input);
      return { objects: found.objects.map((object, at) => (object instanceof Error ? other.objects[at]! : object)) };
    },
  } } as typeof offline.client };
  const reserved: Uint8Array[] = [];
  let refusal: PresaleRouteError | null = null;
  const sponsorBatch = async ({ kindBytes, sender }: { kindBytes: Uint8Array; sender: string }) => {
    if (refusal) throw refusal;
    reserved.push(kindBytes);
    const bytes = TransactionDataBuilder.fromKindBytes(kindBytes).build({ overrides: {
      sender, gasData: { budget: "1000", price: "1000", owner: normalizeSuiAddress("0x9a5"), payment: [] }, expiration: { $kind: "ValidDuring", ValidDuring: { minEpoch: "7", maxEpoch: "8", minTimestamp: null, maxTimestamp: null, chain: SUI_MAINNET_CHAIN_IDENTIFIER, nonce: 1 } },
    } });
    return { reservation_id: "r1", transaction_bytes: toBase64(bytes), expires_at_ms: 100_000 };
  };
  const trades = createSuiTrades({
    batch: () => ({
      chain, router: router(FEE, "with fee"), quoteKey: tradeQuoteKey("app-orders-offline-test-key-at-least-32-characters"), manifest: NON_PRODUCTION_MANIFEST, mode: "non-production",
      tradeCoins: async (types) => new Map(types.map((type) => [type, { aftermathPool: null }])), slots: createSemaphore(2), gasCapMist: 300_000_000n, now: Date.now,
    }),
    freeRouter: () => router(null, "free"),
    coins: async (types) => new Map(types.map((type) => [type, coin(type)])),
    launchOf: async (type) => (type === TRADE_MEME_TYPE ? TRADE_LAUNCH_ID : null),
    pads: { price: async () => null, build: async () => null },
    gas: createSuiGas({ sponsor: () => ({ sponsor: sponsorBatch, sponsorBatch }), ownerOf: async () => "did:privy:me", now: () => 10_000 }),
  });
  return { trades, asked, reserved, refuse: (error: PresaleRouteError) => { refusal = error; } };
}
const signal = new AbortController().signal;
type Price = Exclude<Awaited<ReturnType<ReturnType<typeof createSuiTrades>["price"]>>, { refused: string }>;

test("a buy in a pool carries Blast's fee; a sale, and a coin on its Blast launch, carry none, also not on the swap to SUI", async () => {
  const { trades, asked } = await world();
  const pool = await trades.price(ask(POOL_COIN), signal) as Price;
  assert.deepEqual([pool.blastFeeBps, pool.blastFeeUsd, pool.receiveAtoms], [30, 60_000n, 39_880_000n]);
  const sold = await trades.price(ask(POOL_COIN, { side: "sell" }), signal) as Price;
  assert.deepEqual([sold.blastFeeBps, sold.blastFeeUsd, sold.receiveAtoms, sold.minReceiveAtoms], [0, 0n, 40_000_000n, 39_600_000n]);
  assert.deepEqual(asked.splice(0), ["with fee", "free"]);

  for (const side of ["buy", "sell"] as const) {
    const launch = await trades.price(ask(TRADE_MEME_TYPE, { side, payAtoms: 20_000_000_000n }), signal) as Price;
    assert.deepEqual([launch.blastFeeBps, launch.blastFeeUsd], [0, 0n]);
    assert.ok(launch.receiveAtoms > 0n && launch.minReceiveAtoms < launch.receiveAtoms);
  }
  assert.deepEqual(asked.splice(0), ["free", "free"]);

  const usdcLaunch = await world(USDC);
  assert.equal((await usdcLaunch.trades.price(ask(TRADE_MEME_TYPE), signal) as Price).blastFeeBps, 0);
  assert.deepEqual(usdcLaunch.asked, [], "a launch that takes USDC needs no swap");
});

test("a buy through a swap that would fill the curve is refused at the price", async () => {
  const { trades } = await world();
  const price = (payAtoms: bigint) => trades.price(ask(TRADE_MEME_TYPE, { payAtoms }), signal);
  let [fits, fills] = [1_000_000n, 1n << 60n];
  while (fills - fits > 1n) {
    const middle = (fits + fills) / 2n;
    if ("refused" in await price(middle)) fills = middle;
    else fits = middle;
  }
  assert.deepEqual(await price(fills), { refused: "no_route", details: { reason: "nearly_full" } });
  // The router gives twice the payment, and the curve takes its fee of that.
  const crosses = (payAtoms: bigint) => previewBuy(tradeFixtureCurve(), payAtoms * 2n).crossedThreshold;
  assert.deepEqual([crosses(fits), crosses(fills)], [false, true]);
});

test("a built trade holds the least amount, and pays the fee of the app's own contract list", async () => {
  const { trades, reserved } = await world();
  for (const side of ["buy", "sell"] as const) {
    const built = await trades.build({ ...ask(POOL_COIN, { side, feeBps: side === "buy" ? 30 : 0 }), sender: SENDER, minReceiveAtoms: 39_000_000n }, signal);
    assert.ok(!("refused" in built));
    assert.deepEqual([built.pay, built.receive], [
      { assetId: `sui:${side === "buy" ? USDC : POOL_COIN}`, atoms: 20_000_000n },
      { assetId: `sui:${side === "buy" ? POOL_COIN : USDC}`, minAtoms: 39_000_000n, to: SENDER, promised: true },
    ]);
    assert.deepEqual([built.payload.type, built.approveByMs, built.facts], ["sui_transaction", 90_000, { reservationId: "r1", lastEpoch: 8, endMs: 160_000 } satisfies SuiFacts]);
    assert.equal(built.settledByMs, 170_000);
    const { commands, inputs } = bcs.TransactionKind.parse(reserved.at(-1)!).ProgrammableTransaction!;
    assert.deepEqual(commands.slice(-3).map((command) => command.MoveCall?.function), ["timestamp_ms", "checked_sub", "destroy_some"], "the trade stops itself");
    const swap = commands.find((command) => command.MoveCall?.function === "new_swap_context_v3")!.MoveCall!;
    const number = (at: number) => BigInt(bcs.u64().fromBase64(inputs[swap.arguments[at]!.Input!]!.Pure!.bytes));
    assert.equal(number(2), 20_000_000n, "another amount here would shrink the least one");
    assert.ok(number(3) >= 39_000_000n, "the chain holds the least amount after the fee");
  }
  assert.deepEqual(await trades.build({ ...ask(POOL_COIN), sender: SENDER, minReceiveAtoms: 50_000_000n }, signal), { refused: "price_changed" });
});

test("a coin that left its launch since the price is not built with another fee; a sale has none in either place", async () => {
  const { trades, reserved } = await world();
  const built = async (side: "buy" | "sell") => {
    const { blastFeeBps } = await trades.price(ask(TRADE_MEME_TYPE, { side, payAtoms: 20_000_000_000n }), signal) as Price;
    return trades.build({ ...ask(POOL_COIN, { side, feeBps: blastFeeBps }), sender: SENDER, minReceiveAtoms: 1n }, signal);
  };
  assert.deepEqual(await built("buy"), { refused: "price_changed" });
  assert.deepEqual(reserved, []);
  assert.equal("refused" in await built("sell"), false);
});

test("a contract the app does not know, and a spent gas allowance, refuse instead of building", async () => {
  const unknown = await world(SUI, normalizeSuiAddress("0xbad"));
  assert.deepEqual(await unknown.trades.price(ask(POOL_COIN), signal), { refused: "no_route" });
  assert.deepEqual(await unknown.trades.build({ ...ask(POOL_COIN), sender: SENDER, minReceiveAtoms: 1n }, signal), { refused: "no_route" });
  // The fixture's launch is no contract of the live site, so the last check stops it before any gas.
  const launch = await world();
  assert.deepEqual(await launch.trades.build({ ...ask(TRADE_MEME_TYPE, { payAtoms: 20_000_000n, feeBps: 0 }), sender: SENDER, minReceiveAtoms: 1n }, signal), { refused: "no_route" });
  assert.deepEqual([unknown.reserved, launch.reserved], [[], []]);

  const spent = await world();
  spent.refuse(new PresaleRouteError("rate_limited"));
  assert.deepEqual(await spent.trades.build({ ...ask(POOL_COIN), sender: SENDER, minReceiveAtoms: 1n }, signal), { refused: "network_fee_unavailable" });
  spent.refuse(new PresaleRouteError("budget_exceeded", { extra: { reason: "open_reservations" }, retryAfterSeconds: 1 }));
  await assert.rejects(spent.trades.build({ ...ask(POOL_COIN), sender: SENDER, minReceiveAtoms: 1n }, signal), PresaleRouteError, "the next look asks again");
});
