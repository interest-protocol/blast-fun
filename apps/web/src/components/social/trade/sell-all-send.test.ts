import assert from "node:assert/strict";
import test from "node:test";

import { normalizeSuiAddress, toBase64 } from "@mysten/sui/utils";

import type { TradeBatchBuild } from "@blast/core/modules/social/contracts/trade-batch.ts";
import { SOCIAL_TRADE_BASE_COINS } from "@blast/core/web/contracts/trades.ts";

import { BATCH_COIN, batchBytes, batchWorld, browserStorage, onOwnGas, pass, RAN_WELL, stoppedAt } from "../../../../test/fixtures/social/trade/batch-fixtures.ts";
import { fixtureCoinType } from "../../../../test/fixtures/social/trade/trade-fixtures.ts";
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
  assert.deepEqual(steps.map(({ phase, sale, more }) => `${phase} ${sale}${more ? "+" : ""}`), ["preparing 1", "preparing 1+", "signing 1+", "selling 1+", "preparing 2", "preparing 2", "signing 2", "selling 2"]);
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
  assert.deepEqual(steps.map(({ sold }) => sold), [0, 0, 0, 0, 0, 0, 0, 0], "the failed transaction sold nothing");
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

test("the coins of a sale Sui does not show yet stay out of the next one for three minutes, and only one of the two can land", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const { address, world, input, steps, sell } = seller("0xd6");
  world.outcome = () => null;
  const selling = sell();
  await pass(t.mock.timers, 50_000);
  const { stopped, sold } = await selling;
  assert.ok(stopped?.kind === "unsettled");
  assert.deepEqual([stopped.coins, sold], [[MOON, NOVA, KITE], []], "nobody says it sold");
  assert.deepEqual(sentTrades(address).map(({ sellAll }) => sellAll), [true], "a reload knows it was a Sell all");

  const all = new Map([MOON, NOVA, KITE].map((coin) => [coin, "open_sale"]));
  const again = await sell();
  assert.deepEqual([again.kept, again.sold, again.stopped, world.requests.length], [all, [], null, 1], "a second press asks for nothing while the first may land");

  world.outcome = (digest) => digest === world.signed[0] ? null : RAN_WELL;
  steps.length = 0;
  const other = { coinType: fixtureCoinType("FOG"), symbol: "FOG", atoms: "7", minOut: 30n };
  const withOther = await sellAllCoins({ batch: async () => world.deps }, { ...input, coins: [...input.coins, other] });
  assert.deepEqual([withOther.kept, withOther.sold, withOther.stopped, world.requests[1]], [all, [other.coinType], null, [other.coinType]], "a coin it does not hold sells");
  assert.deepEqual(steps.map(({ phase, sale }) => `${phase} ${sale}`), ["preparing 1", "preparing 1", "signing 1", "selling 1"]);

  t.mock.timers.tick(2 * 60_000);
  assert.deepEqual((await sell()).kept, all);

  t.mock.timers.tick(60_000);
  assert.deepEqual((await sell()).sold, [MOON, NOVA, KITE]);
  assert.equal(world.spends.length, 3);
  assert.deepEqual(world.spends[2], world.spends[0], "both take the same coin at the same version, so Sui runs one of them");
});

test("a coin whose last sale may land beside this one stays, and the others go without it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const { address, world, input, steps, sell } = seller("0xe2");
  world.outcome = () => null;
  const first = sellAllCoins({ batch: async () => world.deps }, { ...input, coins: input.coins.slice(0, 1) });
  await pass(t.mock.timers, 50_000);
  assert.equal((await first).stopped?.kind, "unsettled");

  // More of it came in: the server takes that coin object, so Sui would run both.
  const received = { ...BATCH_COIN, objectId: normalizeSuiAddress("0xc1") };
  const sameCoin = world.answer;
  const otherCoin = (build: TradeBatchBuild) => ({ ...build, transaction: { ...build.transaction, transaction_bytes: toBase64(batchBytes(address, build.trades.length, 9, received)) } });
  world.outcome = (digest) => digest === world.signed[0] ? null : RAN_WELL;
  const without = async (minutes: number, why: string) => {
    t.mock.timers.tick(minutes * 60_000);
    world.requests.length = steps.length = 0;
    const signed = world.signed.length;
    const end = await sell();
    assert.deepEqual([end.kept, end.sold, end.stopped], [new Map([[MOON, "open_sale"]]), [NOVA, KITE], null], why);
    assert.deepEqual([world.requests, world.signed.length - signed], [[[MOON, NOVA, KITE], [NOVA, KITE]], 1], "the wallet is asked once, for the coins that go");
    assert.deepEqual(new Set(steps.map(({ sale }) => sale)), new Set([1]));
  };
  world.answer = otherCoin;
  await without(3, "three minutes later");
  Object.assign(world, { answer: sameCoin, immutable: true });
  await without(0, "an object nobody uses up proves nothing");
  Object.assign(world, { answer: otherCoin, immutable: false });
  // Astra, 2026-12-31: live forgets the first sale after fifteen minutes, and a Sell all that only says no is stuck.
  await without(13, "sixteen minutes later");

  const alone = await sellAllCoins({ batch: async () => world.deps }, { ...input, coins: input.coins.slice(0, 1) });
  assert.deepEqual([alone.kept, alone.sold, alone.stopped], [new Map([[MOON, "open_sale"]]), [], null]);
});

test("an earlier sale that turns out to land beside this one while the wallet asks stops it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const { world, sell } = seller("0xe5");
  world.outcome = () => null;
  const first = sell();
  await pass(t.mock.timers, 50_000);
  assert.equal((await first).stopped?.kind, "unsettled");
  t.mock.timers.tick(3 * 60_000);
  world.sign = async () => { world.immutable = true; };
  const before = world.sent.length;
  assert.match(((await sell()).stopped as { message: string }).message, /last sale of MOON may still go through\. Nothing was sent/);
  assert.equal(world.sent.length, before);
});

// Astra, 2026-12-31: a sale that went through while another coin was being left out was sold a second time.
test("an earlier sale that goes through while Sell all is built stays out, though the next build takes what the coin holds since", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const { address, world, input, steps, sell } = seller("0xe6");
  const [A, B] = ["8".repeat(44), "7".repeat(44)] as const;
  const taken = [{ id: BATCH_COIN.objectId, version: BATCH_COIN.version }];
  const sale = (coin: string, symbol: string) => ({ sentAt: Date.now() - 5 * 60_000, sponsored: true, coins: [{ side: "sell" as const, coin, symbol, amount: "100%" }] });
  saveSentTrade(address, { ...sale(MOON, "MOON"), digest: A, objects: [] });
  saveSentTrade(address, { ...sale(NOVA, "NOVA"), digest: B, objects: taken });
  let landed = false;
  world.outcome = (digest) => digest === A || (digest === B && !landed) ? null : RAN_WELL;
  world.answer = (build) => {
    if (world.requests.length === 1) return build;
    landed = true;
    return { ...build, transaction: { ...build.transaction, transaction_bytes: toBase64(batchBytes(address, build.trades.length, 9, { ...BATCH_COIN, version: "8" })) } };
  };
  const end = await sell();
  assert.deepEqual([end.kept, end.sold, end.stopped], [new Map([[MOON, "open_sale"], [NOVA, "insufficient_balance"]]), [KITE], null]);
  assert.deepEqual([world.requests, world.sent.length], [[[MOON, NOVA, KITE], [NOVA, KITE], [KITE]], 1]);
  assert.deepEqual(steps.filter(({ phase }) => phase === "signing").map(({ kept }) => kept), [end.kept], "the page hears what stays before the wallet asks");
  assert.equal(input.coins.length, 3);
});

test("an earlier sale that goes through while the wallet asks, or before a second transaction, is not repeated", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const open = (address: string) => saveSentTrade(address, { digest: "8".repeat(44), sentAt: Date.now() - 5 * 60_000, sponsored: true, coins: [{ side: "sell", coin: KITE, symbol: "KITE", amount: "100%" }], objects: [{ id: BATCH_COIN.objectId, version: BATCH_COIN.version }] });
  let landed = false;
  const outcome = (digest: string) => digest === "8".repeat(44) && !landed ? null : RAN_WELL;
  const asking = seller("0xe7");
  open(asking.address);
  Object.assign(asking.world, { outcome, sign: async () => { landed = true; } });
  assert.match(((await asking.sell()).stopped as { message: string }).message, /last sale of KITE went through\. Nothing was sent/);
  assert.equal(asking.world.sent.length, 0);

  landed = false;
  const later = seller("0xe8");
  open(later.address);
  Object.assign(later.world, { outcome, answer: (build: TradeBatchBuild) => later.world.requests.length === 1 ? without(build, { later: [KITE] }) : build, sign: async () => { landed = true; } });
  const end = await later.sell();
  assert.deepEqual([end.sold, end.kept, later.world.requests.length], [[MOON, NOVA], new Map([[KITE, "insufficient_balance"]]), 1]);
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
  assert.deepEqual(steps.map(({ walletPays }) => walletPays), [false, true, true, true, true, true, true, true]);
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

// Astra, 2026-12-31: with room for one of its two records, a sale whose answer was lost was sold again after a reload.
test("a sale the browser had room for once still stays out after a reload, whichever record it kept", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const { address, world, sell } = seller("0xe9");
  const kept = browserStorage(t);
  const lost = "8".repeat(44);
  const coins = [MOON, NOVA].map((coin) => ({ side: "sell", coin, symbol: "MOON", amount: "100%" } as const));
  saveSentTrade(address, { digest: lost, sentAt: Date.now(), sponsored: true, coins, objects: [{ id: BATCH_COIN.objectId, version: BATCH_COIN.version }] });
  const both = { ...kept };
  const forms = Object.keys(both).filter((key) => key.startsWith("blast:open-trade"));
  assert.deepEqual([forms.length, Object.keys(both).length], [2, 3]);
  for (const only of [forms, Object.keys(both).filter((key) => !forms.includes(key))]) {
    for (const key of Object.keys(kept)) delete kept[key];
    for (const key of only) kept[key] = both[key]!;
    world.outcome = (digest) => digest === lost ? null : RAN_WELL;
    const end = await sell();
    assert.deepEqual([end.kept, end.sold], [new Map([[MOON, "open_sale"], [NOVA, "open_sale"]]), [KITE]], only.join());
    assert.deepEqual(only.map((key) => kept[key]), only.map((key) => both[key]), "it is minded until Sui says how it ended");
    world.outcome = () => RAN_WELL;
    assert.deepEqual((await sell()).sold, [MOON, NOVA, KITE], "Sui says it went through, so what came in since sells");
  }
});

// Astra, 2026-12-31: with 1,350 characters left, three coins on their curves were sold, and a reload knew two of them.
test("a browser without room for every coin's record sells no several at once, says what to do, and still sells one", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const { address, world, input } = seller("0xea");
  const sizeOf = () => Object.entries(kept).reduce((sum, [key, value]) => sum + key.length + value.length, 0);
  let room = Infinity;
  const kept: Record<string, string> = browserStorage(t, {}, (key, value) => sizeOf() - (key in kept ? key.length + kept[key]!.length : 0) + key.length + value.length > room);
  const curves = input.coins.map((coin, index) => ({ ...coin, launchId: `0x${`${index + 1}a`.repeat(32)}` }));
  const press = async (coins: SellAllInput["coins"]) => {
    const selling = sellAllCoins({ batch: async () => world.deps }, { ...input, coins });
    await pass(t.mock.timers, 50_000);
    return selling;
  };
  world.outcome = () => null;
  room = 1_350;
  const full = await press(curves);
  assert.deepEqual(full.stopped, { kind: "failed", message: "Your browser’s storage is full, so a reload could forget part of this trade. Nothing was sent. Trade the coins one at a time. Code: storage_full." });
  assert.deepEqual([world.signed, world.sent, kept], [[], [], {}], "the wallet is not asked, and nothing stays behind");

  // The room can go while the wallet asks.
  room = Infinity;
  world.sign = async () => { room = 1_350; };
  assert.deepEqual((await press(curves)).stopped, full.stopped);
  assert.deepEqual([world.signed.length, world.sent, kept], [1, [], {}]);

  world.sign = async () => undefined;
  assert.equal((await press(curves.slice(2))).stopped?.kind, "unsettled", "one coin goes");
  assert.ok(sizeOf() <= room);
  assert.deepEqual((await press(curves.slice(2))).kept, new Map([[KITE, "open_sale"]]), "and is known afterwards");

  // With room for exactly this sale's records they all fit.
  const all = async (space: number) => {
    for (const key of Object.keys(kept)) delete kept[key];
    room = space;
    return (await press(curves)).stopped?.kind;
  };
  assert.equal(await all(Infinity), "unsettled");
  assert.equal(Object.keys(kept).length, 7);
  assert.deepEqual([await all(sizeOf()), await all(sizeOf() - 1)], ["unsettled", "failed"]);
  assert.deepEqual([sentTrades(address), kept], [[], {}]);
});

test("a browser that blocks its storage still sells several coins at once", async (t) => {
  const refuses = browserStorage(t, {}, () => true);
  const blocked = { get localStorage(): Storage { throw new Error("SecurityError"); } };
  for (const [from, page] of [["0xeb", { localStorage: refuses }], ["0xec", blocked]] as const) {
    globalThis.window = page as never;
    const { sell } = seller(from);
    assert.deepEqual((await sell()).sold, [MOON, NOVA, KITE]);
  }
});

test("a buy of the same coin that Sui does not show yet holds up no sale", async () => {
  const { address, world, sell } = seller("0xd8");
  world.outcome = (digest) => digest === world.signed[0] ? RAN_WELL : null;
  saveSentTrade(address, { digest: "9".repeat(44), sentAt: Date.now(), sponsored: true, coins: [{ side: "buy", coin: MOON, symbol: "MOON", amount: "2 SUI" }], objects: [] });
  assert.deepEqual((await sell()).sold, [MOON, NOVA, KITE]);
});

test("a sale of a coin on its curve is kept with its curve, so the coin's own page hears of it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const { address, world, input } = seller("0xd9");
  world.outcome = () => null;
  const selling = sellAllCoins({ batch: async () => world.deps }, { ...input, coins: input.coins.map((coin) => coin.symbol === "MOON" ? { ...coin, launchId: "0x1a" } : coin) });
  await pass(t.mock.timers, 50_000);
  await selling;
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
