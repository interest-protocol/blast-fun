import assert from "node:assert/strict";
import { test } from "node:test";

import { WAD, type MarketOnChain } from "@blast/core/modules/perps/aftermath/chain.ts";
import type { StopTicket } from "@blast/core/modules/perps/aftermath/stops.ts";

import { createStopRunner, type StopRunnerDependencies } from "./runner.ts";
import type { StopStore, WrittenStop } from "./store.ts";

const START = 1_798_420_000_000;
const id = (byte: string) => `0x${byte.repeat(32)}`;
const [EXECUTOR, MARKET, ACCOUNT] = [id("e7"), id("a9"), id("ac")];
const ref = (objectId: string) => ({ objectId, initialSharedVersion: "7" });

type Sent = Awaited<ReturnType<StopRunnerDependencies["send"]>>;
const aborted = (abortCode: string): Sent => ({ outcome: "simulation-failed", digest: null, simulationError: { $kind: "MoveAbort", MoveAbort: { abortCode }, message: "" } });

/** One market at `price` dollars whose mark is exactly that, and a stand-in for Sui, the database and the key. */
function world(stops: readonly Partial<WrittenStop & { ticket: Partial<StopTicket> }>[] = [{}]) {
  const state = {
    nowMs: START, price: 100n, paused: 0, priceAtMs: null as number | null, database: true, pays: true,
    /** What Sui holds: the hash of each ticket. */
    tickets: new Map<string, string>(), left: 0n, answers: [] as (Sent | Error)[], outcomes: new Map<string, "executed" | "failed">(),
    sent: [] as string[], ended: new Map<string, string>(), shown: [] as string[], alerts: new Set<string>(), watched: 0, lookups: 0,
  };
  const written = stops.map(({ ticket, ...stop }, index): WrittenStop => ({
    hash: `h${index}`, accountId: ACCOUNT, ticketId: null, createdAtMs: START, reached: null, reachedAtMs: null, problem: null, transactionIds: [],
    stop: { executor: EXECUTOR, market: MARKET, direction: "long", stopLoss: 90n * WAD, takeProfit: 120n * WAD, expiresAtMs: BigInt(START + 86_400_000), salt: new Uint8Array(16), ...ticket }, ...stop,
  }));
  for (const { hash } of written) state.tickets.set(`t-${hash}`, hash);
  const market = (): MarketOnChain => {
    const feed = { price: state.price * WAD, average: state.price * WAD, atMs: state.priceAtMs ?? state.nowMs, goodForMs: 15_000 };
    return {
      marketId: MARKET, symbol: "SUI", name: "Sui", refs: { clearingHouse: ref(MARKET), price: ref(id("b1")) }, paused: state.paused, lot: 1n, tick: 1n, bestBid: null, bestAsk: null,
      initialRatio: WAD / 20n, maintenanceRatio: WAD / 40n, takerFee: 0n, makerFee: 0n, leastOrderUsd: WAD, openInterest: 0n, mostOpenInterest: WAD, openInterestThreshold: 0n, mostShareOfOpenInterest: WAD,
      funding: { long: 0n, short: 0n, updatedAtMs: state.nowMs, premium: 0n, everyMs: 3_600_000, periodMs: 86_400_000 }, spread: 0n, index: feed, money: { ...feed, price: WAD, average: WAD },
    };
  };
  const store: StopStore = {
    async open() {
      if (!state.database) throw new Error("no database");
      return written.filter(({ hash }) => !state.ended.has(hash));
    },
    async seen() {}, async signed() { if (!state.database) throw new Error("no database"); },
    async progress(hash, reached, atMs, problem) { state.shown.push([hash, reached, atMs === null ? null : atMs - START, problem].join(" ")); },
    async ended(hash, how, leftPart) { state.ended.set(hash, leftPart ? `${how}, a part left` : how); },
    async watched() { state.watched += 1; },
  };
  const runner = createStopRunner({
    executor: EXECUTOR, store, atOnce: 2, now: () => state.nowMs, sleep: async () => undefined, log: () => undefined, canPay: async () => state.pays,
    chain: {
      markets: async () => [market()],
      tickets: async () => { state.lookups += 1; return [...state.tickets].map(([ticket, hash]) => ({ id: ticket, hash, executors: [EXECUTOR] })); },
      standing: async (asked) => new Map(asked.flatMap(({ ticketId }) => (state.tickets.has(ticketId) ? [[ticketId, state.tickets.get(ticketId)!] as const] : []))),
      accountRefs: async (ids) => new Map(ids.map((each) => [each, { number: 5n, ref: ref(each) }])),
      positions: async () => new Map([[MARKET, { margin: 0n, base: state.left, quote: 0n, fundingLong: 0n, fundingShort: 0n, asks: 0n, bids: 0n, orders: 0, initialRatio: 0n }]]),
    },
    async send(run, signed) {
      state.sent.push(run.ticketId);
      const answer = state.answers.shift() ?? { outcome: "executed", digest: "done" };
      if (answer instanceof Error) throw answer;
      if (answer.digest) await signed(answer.digest);
      if (answer.outcome === "executed") state.tickets.delete(run.ticketId);
      return answer;
    },
    outcomeOf: async (digest) => state.outcomes.get(digest) ?? null,
    alerts: { async raise(key) { state.alerts.add(key); return "sent"; }, async clear(key) { state.alerts.delete(key); } },
  });
  /** `passes` seconds go by. */
  const pass = async (passes = 1) => {
    for (let index = 0; index < passes; index += 1) {
      await runner.pass();
      await runner.idle();
      state.nowMs += 1_000;
    }
  };
  return { state, pass, runner };
}

test("a stop runs once when its price is reached, and not before", async () => {
  const { state, pass } = world();
  await pass(3);
  assert.deepEqual([state.sent, state.watched, state.lookups], [[], 3, 1]);
  state.price = 90n;
  await pass(3);
  assert.deepEqual(state.sent, ["t-h0"]);
  assert.equal(state.ended.get("h0"), "ran");
  assert.deepEqual(state.shown, ["h0 stop_loss 3000 "]);
  assert.deepEqual([...state.alerts], []);
});

test("each side of a long and a short waits for its own price", async () => {
  const short = { ticket: { direction: "short" as const, stopLoss: 110n * WAD, takeProfit: 80n * WAD } };
  for (const [stop, price, side] of [[{}, 120n, "take_profit"], [short, 110n, "stop_loss"], [short, 80n, "take_profit"]] as const) {
    const { state, pass } = world([stop]);
    await pass();
    state.price = price;
    await pass();
    assert.match(state.shown[0]!, new RegExp(side));
  }
});

test("the contract's word on the price wins, and the app hears nothing of it", async () => {
  const { state, pass } = world();
  await pass();
  state.price = 90n;
  state.answers = [aborted("6201"), aborted("6201")];
  await pass(3);
  assert.equal(state.sent.length, 3);
  assert.deepEqual(state.shown, ["h0 stop_loss 3000 "]);
});

test("a stop that can't run is tried again, shown with its reason, and runs in the end", async () => {
  const { state, pass } = world();
  await pass();
  state.price = 90n;
  state.answers = Array.from({ length: 5 }, () => aborted("11"));
  await pass(5);
  assert.deepEqual(state.shown, ["h0 stop_loss 1000 ", "h0 stop_loss 1000 no_liquidity"]);
  await pass(10);
  assert.ok(state.alerts.has("stops_late"));
  await pass(16);
  assert.equal(state.ended.get("h0"), "ran");
  assert.ok(!state.alerts.has("stops_late"));
});

test("a price that turned before the stop could run takes the reason away", async () => {
  const { state, pass } = world();
  await pass();
  state.price = 90n;
  state.answers = [new Error("node"), new Error("node"), new Error("node")];
  await pass(4);
  assert.match(state.shown.at(-1)!, /unknown/);
  state.price = 100n;
  await pass();
  assert.equal(state.shown.at(-1), "h0   ");
});

test("without an answer the stop is tried again, and the transaction that landed counts", async () => {
  const { state, pass } = world();
  await pass();
  state.price = 90n;
  state.answers = [{ outcome: "unknown", digest: "first" }];
  await pass();
  state.tickets.clear();
  await pass(2);
  assert.deepEqual([state.sent.length, state.ended.size], [1, 0]);
  state.outcomes.set("first", "executed");
  await pass(31);
  assert.deepEqual([state.sent.length, state.ended.get("h0")], [1, "ran"]);
});

test("a stop that the person cancelled or changed is let go", async () => {
  for (const change of [(tickets: Map<string, string>) => tickets.clear(), (tickets: Map<string, string>) => tickets.set("t-h0", "other values")]) {
    const { state, pass } = world();
    await pass();
    change(state.tickets);
    await pass(31);
    assert.equal(state.ended.get("h0"), "gone");
  }
});

test("a stop runs while the database is down", async () => {
  const { state, pass } = world();
  await pass();
  state.database = false;
  state.price = 90n;
  await pass();
  assert.deepEqual(state.sent, ["t-h0"]);
});

test("nothing runs on an old price, in a paused market or after its time", async () => {
  const old = world();
  await old.pass();
  Object.assign(old.state, { price: 90n, priceAtMs: old.state.nowMs - 15_001 });
  await old.pass();
  assert.deepEqual([old.state.sent, old.state.watched], [[], 1]);
  assert.ok(old.state.alerts.has("stop_prices_stale"));

  const paused = world();
  await paused.pass();
  Object.assign(paused.state, { price: 90n, paused: 1 });
  await paused.pass();
  assert.deepEqual([paused.state.sent, paused.state.shown], [[], ["h0 stop_loss 1000 venue_paused"]]);

  const expired = world([{ ticket: { expiresAtMs: BigInt(START + 1_000) } }]);
  await expired.pass();
  expired.state.price = 90n;
  await expired.pass();
  assert.deepEqual(expired.state.sent, []);
});

test("a key that can't pay doesn't say that it watches", async () => {
  const { state, pass } = world();
  state.pays = false;
  await pass();
  assert.equal(state.watched, 0);
});

test("a position that is only partly closed raises an alert", async () => {
  const { state, pass } = world();
  await pass();
  Object.assign(state, { price: 90n, left: 5n });
  await pass();
  assert.equal(state.ended.get("h0"), "ran, a part left");
  assert.ok(state.alerts.has("stop_left_open:t-h0"));
});

test("in a crash the ones that wait longest go first, a few at a time", async () => {
  const { state, pass } = world([{}, {}, { ticket: { stopLoss: 95n * WAD } }]);
  await pass();
  state.price = 95n;
  state.answers = [aborted("11")];
  await pass();
  state.price = 90n;
  state.sent.length = 0;
  await pass();
  assert.deepEqual(state.sent, ["t-h2", "t-h0"]);
  await pass();
  assert.equal(state.ended.size, 3);
});
