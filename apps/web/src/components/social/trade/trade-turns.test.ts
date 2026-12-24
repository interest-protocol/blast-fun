import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as tick } from "node:timers/promises";

import { inTurn, LONGEST_WAIT_MS } from "./trade-turns.ts";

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

test("a wallet window left open holds the next trade for a while, not for good", async (t) => {
  const waits: Readonly<{ ms: number; limit: AbortController }>[] = [];
  t.mock.method(AbortSignal, "timeout", (ms: number) => {
    const limit = new AbortController();
    waits.push({ ms, limit });
    return limit.signal;
  });
  const { begun, trade } = trades();
  const [open, next] = [trade("left open"), trade("next")];
  const left = inTurn("0xe1", [SUI], open.run);
  const result = inTurn("0xe1", [SUI], next.run);
  await settle();
  assert.deepEqual(begun, ["left open"]);
  assert.ok(waits.every(({ ms }) => ms === LONGEST_WAIT_MS));
  for (const { limit } of waits) limit.abort(new DOMException("Too long", "TimeoutError"));
  await settle();
  assert.deepEqual(begun, ["left open", "next"], "each began once: the end of the wait does not touch the one that is running");
  next.over.resolve("next landed");
  assert.equal(await result, "next landed");
  open.over.resolve("signed late");
  assert.equal(await left, "signed late");
});

test("a browser without locks trades as before", async (t) => {
  t.mock.getter(globalThis.navigator, "locks", () => undefined);
  assert.equal(await inTurn("0xf1", [SUI], async () => "landed"), "landed");
});
