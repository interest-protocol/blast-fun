import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { setImmediate as breath } from "node:timers/promises";

import { installTestDom, recordAnimations, type TestAnimation } from "../../../test/fixtures/social/test-dom.ts";
import { setMotionMode } from "../ui-libraries/motion-mode.ts";
import { FeelScope, type FeelScopeHost } from "./feel-scope.ts";
import { flyMoney, type MoneyFlight, type Point } from "./money-flight.ts";
import type { TradeEnd } from "./trade-show.ts";

const dom = installTestDom();
const motion = recordAnimations();
const scope = new FeelScope(dom.window as unknown as FeelScopeHost);

const BALANCE: Point = { x: 500, y: 700 };
const COIN: Point = { x: 100, y: 200 };
const layers = () => document.querySelectorAll("[data-money-flight]").length;

/** One trade's money, and what it did since the last look. */
function trade(t: TestContext, given: Partial<MoneyFlight> = {}) {
  let end!: (how: TradeEnd) => void;
  const ended = new Promise<TradeEnd>((resolve) => { end = resolve; });
  let seen = motion.all.length;
  const coin = given.coin ?? (() => COIN);
  const answer = ended.then((how) => ({ end: how, seen: coin() !== null }));
  const over = flyMoney(scope, { side: "buy", src: "/sui.svg", coins: 3, balance: () => BALANCE, coin, answer, ...given });
  t.after(async () => {
    end("unknown");
    for (let round = 0; layers() > 0 && round < 10; round += 1) { motion.finishAll(); await breath(); }
  });
  return {
    over,
    end,
    /** The animations that began since the last look. They are run to their end. */
    async moves(): Promise<readonly TestAnimation[]> {
      await breath();
      const begun = motion.all.slice(seen);
      seen = motion.all.length;
      motion.finishAll();
      await breath();
      return begun;
    },
  };
}

const placeOf = (frame: Record<string, unknown> | undefined) => /translate\((\S+)px, (\S+)px\)/.exec(String(frame?.transform))?.slice(1).map((part) => Math.round(Number(part)) + 0);
const from = (move: TestAnimation) => placeOf(move.keyframes[0]);
const to = (move: TestAnimation) => placeOf(move.keyframes.at(-1));
/** The balance as seen from the coin. */
const AT_BALANCE = [400, 500];
/** Where the money of a sale and of a failed buy ends, counted from the balance. */
const HOME = [[0, 0], [0, 0], [0, 0]];

test("a buy's money leaves the balance at the press, waits over the coin, and goes in only when the trade is confirmed", async (t) => {
  const buy = trade(t);
  const out = await buy.moves();
  assert.deepEqual(out.map(from), [AT_BALANCE, AT_BALANCE, AT_BALANCE]);
  for (const move of out) assert.ok(Math.abs(to(move)![0]!) < 30 && Math.abs(to(move)![1]!) < 30, "it ends over the coin");
  assert.deepEqual([(await buy.moves()).length, layers()], [0, 1], "nothing more happens before the answer");

  buy.end("confirmed");
  assert.deepEqual((await buy.moves()).map(to), [[0, 0], [0, 0], [0, 0]], "in it goes");
  assert.ok((await buy.moves()).length > 0, "and it spills");
  await buy.over;
  assert.deepEqual([layers(), scope.active().nodes], [0, 0]);
});

test("a failed buy sends the money back; one nobody knows about lets it fade", async (t) => {
  const failed = trade(t);
  await failed.moves();
  failed.end("failed");
  assert.equal(document.querySelector<HTMLElement>("[data-money-flight]")!.style.transform, "translate(100px, 200px)");
  assert.deepEqual((await failed.moves()).map(to), HOME, "the balance itself");
  await failed.over;

  const unknown = trade(t);
  await unknown.moves();
  unknown.end("unknown");
  assert.deepEqual((await unknown.moves()).map((move) => move.keyframes.at(-1)), [{ opacity: 0 }, { opacity: 0 }, { opacity: 0 }]);
  await unknown.over;
  assert.equal(layers(), 0);
});

test("a sale pays out only when it is confirmed", async (t) => {
  const sale = trade(t, { side: "sell" });
  assert.equal((await sale.moves()).length, 0);
  sale.end("confirmed");
  await sale.moves();
  assert.deepEqual((await sale.moves()).map(to), HOME, "the balance itself");
  await sale.over;

  const failed = trade(t, { side: "sell" });
  failed.end("failed");
  assert.equal((await failed.moves()).length, 0);
  await failed.over;
  assert.equal(layers(), 0);
});

test("no party for a coin that is out of sight when the answer comes", async (t) => {
  let coin: Point | null = COIN;
  const buy = trade(t, { coin: () => coin });
  await buy.moves();
  coin = null;
  buy.end("confirmed");
  assert.equal((await buy.moves()).length, 0);
  await buy.over;
  assert.equal(layers(), 0);
});

test("an answer that nobody saw is not celebrated later", async (t) => {
  let coin: Point | null = COIN;
  const buy = trade(t, { coin: () => coin });
  await breath();
  // Confirmed behind the page while the money is still on its way, and back before it arrives.
  coin = null;
  buy.end("confirmed");
  await breath();
  coin = COIN;
  assert.equal((await buy.moves()).length, 3, "its own way");
  assert.equal((await buy.moves()).length, 0);
  await buy.over;
  assert.equal(layers(), 0);
});

test("a sale pays into the balance, wherever the coin goes meanwhile", async (t) => {
  let coin = COIN;
  const sale = trade(t, { side: "sell", coin: () => coin });
  sale.end("confirmed");
  await breath();
  const layer = document.querySelector<HTMLElement>("[data-money-flight]")!;
  coin = { x: 100, y: 110 };
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(layer.style.transform, `translate(${BALANCE.x}px, ${BALANCE.y}px)`);
  await sale.moves();
  for (const place of (await sale.moves()).map(to)) assert.deepEqual(place, [0, 0]);
  await sale.over;
});

test("many quick buys show three flights at most, and less motion shows none", async (t) => {
  const buys = Array.from({ length: 6 }, () => trade(t));
  await breath();
  assert.equal(layers(), 3);
  for (const buy of buys) buy.end("unknown");
  for (const buy of buys) await buy.moves();
  await Promise.all(buys.map((buy) => buy.over));

  dom.window.reducedMotion = true;
  t.after(() => { dom.window.reducedMotion = false; });
  const still = trade(t);
  assert.equal((await still.moves()).length, 0);
  await still.over;
  assert.equal(layers(), 0);
});

test("motion that is switched off stops what flies, and what would still begin", async (t) => {
  t.after(() => setMotionMode("Full"));
  const buy = trade(t);
  const sale = trade(t, { side: "sell" });
  assert.equal((await buy.moves()).length, 3);
  assert.equal(layers(), 2);
  setMotionMode("Off");
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(layers(), 0);
  const before = motion.all.length;
  buy.end("confirmed");
  sale.end("confirmed");
  await Promise.all([buy.over, sale.over]);
  assert.equal(motion.all.length, before);
});

test("a page that is left while the money drops in makes no new coins", async (t) => {
  const buy = trade(t);
  await buy.moves();
  buy.end("confirmed");
  await breath();
  const layer = document.querySelector("[data-money-flight]")!;
  const before = motion.all.length;
  scope.releaseNodes();
  await buy.over;
  assert.deepEqual([layer.isConnected, layer.children.length, motion.all.length - before], [false, 0, 0]);
});

test("a page that is left takes its money with it", async (t) => {
  const buy = trade(t);
  await buy.moves();
  scope.releaseNodes();
  buy.end("confirmed");
  assert.equal((await buy.moves()).length, 0);
  await buy.over;
  assert.equal(layers(), 0);
});
