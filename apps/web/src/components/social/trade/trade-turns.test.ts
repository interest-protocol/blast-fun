import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as tick } from "node:timers/promises";

import { inTurn, NotSent, pressPrice } from "./trade-turns.ts";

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

test("a trade whose page froze before its price was held is not sent, whichever comes first: the late timer or its turn", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const clock = t.mock.method(Date, "now", () => 10_000);
  const at = (ms: number) => clock.mock.mockImplementation(() => ms);
  const tooLate = (error: unknown) => error instanceof NotSent && error.message === "It waited too long. Nothing was sent. Try again.";
  const { begun, trade } = trades();
  const [first, soon] = [trade("first"), trade("two seconds")];
  const open = inTurn("0xf3", [SUI], first.run);
  const said: string[] = [];
  const press = (name: string) => inTurn("0xf3", [SUI], trade(name).run, (now) => said.push(`${name} ${now}`));

  const timer = assert.rejects(press("late timer"), tooLate);
  await settle();
  at(12_001);
  t.mock.timers.tick(100);
  await timer;

  at(10_000);
  const inTime = inTurn("0xf3", [SUI], soon.run);
  const turn = assert.rejects(press("late turn"), tooLate);
  await settle();
  at(12_000);
  first.over.resolve("");
  await settle();
  at(12_001);
  soon.over.resolve("");
  await turn;
  await Promise.all([open, inTime]);
  assert.deepEqual([begun, said], [["first", "two seconds"], []], "it neither begins nor is held to a later price");
});

test("a trade held in time still ends when its page slept past the 45 seconds", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const clock = t.mock.method(Date, "now", () => 10_000);
  for (const [name, now, runs] of [["in time", 55_000, true], ["too late", 55_001, false]] as const) {
    clock.mock.mockImplementation(() => 10_000);
    const { begun, trade } = trades();
    const [open, held] = [trade("before"), trade(name)];
    const results = [inTurn("0xf4", [SUI], open.run), inTurn("0xf4", [SUI], held.run)];
    const ends = Promise.allSettled(results);
    await settle();
    t.mock.timers.tick(100);
    clock.mock.mockImplementation(() => now);
    held.over.resolve("");
    open.over.resolve("");
    assert.deepEqual([(await ends)[1]!.status, begun], [runs ? "fulfilled" : "rejected", runs ? ["before", name] : ["before"]]);
  }
});

test("a browser without locks trades as before", async (t) => {
  t.mock.getter(globalThis.navigator, "locks", () => undefined);
  assert.equal(await inTurn("0xf1", [SUI], async () => "landed"), "landed");
});

test("a trade that still waits when its page is left ends with the words of the page; one whose turn has come goes on, and so does one that never waits", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { begun, trade } = trades();
  const [first, second, alone] = [trade("first"), trade("second"), trade("alone")];
  const page = new AbortController();
  const why = new NotSent("You left.");
  const said: string[] = [];
  const going = inTurn("0xf5", [SUI], first.run, undefined, page.signal);
  const waiting = assert.rejects(inTurn("0xf5", [SUI], second.run, (now) => said.push(now), page.signal), why);
  await settle();
  t.mock.timers.tick(100);
  page.abort(why);
  await waiting;
  assert.deepEqual([begun, said], [["first"], ["waiting"]]);

  // Its price was still being read when the page was left: it may go, but not wait.
  const late = assert.rejects(inTurn("0xf5", [SUI], trade("late").run, (now) => said.push(`late ${now}`), page.signal), why);
  const other = inTurn("0xf5", [USDC], alone.run, undefined, page.signal);
  await settle();
  t.mock.timers.tick(100);
  await late;
  first.over.resolve("landed");
  alone.over.resolve("landed too");
  assert.deepEqual([await going, await other, begun, said], ["landed", "landed too", ["first", "alone"], ["waiting"]]);
});

const tooSlow = (error: unknown) => error instanceof NotSent && error.message === "The price took too long. Nothing was sent. Try again.";

test("a price answered more than two seconds after it was asked is not the price of the press", async (t) => {
  const clock = t.mock.method(Date, "now", () => 10_000);
  const answeredAt = (ms: number) => pressPrice(async () => { clock.mock.mockImplementation(() => ms); return "price"; });
  assert.equal(await answeredAt(12_000), "price");
  clock.mock.mockImplementation(() => 10_000);
  await assert.rejects(answeredAt(12_001), tooSlow);
});

test("a price that does not come ends after two seconds", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let ended = false;
  const never = assert.rejects(pressPrice(() => new Promise(() => {})), tooSlow).then(() => { ended = true; });
  t.mock.timers.tick(1_999);
  await settle();
  assert.equal(ended, false);
  t.mock.timers.tick(1);
  await never;
});
