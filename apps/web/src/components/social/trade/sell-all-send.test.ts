import assert from "node:assert/strict";
import test from "node:test";

import { normalizeSuiAddress, toBase64 } from "@mysten/sui/utils";

import type { TradeBatchBuild } from "@blast/core/modules/social/contracts/trade-batch.ts";
import { SOCIAL_TRADE_BASE_COINS } from "@blast/core/web/contracts/trades.ts";

import { countdownOn } from "../../../../test/fixtures/social/escape-key.ts";
import { BATCH_COIN, batchBytes, batchWorld, onOwnGas, pass, RAN_WELL, stoppedAt } from "../../../../test/fixtures/social/trade/batch-fixtures.ts";
import { fixtureCoinType } from "../../../../test/fixtures/social/trade/trade-fixtures.ts";
import { TRADE_NOT_SIGNED } from "../trades/trade-flow.ts";
import { sellAllCoins, type SellAllEnd, type SellAllInput, type SellAllStep } from "./sell-all-send.ts";
import { saveSentTrade, sentTrades } from "./sent-trades.ts";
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
  return { address, world, input, steps, sell: () => sellAllCoins({ batch: async () => world.deps }, input) };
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

test("the coins past the hundred one request holds are sold in the next sale", async () => {
  const { world, input } = seller("0xe1");
  const coins = Array.from({ length: 101 }, (_, at) => ({ coinType: fixtureCoinType(`C${at}`), symbol: `C${at}`, atoms: "7", minOut: 30n }));
  const end = await sellAllCoins({ batch: async () => world.deps }, { ...input, coins });
  assert.deepEqual([end.stopped, world.requests.map((asked) => asked.length)], [null, [100, 1]]);
  assert.deepEqual(end.sold, coins.map(({ coinType }) => coinType));
});

test("a server that puts every coin off is not asked for ever", async () => {
  const { world, sell } = seller("0xd3");
  // A page that went on asking would get its sale at the third.
  world.answer = (build) => world.requests.length > 2 ? build : without(build, { later: [MOON, NOVA, KITE] });
  assert.equal((await sell()).stopped?.kind, "failed");
  assert.equal(world.requests.length, 1);
});

test("a no in the wallet sends nothing and says so calmly", async () => {
  const { world, sell } = seller("0xd4");
  world.sign = async () => { throw new Error("User rejected the request"); };
  const end = await sell();
  assert.deepEqual([end.stopped?.kind, end.sold, world.sent], ["cancelled", [], []]);
});

test("Escape while a sale is built stops it before its countdown, and what an earlier one sold stays sold", async (t) => {
  const { counted, escape } = countdownOn(t);
  const { world, sell } = seller("0xe5");
  world.answer = (build) => {
    if (world.requests.length === 1) return without(build, { later: [KITE] });
    escape();
    return build;
  };
  const end = await sell();
  assert.deepEqual([end.sold, end.stopped], [[MOON, NOVA], { kind: "cancelled", message: TRADE_NOT_SIGNED }]);
  assert.deepEqual([counted, world.signed.length], [["Sell all"], 1]);
});

test("Escape takes a sale out of the line behind another trade", async (t) => {
  const { escape } = countdownOn(t);
  const { address, world, sell } = seller("0xe6");
  const before = Promise.withResolvers<void>();
  t.after(() => before.resolve());
  void inTurn(address, null, () => before.promise);
  const sale = sell();
  await new Promise((resolve) => setTimeout(resolve, 20));
  escape();
  const end = await Promise.race([sale, new Promise<null>((resolve) => setTimeout(() => resolve(null), 1_000))]);
  assert.deepEqual([end?.stopped, world.requests], [{ kind: "cancelled", message: TRADE_NOT_SIGNED }, []]);
});

test("a coin that fails on Sui stays, and the others are sold without it", async () => {
  const { address, world, steps, sell } = seller("0xe0");
  world.answer = (build) => world.requests.length === 1 ? without(build, { later: [KITE] }) : build;
  const paid = world.changes;
  world.outcome = (digest) => {
    const fails = digest === world.signed[0];
    world.changes = fails ? [{ address, coinType: SOCIAL_TRADE_BASE_COINS.sui, amount: "-9" }] : paid;
    return fails ? stoppedAt(1) : RAN_WELL;
  };
  const end = await sell();
  assert.deepEqual([end.sold, end.received, end.kept, end.stopped], [[MOON, KITE], 86n, new Map([[NOVA, "try_again"]]), null]);
  assert.deepEqual(world.requests, [[MOON, NOVA, KITE], [MOON, KITE]]);
  assert.deepEqual(steps.map(({ sold }) => sold), [0, 0, 0, 0, 0, 0], "the failed transaction sold nothing");
});

test("a no after a sale that failed on Sui still says that it failed, with its digest", async (t) => {
  const { escape } = countdownOn(t);
  for (const [seed, no] of [["0xe7", "escape"], ["0xe8", "wallet"]] as const) {
    const { world, sell } = seller(seed);
    world.outcome = () => stoppedAt(1);
    const sign = world.sign;
    world.answer = (build) => {
      if (world.requests.length === 1) return build;
      if (no === "escape") escape();
      else world.sign = async () => { throw new Error("User rejected the request"); };
      return build;
    };
    const { sold, kept, stopped } = await sell();
    world.sign = sign;
    assert.ok(stopped?.kind === "failed" && stopped.digest === world.sent[0], `${no}: ${JSON.stringify(stopped)}`);
    assert.match(stopped.message, /failed on Sui/);
    assert.deepEqual([sold, [...kept], world.sent.length], [[], [[NOVA, "try_again"]], 1]);
  }
});

test("200 coins go out sixteen at a time, and each step says how many are sold", async () => {
  const { world, input, steps } = seller("0xe1");
  const coins = Array.from({ length: 200 }, (_, at) => fixtureCoinType(`C${at}`));
  world.answer = (build) => without(build, { later: build.trades.slice(16).map((trade) => trade.coin_type) });
  const end = await sellAllCoins({ batch: async () => world.deps }, { ...input, coins: coins.map((coinType) => ({ coinType, symbol: "C", atoms: "7", minOut: 30n })) });
  assert.deepEqual([end.sold, end.stopped, world.sent.length], [coins, null, 13]);
  assert.deepEqual(steps.filter(({ phase }) => phase === "selling").map(({ sold }) => sold), Array.from({ length: 13 }, (_, at) => at * 16));
});

test("a sale that keeps failing on Sui stops at the third time, and names the coins it failed on", async () => {
  const { world, input } = seller("0xd5");
  world.outcome = () => stoppedAt(1);
  world.changes = [];
  const names = ["MOON", "NOVA", "KITE", "FOG", "LEAF"];
  const end = await sellAllCoins({ batch: async () => world.deps }, { ...input, coins: names.map((symbol) => ({ coinType: fixtureCoinType(symbol), symbol, atoms: "7", minOut: 30n })) });
  assert.deepEqual([end.sold, end.received, [...end.kept.keys()]], [[], 0n, ["NOVA", "KITE", "FOG"].map(fixtureCoinType)]);
  assert.ok(end.stopped?.kind === "failed" && end.stopped.digest === world.sent[2]);
  assert.match(end.stopped.message, /You still have your coins/);
});

test("a sale Sui does not show yet blocks the next one for three minutes, and only one of the two can land", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const { address, world, sell } = seller("0xd6");
  world.outcome = () => null;
  const selling = sell();
  await pass(t.mock.timers, 50_000);
  const { stopped, sold } = await selling;
  assert.ok(stopped?.kind === "unsettled");
  assert.deepEqual([stopped.coins, sold], [[MOON, NOVA, KITE], []], "nobody says it sold");
  assert.deepEqual(sentTrades(address).map(({ sellAll }) => sellAll), [true], "a reload knows it was a Sell all");

  world.outcome = (digest) => digest === world.signed[0] ? null : RAN_WELL;
  assert.match(((await sell()).stopped as { message: string }).message, /last sale is still going through/);
  assert.equal(world.requests.length, 1, "a second press asks for nothing while the first may land");

  t.mock.timers.tick(2 * 60_000);
  assert.match(((await sell()).stopped as { message: string }).message, /last sale is still going through/);

  t.mock.timers.tick(60_000);
  assert.deepEqual((await sell()).sold, [MOON, NOVA, KITE]);
  assert.equal(world.spends.length, 2);
  assert.deepEqual(world.spends[1], world.spends[0], "both take the same coin at the same version, so Sui runs one of them");
});

test("a second sale that uses none of the first one's coins is not sent while the first may land", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const { address, world, input, sell } = seller("0xe2");
  world.outcome = () => null;
  const first = sellAllCoins({ batch: async () => world.deps }, { ...input, coins: input.coins.slice(0, 1) });
  await pass(t.mock.timers, 50_000);
  assert.equal((await first).stopped?.kind, "unsettled");

  // More of it came in: the server takes that coin object, so Sui would run both.
  const received = { ...BATCH_COIN, objectId: normalizeSuiAddress("0xc1") };
  const sameCoin = world.answer;
  world.answer = (build) => ({ ...build, transaction: { ...build.transaction, transaction_bytes: toBase64(batchBytes(address, build.trades.length, 9, received)) } });
  world.outcome = (digest) => digest === world.signed[0] ? null : RAN_WELL;
  t.mock.timers.tick(3 * 60_000);
  assert.match(((await sell()).stopped as { message: string }).message, /last sale of MOON may still go through/);
  const otherCoin = world.answer;
  Object.assign(world, { answer: sameCoin, immutable: true });
  assert.match(((await sell()).stopped as { message: string }).message, /last sale of MOON/, "an object nobody uses up proves nothing");
  Object.assign(world, { answer: otherCoin, immutable: false });
  assert.equal(world.sent.length, 1);
  assert.deepEqual((await sellAllCoins({ batch: async () => world.deps }, { ...input, coins: input.coins.slice(1) })).sold, [NOVA, KITE], "coins it does not hold can go");

  // The first one goes through while the wallet still asks about the second.
  world.sign = async () => { world.outcome = () => RAN_WELL; };
  const before = world.sent.length;
  assert.match(((await sell()).stopped as { message: string }).message, /last sale of MOON/);
  assert.equal(world.sent.length, before, "the second is not sent on top of it");
});

test("a sale that fails for good while the wallet still asks holds up nothing", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const { world, sell } = seller("0xe4");
  world.outcome = () => null;
  const first = sell();
  await pass(t.mock.timers, 50_000);
  assert.equal((await first).stopped?.kind, "unsettled");
  t.mock.timers.tick(3 * 60_000);
  world.sign = async () => { world.outcome = (digest) => digest === world.signed[0] ? stoppedAt(0) : RAN_WELL; };
  assert.deepEqual((await sell()).sold, [MOON, NOVA, KITE]);
});

test("each step says once the wallet pays the network fee itself, and the end is less that fee", async () => {
  const { address, world, steps, sell } = seller("0xe3", "wallet");
  // Dust for less than its fee, then a sale whose fee Blast pays.
  world.answer = (build) => {
    const first = world.requests.length === 1;
    world.changes = [{ address, coinType: SOCIAL_TRADE_BASE_COINS.sui, amount: first ? "-9" : "4" }];
    return first ? onOwnGas(without(build, { later: [KITE] })) : build;
  };
  assert.equal((await sell()).received, -5n);
  assert.deepEqual(steps.map(({ walletPays }) => walletPays), [false, true, true, true, true, true]);
});

test("a sale whose coins were used by another transaction can no longer land, and the next one goes at once", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const { world, sell } = seller("0xde");
  world.outcome = () => null;
  const selling = sell();
  await pass(t.mock.timers, 50_000);
  assert.equal((await selling).stopped?.kind, "unsettled");
  world.coin = { version: "8", usedBy: "7".repeat(44) };
  world.outcome = (digest) => digest === world.signed[0] ? null : RAN_WELL;
  assert.deepEqual((await sell()).sold, [MOON, NOVA, KITE]);
});

test("a buy of the same coin that Sui does not show yet holds up no sale", async () => {
  const { address, world, sell } = seller("0xd8");
  world.outcome = (digest) => digest === world.signed[0] ? RAN_WELL : null;
  saveSentTrade(address, { digest: "9".repeat(44), sentAt: Date.now(), sponsored: true, coins: [{ side: "buy", coin: MOON, symbol: "MOON", amount: "2 SUI" }], objects: [] });
  assert.deepEqual((await sell()).sold, [MOON, NOVA, KITE]);
});

test("a sale of a coin on its curve names the curve to the server and keeps it, so the coin's own page hears of it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const { address, world, input } = seller("0xd9");
  world.outcome = () => null;
  const selling = sellAllCoins({ batch: async () => world.deps }, { ...input, coins: input.coins.map((coin) => coin.symbol === "MOON" ? { ...coin, launchId: "0x1a" } : coin) });
  await pass(t.mock.timers, 50_000);
  await selling;
  assert.deepEqual(world.curves, [["0x1a", undefined, undefined]]);
  assert.deepEqual(sentTrades(address)[0]?.coins.map(({ launchId }) => launchId), ["0x1a", undefined, undefined]);
});

test("another wallet of the account ends the sale before its second transaction, and the end says what the first sold", async () => {
  const { world, input } = seller("0xdb");
  world.answer = (build) => without(build, { later: [KITE] });
  const onStep = ({ phase, sale }: SellAllStep) => { if (phase === "preparing" && sale === 2) world.active = normalizeSuiAddress("0xdc"); };
  const end = await sellAllCoins({ batch: async () => world.deps }, { ...input, onStep });
  assert.deepEqual([end.sold, end.received, world.sent.length], [[MOON, NOVA], 95n, 1]);
  assert.match((end.stopped as { message: string }).message, /Your account changed\. Nothing was sent/);
});

test("a sale that cannot start asks for nothing and says why", async () => {
  const { world, input } = seller("0xda");
  const stopped = async (batch: Parameters<typeof sellAllCoins>[0]["batch"]) => (await sellAllCoins({ batch }, input)).stopped;
  assert.deepEqual(await stopped(async () => ({ refused: "Switching wallets." })), { kind: "failed", message: "Switching wallets." });
  assert.deepEqual(await stopped(async () => { throw new Error("chunk 41 failed to load"); }), { kind: "failed", message: "The sale could not start. Check your connection and try again." });
  assert.deepEqual(world.requests, []);
});

test("a sale whose code never comes lets go of its coins after 30 seconds", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const { world, input } = seller("0xdf");
  const ends: SellAllEnd[] = [];
  void sellAllCoins({ batch: () => new Promise(() => undefined) }, input).then((end) => ends.push(end));
  await pass(t.mock.timers, 29_000);
  assert.equal(ends.length, 0);
  await pass(t.mock.timers, 1_500);
  assert.deepEqual([ends[0]?.stopped, ends[0]?.sold, world.requests], [{ kind: "failed", message: "The sale could not start. Check your connection and try again." }, [], []]);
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
