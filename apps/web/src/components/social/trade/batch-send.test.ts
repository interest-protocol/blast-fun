import assert from "node:assert/strict";
import test from "node:test";

import { normalizeSuiAddress, toBase64 } from "@mysten/sui/utils";

import type { TradeBatchBuild } from "@blast/core/modules/social/contracts/trade-batch.ts";

import { batchAsk, batchBytes, batchWorld, pass, RAN_WELL, stoppedAt } from "../../../../test/fixtures/social/trade/batch-fixtures.ts";
import { fixtureCoinType, FIXTURE_USDC } from "../../../../test/fixtures/social/trade/trade-fixtures.ts";
import { askForBatch, batchSigner, BatchStopped, sendBatch, signBatch, type BatchAsk } from "./batch-send.ts";
import { adoptSentTrades } from "./sent-trades.ts";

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

/** Why it stopped; fails when it went on. */
async function why(going: Promise<unknown>): Promise<string> {
  const error = await going.then(() => assert.fail("it went on"), (reason: unknown) => reason);
  assert.ok(error instanceof BatchStopped, String(error));
  return error.why;
}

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

test("only the wallet that pressed signs, and nothing goes out once its account changed", async () => {
  const world = worldOf();
  assert.equal(await why(batchSigner(world.deps, OTHER)), "failed");
  world.here = false;
  assert.equal(await why(askForBatch(world.deps, [MOON], WALLET)), "failed");
  assert.deepEqual(world.requests, []);
  world.here = true;
  world.sign = async () => { world.here = false; };
  assert.equal(await why(signed(world)), "failed", "changed while the wallet was open");
});

test("a signature that came after the prices ran out is never sent", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const world = worldOf("wallet");
  world.sign = async () => { t.mock.timers.tick(60_000); };
  await assert.rejects(signed(world), /too long.*Nothing was sent/);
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
    assert.deepEqual(await sendBatch(world.deps, batch, WALLET, COINS), { status: "failed", digest: batch.digest, coin, busy });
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
  assert.equal(await end.check(), "pending");
  world.outcome = () => RAN_WELL;
  assert.deepEqual([await end.check(), await end.check()], ["confirmed", "confirmed"]);
  assert.equal(world.moved, 2, "once when the wait ended, once when it settled");
});

test("a round whose coin another transaction used up can never run, and says so at once", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const world = worldOf();
  world.outcome = () => null;
  world.coin = { version: "8", usedBy: "7Q8jV9wYb3kUuKZ1gkqV7mB5dXo2f4tT6hRrE9sPpNcA" };
  const batch = await signed(world);
  const sending = sendBatch(world.deps, batch, WALLET, COINS);
  await pass(t.mock.timers, 8_000);
  assert.deepEqual(await sending, { status: "failed", digest: batch.digest, coin: null, busy: false });
});
