import assert from "node:assert/strict";
import test from "node:test";

import { bcs } from "@mysten/sui/bcs";
import { normalizeSuiAddress, toBase64 } from "@mysten/sui/utils";

import type { TradeBatchBuild } from "@blast/core/modules/social/contracts/trade-batch.ts";

import { BATCH_COIN, batchAsk, batchBytes, batchWorld, onOwnGas, pass, RAN_WELL, stoppedAt } from "../../../../test/fixtures/social/trade/batch-fixtures.ts";
import { fixtureCoinType, FIXTURE_SUI, FIXTURE_USDC } from "../../../../test/fixtures/social/trade/trade-fixtures.ts";
import { askForBatch, batchSigner, BatchStopped, sendBatch, signBatch, type BatchAsk } from "./batch-send.ts";
import { sentTradeCheck } from "./sent-trade-check.ts";
import { adoptSentTrades, sentTrades } from "./sent-trades.ts";

const WALLET = normalizeSuiAddress("0xe1");
const OTHER = normalizeSuiAddress("0xe2");
const [MOON, NOVA] = [batchAsk("MOON"), batchAsk("NOVA")];
const COINS = ["MOON", "NOVA"].map((symbol) => ({ side: "buy" as const, coin: fixtureCoinType(symbol), symbol, amount: "1 SUI" }));

type World = ReturnType<typeof batchWorld>;
const worldOf = (signer: "privy" | "wallet" = "privy", wallet = WALLET) => batchWorld(wallet, { signer, asks: [MOON, NOVA] });

async function signed(world: World, asks: readonly BatchAsk[] = [MOON, NOVA], wallet = WALLET) {
  const { signer } = await batchSigner(world.deps, wallet);
  const build = await askForBatch(world.deps, asks, wallet);
  return signBatch(world.deps, signer, { ...build, transaction: build.transaction! }, () => undefined);
}

/** How it stopped; fails when it went on. */
async function stop(going: Promise<unknown>): Promise<BatchStopped> {
  const error = await going.then(() => assert.fail("it went on"), (reason: unknown) => reason);
  assert.ok(error instanceof BatchStopped, String(error));
  return error;
}
const why = async (going: Promise<unknown>) => (await stop(going)).why;
const never = () => new Promise<never>(() => undefined);

test("nothing is signed unless the transaction holds exactly the trades that were pressed", async () => {
  const first = (build: TradeBatchBuild, change: Partial<TradeBatchBuild["trades"][number]>) => ({ ...build, trades: build.trades.map((trade, index) => index === 0 ? { ...trade, ...change } : trade) });
  const wrong: Record<string, (build: TradeBatchBuild) => unknown> = {
    "it brings less": (build) => first(build, { min_out: "94" }),
    "it costs more": (build) => first(build, { amount_in: "1000000001" }),
    "it pays with another coin": (build) => first(build, { in_coin: FIXTURE_USDC }),
    "it brings another coin": (build) => first(build, { out_coin: FIXTURE_USDC }),
    "it is a coin nobody pressed": (build) => first(build, { coin_type: fixtureCoinType("KITE") }),
    "a coin is missing": (build) => ({ ...build, trades: build.trades.slice(1) }),
    "a coin is there twice": (build) => ({ ...build, later: [NOVA.trade.coin_type] }),
    "another wallet sends it": (build) => ({ ...build, sender: OTHER }),
    "it holds trades and no transaction": (build) => ({ ...build, transaction: null }),
    "it holds a transaction and no trades": (build) => ({ ...build, trades: [], left_out: build.trades.map(({ coin_type }) => ({ coin_type, reason: "no_market" })) }),
    "its bytes are another wallet's": (build) => ({ ...build, transaction: { ...build.transaction, transaction_bytes: toBase64(batchBytes(OTHER, 2)) } }),
    "its bytes are no transaction": (build) => ({ ...build, transaction: { ...build.transaction, transaction_bytes: "AAAA" } }),
  };
  for (const [name, answer] of Object.entries(wrong)) {
    const world = worldOf();
    world.answer = (build) => answer(build);
    assert.equal(await why(signed(world)), "failed", name);
    assert.deepEqual(world.signed, [], name);
  }
  const world = worldOf();
  world.answer = (build) => first(build, { min_out: "96" });
  await signed(world);
  assert.equal(world.signed.length, 1, "a better minimum is welcome");
});

test("a curve buy paid with another coin is held to what the wallet gives, not to what reaches the curve", async () => {
  const coin = fixtureCoinType("CURVE");
  const ask: BatchAsk = { trade: { kind: "curve_buy", coin_type: coin, launch_id: normalizeSuiAddress("0x1a"), quote_id: "sealed", min_out: "77" }, inCoin: FIXTURE_USDC, amountIn: 1_000_000_000n, outCoin: coin, minOut: 77n };
  const world = batchWorld(WALLET, { asks: [ask] });
  // Letter for letter what `trade-batch.test.ts` in packages/server expects of the server for this buy.
  const answered = { coin_type: coin, in_coin: FIXTURE_USDC, amount_in: "1000000000", out_coin: coin, expected_out: "78", min_out: "77", commands_after: 0 };
  world.answer = (build) => ({ ...build, trades: [answered] });
  await signed(world, [ask]);
  assert.equal(world.signed.length, 1);
  world.answer = (build) => ({ ...build, trades: [{ ...answered, in_coin: FIXTURE_SUI, amount_in: "250000000" }] });
  assert.equal(await why(askForBatch(world.deps, [ask], WALLET)), "failed");
});

test("a fee the wallet pays is signed only by a wallet that shows it to its trader", async () => {
  const slush = worldOf("wallet");
  slush.answer = onOwnGas;
  await sendBatch(slush.deps, await signed(slush), WALLET, COINS);
  assert.deepEqual([slush.signed.length, slush.sent], [1, slush.signed]);

  const blast = worldOf("privy");
  blast.answer = onOwnGas;
  assert.match((await stop(signed(blast))).message, /Nothing was sent/);
  assert.deepEqual([blast.signed, blast.sent], [[], []]);
});

test("a wallet is called short of SUI only when it is, not when Sui does not answer", async () => {
  const world = worldOf("wallet");
  world.answer = onOwnGas;
  world.gas = async () => { throw new Error("No valid gas coins found for the transaction."); };
  assert.match((await stop(signed(world))).message, /^Your wallet needs more SUI for the network fee\. Nothing was sent\./);
  world.gas = async () => { throw new Error("14 UNAVAILABLE"); };
  assert.match((await stop(signed(world))).message, /^Nothing was sent\. Try again\./);
  assert.deepEqual(world.signed, []);
});

test("a step nobody answers ends after 30 seconds with nothing sent, and a wallet window stays open for its trader", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const hangs: Record<string, (world: World) => void> = {
    "the wallet's account": (world) => { Object.assign(world.deps, { wallet: never }); },
    "the server's transaction": (world) => { world.answer = never; },
    "the wallet's own gas": (world) => { world.answer = onOwnGas; world.gas = never; },
    "a signature that asks nobody": (world) => { world.sign = never; },
  };
  for (const [name, hang] of Object.entries(hangs)) {
    const world = worldOf(name === "the wallet's own gas" ? "wallet" : "privy");
    hang(world);
    let message = "";
    void stop(signed(world)).then((error) => { message = error.message; });
    await pass(t.mock.timers, 29_900);
    assert.equal(message, "", name);
    await pass(t.mock.timers, 200);
    assert.match(message, /^That took too long\. Nothing was sent\. Try again\./, name);
  }

  const world = worldOf("wallet");
  const answered = Promise.withResolvers<void>();
  world.sign = () => answered.promise;
  const signing = signed(world);
  await pass(t.mock.timers, 40_000);
  answered.resolve();
  assert.equal((await signing).digest, world.signed[0]);
});

test("only the wallet that pressed signs, and nothing goes out once its account changed", async () => {
  const world = worldOf();
  assert.equal(await why(batchSigner(world.deps, OTHER)), "failed");
  world.here = false;
  assert.equal(await why(askForBatch(world.deps, [MOON], WALLET)), "failed");
  assert.deepEqual(world.requests, []);
  world.here = true;
  world.sign = async () => { world.here = false; };
  assert.equal(await why(signed(world)), "failed", "changed while the wallet was open");
  world.here = true;
  world.signed.length = 0;
  world.answer = (build) => { world.here = false; return build; };
  assert.equal(await why(signed(world)), "failed");
  assert.deepEqual(world.signed, [], "changed while the server built: no wallet opens");
});

test("another wallet of the account ends a round only before it is sent, and one that drops out for a moment ends nothing", async () => {
  const sending = async (world: World) => sendBatch(world.deps, await signed(world), WALLET, COINS);
  const swapped = worldOf();
  swapped.sign = async () => { swapped.active = OTHER; };
  assert.equal(await why(sending(swapped)), "failed");
  assert.deepEqual(swapped.sent, []);
  const away = worldOf();
  away.sign = async () => { away.active = null; };
  assert.equal((await sending(away)).status, "landed");
  const late = worldOf();
  const { execute } = late;
  late.execute = (digest) => { late.active = OTHER; return execute(digest); };
  assert.equal((await sending(late)).status, "landed", "it says how it ended");
});

test("a signature that came after the prices ran out is never sent", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const world = worldOf("wallet");
  world.sign = async () => { t.mock.timers.tick(60_000); };
  await assert.rejects(signed(world), /prices are old\. Nothing was sent/);
});

test("a wallet is not opened on prices that ran out before it could be", async () => {
  const world = worldOf("wallet");
  world.answer = (build) => ({ ...build, transaction: { ...build.transaction, expires_at_ms: Date.now() - 1 } });
  await assert.rejects(signed(world), /prices are old\. Nothing was sent/);
  assert.deepEqual(world.signed, []);
});

test("a round that landed comes back as Sui ran it, once, and is forgotten", async () => {
  const wallet = normalizeSuiAddress("0xe3");
  const world = worldOf("privy", wallet);
  const batch = await signed(world, [MOON, NOVA], wallet);
  const end = await sendBatch(world.deps, batch, wallet, COINS);
  assert.ok(end.status === "landed" && end.transaction.digest === batch.digest);
  assert.deepEqual([world.sent, world.moved], [[batch.digest], 1]);
  assert.deepEqual(adoptSentTrades(wallet), []);
});

test("a round Sui refused names the trade it stopped in", async () => {
  for (const [ran, coin, busy] of [
    [stoppedAt(0), MOON.trade.coin_type, false],
    [stoppedAt(1), NOVA.trade.coin_type, false],
    [{ success: false, error: { $kind: "CongestedObjects", message: "", CongestedObjects: { name: "", objects: [] } } }, null, true],
  ] as const) {
    const world = worldOf();
    world.outcome = () => ran as ReturnType<World["outcome"]>;
    const batch = await signed(world);
    const end = await sendBatch(world.deps, batch, WALLET, COINS);
    assert.ok(end.status === "failed");
    assert.deepEqual([end.digest, end.coin, end.busy, end.transaction?.digest], [batch.digest, coin, busy, batch.digest]);
  }
});

test("a trade that paid less than its minimum is named, and money the wallet did not have is no trade's", async () => {
  const money = { Result: 0 };
  const check = (at: number) => [{ SplitCoins: { coin: money, amounts: [] } }, { MergeCoins: { destination: money, sources: [{ NestedResult: [at, 0] as [number, number] }] } }];
  const data = bcs.TransactionData.parse(batchBytes(WALLET, 0)).V1!;
  data.kind.ProgrammableTransaction!.commands.push(...bcs.vector(bcs.Command).parse(bcs.vector(bcs.Command).serialize([...check(1), ...check(3)]).toBytes()));
  const bytes = bcs.TransactionData.serialize({ V1: data }).toBytes();
  for (const [command, coin] of [[0, null], [1, MOON.trade.coin_type], [2, null], [3, NOVA.trade.coin_type]] as const) {
    const world = worldOf();
    world.outcome = () => ({ success: false, error: { $kind: "Unknown", Unknown: null, message: "InsufficientCoinBalance", command } }) as ReturnType<World["outcome"]>;
    const batch = await signed(world);
    const end = await sendBatch(world.deps, { ...batch, bytes, trades: batch.trades.map((trade, index) => ({ ...trade, commands_after: 2 - 2 * index })) }, WALLET, COINS);
    assert.equal(end.status === "failed" ? end.coin : end.status, coin, `command ${command}`);
  }
});

test("a round the sponsor turned away was never sent, so it may be tried again", async () => {
  const world = worldOf();
  world.execute = () => Response.json({ error: { code: "reservation_expired", message: "no" } }, { status: 409 });
  assert.equal(await why(sendBatch(world.deps, await signed(world), WALLET, COINS)), "unused");
});

test("a lost answer is no proof: the round stays open until Sui shows it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const world = worldOf();
  world.execute = () => Response.json({ error: { code: "execution_unconfirmed", message: "?" } }, { status: 502 });
  world.outcome = () => null;
  // Its coin was only touched by an older transaction.
  world.coin = { version: "7", usedBy: "11111111111111111111111111111111" };
  const sending = sendBatch(world.deps, await signed(world), WALLET, COINS);
  await pass(t.mock.timers, 50_000);
  const end = await sending;
  assert.ok(end.status === "sent");
  assert.equal(sentTrades(WALLET).some(({ sellAll }) => sellAll), false, "one-tap trades are no Sell all");
  assert.equal(await end.check(), "pending");
  world.outcome = () => RAN_WELL;
  assert.deepEqual([await end.check(), await end.check()], ["confirmed", "confirmed"]);
  assert.equal(world.moved, 2, "once when the wait ended, once when it settled");
});

test("a lost round is let go only when its time is over and Sui says it does not know it", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const world = worldOf();
  world.outcome = () => null;
  // Paid from the wallet's address balance: it holds no coin object that could prove anything.
  const sent = { digest: "C".repeat(43), sentAt: Date.now(), sponsored: true, coins: COINS, objects: [] };
  const checkOf = (trade: Parameters<typeof sentTradeCheck>[2]) => sentTradeCheck(world.deps.client(), WALLET, trade, world.deps.moved);
  const check = checkOf(sent);
  t.mock.timers.tick(15 * 60_000);
  assert.equal(await check(), "pending", "it may still land");
  t.mock.timers.tick(1);
  world.look = async () => { throw new Error("offline"); };
  assert.equal(await check(), "pending", "a look without an answer proves nothing");
  world.look = async () => undefined;
  assert.deepEqual([await check(), await check(), world.moved], ["gone", "gone", 1]);
  assert.equal(await checkOf({ ...sent, sponsored: false })(), "pending", "one on its own gas may land for longer");
  world.coin = { version: "8", usedBy: "7Q8jV9wYb3kUuKZ1gkqV7mB5dXo2f4tT6hRrE9sPpNcA" };
  assert.equal(await checkOf({ ...sent, objects: [{ id: BATCH_COIN.objectId, version: BATCH_COIN.version }] })(), "failed", "its coin went elsewhere, which is proof");
});

test("a sending nobody answers may have reached Sui, so Sui is asked after 30 seconds", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const world = worldOf();
  world.execute = never;
  const batch = await signed(world);
  const ends: Awaited<ReturnType<typeof sendBatch>>[] = [];
  void sendBatch(world.deps, batch, WALLET, COINS).then((how) => ends.push(how));
  await pass(t.mock.timers, 29_900);
  assert.equal(ends.length, 0);
  await pass(t.mock.timers, 200);
  const end = ends[0];
  assert.ok(end?.status === "landed" && end.transaction.digest === batch.digest);
});

test("a look at a coin that nobody answers is given up, and the wallet's next trades go on", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  t.mock.method(AbortSignal, "timeout", (ms: number) => {
    const limit = new AbortController();
    setTimeout(() => limit.abort(new DOMException("Too long", "TimeoutError")), ms);
    return limit.signal;
  });
  for (const hangs of ["object", "transaction"] as const) {
    const world = worldOf();
    world.outcome = () => null;
    world.coin = { version: "8", usedBy: "7Q8jV9wYb3kUuKZ1gkqV7mB5dXo2f4tT6hRrE9sPpNcA" };
    world.look = (what, signal) => what === hangs ? new Promise((_, refuse) => signal?.addEventListener("abort", () => refuse(signal.reason))) : Promise.resolve();
    let end = "";
    void sendBatch(world.deps, await signed(world), WALLET, COINS).then(({ status }) => { end = status; });
    await pass(t.mock.timers, 55_000);
    assert.equal(end, "sent", hangs);
  }
});

test("a round whose coin another transaction used up can never run, and says so at once", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const world = worldOf();
  world.outcome = () => null;
  world.coin = { version: "8", usedBy: "7Q8jV9wYb3kUuKZ1gkqV7mB5dXo2f4tT6hRrE9sPpNcA" };
  const batch = await signed(world);
  const sending = sendBatch(world.deps, batch, WALLET, COINS);
  await pass(t.mock.timers, 8_000);
  assert.deepEqual(await sending, { status: "failed", digest: batch.digest, coin: null, busy: false, transaction: null });
});
