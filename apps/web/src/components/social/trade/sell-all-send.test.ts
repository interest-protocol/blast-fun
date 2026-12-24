import assert from "node:assert/strict";
import test from "node:test";

import { normalizeSuiAddress } from "@mysten/sui/utils";

import type { TradeBatchBuild } from "@blast/core/modules/social/contracts/trade-batch.ts";
import { SOCIAL_TRADE_BASE_COINS } from "@blast/core/web/contracts/trades.ts";

import { batchWorld, pass, RAN_WELL, stoppedAt } from "../../../../test/fixtures/social/trade/batch-fixtures.ts";
import { fixtureCoinType } from "../../../../test/fixtures/social/trade/trade-fixtures.ts";
import { sellAllCoins, type SellAllInput, type SellAllStep } from "./sell-all-send.ts";
import { sentTrades } from "./sent-trades.ts";
import { inTurn } from "./trade-turns.ts";

const NAMES = ["MOON", "NOVA", "KITE"] as const;
const [MOON, NOVA, KITE] = NAMES.map(fixtureCoinType) as [string, string, string];

/** A wallet that holds three coins, and what each transaction pays it. */
function seller(wallet: string, signer: "privy" | "wallet" = "privy") {
  const address = normalizeSuiAddress(wallet);
  const world = batchWorld(address, { signer });
  world.changes = [{ address, coinType: SOCIAL_TRADE_BASE_COINS.sui, amount: "95" }, { address, coinType: MOON, amount: "-7" }, { address: normalizeSuiAddress("0x5b"), coinType: SOCIAL_TRADE_BASE_COINS.sui, amount: "-9" }];
  const steps: SellAllStep[] = [];
  const input: SellAllInput = {
    payout: "sui", slippageBps: 100, walletAddress: address, onStep: (step) => steps.push(step),
    coins: NAMES.map((symbol) => ({ coinType: fixtureCoinType(symbol), symbol, atoms: "7", minOut: 30n })),
  };
  return { address, world, input, steps, sell: () => sellAllCoins(world.deps, input) };
}

/** The server's answer without the coins it puts off or leaves out. */
function without(build: TradeBatchBuild, change: Partial<Pick<TradeBatchBuild, "later" | "left_out">>): TradeBatchBuild {
  const away = new Set([...change.later ?? [], ...(change.left_out ?? []).map((trade) => trade.coin_type)]);
  const trades = build.trades.filter((trade) => !away.has(trade.coin_type));
  return { ...build, ...change, trades, transaction: trades.length > 0 ? build.transaction : null };
}

test("one signature sells every coin that fits; only what did not fit is asked for again, once the first sale landed", async () => {
  const { address, world, steps, sell } = seller("0xd1");
  world.answer = (build) => world.requests.length === 1 ? without(build, { later: [KITE], left_out: [{ coin_type: NOVA, reason: "no_market" }] }) : build;
  const end = await sell();
  assert.deepEqual([end.stopped, end.sold, end.kept], [null, [MOON, KITE], new Map([[NOVA, "no_market"]])]);
  assert.equal(end.received, 190n, "what the wallet itself gained, from Sui");
  assert.deepEqual(world.requests, [[MOON, NOVA, KITE], [KITE]], "a coin that stayed never comes back, a sold one is never sent again");
  assert.deepEqual([world.signed.length, world.sent], [2, world.signed]);
  assert.deepEqual(steps.map(({ phase, sale, more }) => `${phase} ${sale}${more ? "+" : ""}`), ["preparing 1", "signing 1+", "selling 1+", "preparing 2", "signing 2", "selling 2"]);
  assert.deepEqual(sentTrades(address), [], "nothing is left on the way");
});

test("coins that all stay do not stop the ones that wait behind them", async () => {
  const { world, sell } = seller("0xd2");
  world.answer = (build) => world.requests.length === 1 ? without(build, { later: [KITE], left_out: [MOON, NOVA].map((coin_type) => ({ coin_type, reason: "price_moved" })) }) : build;
  const end = await sell();
  assert.deepEqual([end.sold, end.kept.size, end.stopped, world.signed.length], [[KITE], 2, null, 1]);
});

test("a server that puts every coin off is not asked for ever", async () => {
  const { world, sell } = seller("0xd3");
  world.answer = (build) => without(build, { later: [MOON, NOVA, KITE] });
  assert.equal((await sell()).stopped?.kind, "failed");
  assert.equal(world.requests.length, 1);
});

test("a no in the wallet sends nothing and says so calmly", async () => {
  const { world, sell } = seller("0xd4");
  world.sign = async () => { throw new Error("User rejected the request"); };
  const end = await sell();
  assert.deepEqual([end.stopped?.kind, end.sold, world.sent], ["cancelled", [], []]);
});

test("a sale that failed on Sui sold nothing, and names the coin it failed on", async () => {
  const { world, sell } = seller("0xd5");
  world.outcome = () => stoppedAt(1);
  const end = await sell();
  assert.deepEqual([end.sold, end.received, end.kept], [[], 0n, new Map([[NOVA, "try_again"]])]);
  assert.ok(end.stopped?.kind === "failed" && end.stopped.digest === world.sent[0]);
  assert.match(end.stopped.message, /You still have your coins/);
});

test("a sale Sui does not show yet blocks the next one until it settles or can no longer land", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const { world, sell } = seller("0xd6");
  world.outcome = () => null;
  const selling = sell();
  await pass(t.mock.timers, 50_000);
  const { stopped, sold } = await selling;
  assert.ok(stopped?.kind === "unsettled");
  assert.deepEqual([stopped.coins, sold], [[MOON, NOVA, KITE], []], "nobody says it sold");

  assert.match(((await sell()).stopped as { message: string }).message, /last sale is still going through/);
  assert.equal(world.requests.length, 1, "a second press asks for nothing while the first may land");

  t.mock.timers.tick(3 * 60_000);
  world.outcome = (digest) => digest === world.signed[0] ? null : RAN_WELL;
  assert.deepEqual((await sell()).sold, [MOON, NOVA, KITE], "it sells once the first can no longer land");
});

test("a sale waits for the wallet's trade before it, and its prices are asked only then", async () => {
  const { address, world, sell } = seller("0xd7");
  const before = Promise.withResolvers<void>();
  const buying = inTurn(address, [SOCIAL_TRADE_BASE_COINS.sui], () => before.promise);
  const selling = sell();
  for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(world.requests, []);
  before.resolve();
  await buying;
  assert.equal((await selling).sold.length, 3);
});
