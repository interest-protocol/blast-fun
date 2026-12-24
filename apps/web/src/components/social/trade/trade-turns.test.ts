import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as tick } from "node:timers/promises";

import { inTurn, NotSent } from "./trade-turns.ts";

const SUI = "0x2::sui::SUI";
const USDC = "0xdba::usdc::USDC";

/** Trades that say when they begin and end only when told to. */
function trades() {
  const begun: string[] = [];
  return {
    begun,
    trade(name: string) {
      const over = Promise.withResolvers<string>();
      return { over, run: () => { begun.push(name); return over.promise; } };
    },
  };
}

async function settle() {
  for (let turn = 0; turn < 20; turn += 1) await tick();
}

test("two buys paid with the same coin go one after the other, in the order they were pressed", async () => {
  const { begun, trade } = trades();
  const [a, b, c] = [trade("a"), trade("b"), trade("c")];
  const results = [inTurn("0xa1", [SUI], a.run), inTurn("0xa1", [`0x${"2".padStart(64, "0")}::sui::SUI`], b.run), inTurn(`0x${"a1".padStart(64, "0")}`, [SUI], c.run)];
  await settle();
  assert.deepEqual(begun, ["a"]);
  a.over.resolve("a landed");
  await settle();
  assert.deepEqual(begun, ["a", "b"]);
  b.over.reject(new Error("b failed"));
  await assert.rejects(results[1]!, /b failed/);
  await settle();
  assert.deepEqual(begun, ["a", "b", "c"], "a trade that failed lets the next one go");
  c.over.resolve("c landed");
  assert.deepEqual([await results[0], await results[2]], ["a landed", "c landed"]);
});

test("trades that spend different coins, or another wallet's, never wait for each other", async () => {
  const { begun, trade } = trades();
  const all = [trade("sui"), trade("usdc"), trade("other wallet")];
  const results = [inTurn("0xb1", [SUI], all[0]!.run), inTurn("0xb1", [USDC], all[1]!.run), inTurn("0xb2", [SUI], all[2]!.run)];
  await settle();
  assert.deepEqual(begun.toSorted(), ["other wallet", "sui", "usdc"]);
  for (const each of all) each.over.resolve("");
  await Promise.all(results);
});

test("a wallet that pays its own fee waits for its SUI too, and two such trades never block each other for good", async () => {
  const { begun, trade } = trades();
  const [buy, sale, swap] = [trade("buy"), trade("sale"), trade("swap")];
  const results = [inTurn("0xc1", [SUI], buy.run), inTurn("0xc1", [USDC, SUI], sale.run), inTurn("0xc1", [SUI, USDC], swap.run)];
  await settle();
  assert.deepEqual(begun, ["buy"]);
  for (const each of [buy, sale, swap]) each.over.resolve("");
  await Promise.all(results);
  assert.deepEqual(begun, ["buy", "sale", "swap"]);
});

test("a trade that cannot say what it spends goes alone", async () => {
  const { begun, trade } = trades();
  const [first, unsaid, last] = [trade("first"), trade("unsaid"), trade("last")];
  const results = [inTurn("0xd1", [SUI], first.run), inTurn("0xd1", null, unsaid.run), inTurn("0xd1", [USDC], last.run)];
  await settle();
  assert.deepEqual(begun, ["first"]);
  first.over.resolve("");
  await settle();
  assert.deepEqual(begun, ["first", "unsaid"]);
  unsaid.over.resolve("");
  last.over.resolve("");
  await Promise.all(results);
  assert.deepEqual(begun, ["first", "unsaid", "last"]);
});

test("two trades behind a wallet window left open end together after 45 seconds, never begun", async (t) => {
  const waits: Readonly<{ ms: number; limit: AbortController }>[] = [];
  t.mock.method(AbortSignal, "timeout", (ms: number) => {
    const limit = new AbortController();
    waits.push({ ms, limit });
    return limit.signal;
  });
  const { begun, trade } = trades();
  const open = trade("left open");
  const left = inTurn("0xe1", [SUI, USDC], open.run);
  const waiting = [inTurn("0xe1", [SUI], trade("second").run), inTurn("0xe1", [USDC, SUI], trade("third").run)];
  const ends = Promise.allSettled(waiting);
  await settle();
  assert.deepEqual(waits.map(({ ms }) => ms), [45_000, 45_000, 45_000], "one limit for the whole wait of a trade, however many coins it spends");
  for (const { limit } of waits) limit.abort(new DOMException("Too long", "TimeoutError"));
  for (const end of await ends) {
    assert.ok(end.status === "rejected" && end.reason instanceof NotSent);
    assert.equal(end.reason.message, "Another trade is still open in your wallet. Nothing was sent.");
  }
  assert.deepEqual(begun, ["left open"]);
  open.over.resolve("signed late");
  assert.equal(await left, "signed late", "the end of the wait does not touch the one that is running");
  assert.equal(await inTurn("0xe1", [SUI], async () => "next press"), "next press", "and those that gave up hold no place");
});

test("a trade says that it waits, and that its turn has come; one that is alone says nothing", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { trade } = trades();
  const [first, second] = [trade("first"), trade("second")];
  const said: string[] = [];
  const results = [inTurn("0xf2", [SUI], first.run, (now) => said.push(`first ${now}`)), inTurn("0xf2", [SUI], second.run, (now) => said.push(`second ${now}`))];
  await settle();
  assert.deepEqual(said, [], "a moment's wait is not worth a word");
  t.mock.timers.tick(100);
  assert.deepEqual(said, ["second waiting"]);
  first.over.resolve("");
  await settle();
  assert.deepEqual(said, ["second waiting", "second going"]);
  second.over.resolve("");
  await Promise.all(results);
});

test("a browser without locks trades as before", async (t) => {
  t.mock.getter(globalThis.navigator, "locks", () => undefined);
  assert.equal(await inTurn("0xf1", [SUI], async () => "landed"), "landed");
});
