import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { normalizeSuiAddress } from "@mysten/sui/utils";

import type { TradeBatchBuild } from "@blast/core/modules/social/contracts/trade-batch.ts";
import { leftOpen } from "#web/components/launchpad/trade/open-trade.ts";
import { installTransactionDelay } from "#web/components/social/transaction-delay.ts";
import { WALLET_SIGN_IN_STORAGE_KEY } from "#web/components/sign-in/wallet-sign-in-client.ts";

import { countdownOn } from "../../../../test/fixtures/social/escape-key.ts";
import { batchAsk, batchWorld, browserStorage, pass, RAN_WELL, stoppedAt } from "../../../../test/fixtures/social/trade/batch-fixtures.ts";
import { fixtureCoinType } from "../../../../test/fixtures/social/trade/trade-fixtures.ts";
import { TRADE_NOT_SIGNED } from "../trades/trade-flow.ts";
import "./batch-send.ts";
import { dropPress, dropWaitingBuys, pressTrade, tradeRounds, type PressEnd } from "./trade-rounds.ts";
import { inTurn } from "./trade-turns.ts";

let wallets = 0xd000;

/** A trader who clicks coins, with their own wallet that asks, or the Blast wallet that never does. */
function trader(t: TestContext, signer: "privy" | "wallet") {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const wallet = normalizeSuiAddress(`0x${(wallets += 1).toString(16)}`);
  const world = Object.assign(batchWorld(wallet, { signer }), { /** The page is still the one of the account that clicked. */ viewer: true });
  const ends: Record<string, PressEnd[]> = {};
  const turns: Record<string, string[]> = {};
  return {
    wallet,
    world,
    ends,
    /** What the coin of each click heard about its turn. */
    turns,
    rounds: () => tradeRounds.getState().get(wallet)!,
    pass: (ms: number) => pass(t.mock.timers, ms),
    /** One click. Its price is there after `priceMs`; null for one that never comes. `landed` reads its receipt. `launchId`: the curve it buys on. */
    press(symbol: string, { priceMs = 300, side = "buy", landed, launchId }: Readonly<{ priceMs?: number | null; side?: "buy" | "sell"; landed?: () => never; launchId?: string }> = {}) {
      const asked = batchAsk(symbol, side);
      const ask = world.offer(launchId ? { ...asked, trade: { kind: "curve_buy", coin_type: asked.outCoin, launch_id: launchId, quote_id: `curve-${symbol}`, min_out: `${asked.minOut}` } } : asked);
      const said: PressEnd[] = ends[`${side} ${symbol}`] = [];
      const heard: string[] = turns[`${side} ${symbol}`] = [];
      pressTrade({
        shown: { side, coin: fixtureCoinType(symbol), symbol, wallet, amount: "1 SUI" },
        kit: { batch: async () => world.deps },
        isCurrentViewer: () => world.viewer,
        price: () => new Promise((resolve) => { if (priceMs !== null) setTimeout(() => resolve({ ask, ...(landed ? { landed } : {}) }), priceMs); }),
        turn: (now) => heard.push(now),
        ended: (end) => { said.push(end); },
      });
    },
  };
}

const TEN = ["AA", "BB", "CC", "DD", "EE", "FF", "GG", "HH", "II", "JJ"];
const kinds = (ends: Record<string, PressEnd[]>) => Object.values(ends).map((said) => said.map(({ kind }) => kind));
const symbols = (requests: readonly string[][]) => requests.map((coins) => coins.map((coin) => coin.split("::").at(-1)));
const without = (build: TradeBatchBuild, symbol: string) => build.trades.filter((trade) => trade.coin_type !== fixtureCoinType(symbol));

test("ten quick clicks open the trader's wallet twice, never over the next click, and all ten coins are bought", async (t) => {
  const { world, ends, rounds, turns, press, pass } = trader(t, "wallet");
  for (const symbol of TEN) {
    press(symbol);
    await pass(150);
  }
  assert.deepEqual([world.signed.length, rounds().next?.coins.length], [0, 10]);
  await pass(1_500);
  assert.deepEqual(symbols(world.requests), [TEN.slice(0, 8), TEN.slice(8)]);
  assert.equal(world.signed.length, 2);
  assert.deepEqual(kinds(ends), TEN.map(() => ["ok"]));
  assert.deepEqual([turns["buy HH"], turns["buy II"]], [[], ["waiting", "going"]], "the ninth coin says it waits");
  assert.equal(rounds().out?.phase, "done");
  await pass(1_900);
  assert.equal(rounds().out?.phase, "done", "it stands three seconds after its last coin");
  await pass(400);
  assert.deepEqual(rounds(), { out: null, next: null });
});

test("one buy alone waits for its price and nothing else", async (t) => {
  for (const [signer, priceMs] of [["privy", 200], ["wallet", 800]] as const) {
    t.mock.timers.reset();
    const { world, press, pass } = trader(t, signer);
    press("ONE", { priceMs });
    await pass(priceMs - 50);
    assert.equal(world.signed.length, 0);
    await pass(50);
    assert.equal(world.signed.length, 1, signer);
  }
});

test("a trader who never stops clicking gets the wallet's window three seconds after the first click", async (t) => {
  const { world, press, pass } = trader(t, "wallet");
  for (const symbol of TEN.slice(0, 5)) {
    press(symbol);
    await pass(590);
  }
  assert.equal(world.signed.length, 0);
  await pass(50);
  assert.deepEqual(symbols(world.requests), [TEN.slice(0, 5)]);
  assert.equal(world.signed.length, 1);
});

test("the next window does not open over a click made just before the first one was answered", async (t) => {
  const { world, ends, press, pass } = trader(t, "wallet");
  let approve = () => {};
  world.sign = () => new Promise((resolve) => { approve = resolve; });
  press("MOON");
  await pass(1_000);
  press("NOVA");
  await pass(1_000);
  world.sign = async () => undefined;
  press("SOL", { priceMs: 0 });
  await pass(100);
  approve();
  await pass(550);
  assert.deepEqual([kinds(ends)[0], world.signed.length], [["ok"], 1]);
  await pass(100);
  assert.deepEqual(symbols(world.requests), [["MOON"], ["NOVA", "SOL"]]);
  assert.equal(world.signed.length, 2);
});

test("a slow price holds the others up for 1.5 seconds at most, and goes with the next round", async (t) => {
  const { world, ends, press, pass } = trader(t, "privy");
  press("FAST");
  press("SLOW", { priceMs: 4_000 });
  await pass(1_450);
  assert.deepEqual(world.requests, []);
  await pass(50);
  assert.deepEqual(symbols(world.requests), [["FAST"]]);
  await pass(2_500);
  assert.deepEqual(symbols(world.requests), [["FAST"], ["SLOW"]]);
  assert.deepEqual(kinds(ends), [["ok"], ["ok"]]);
});

test("one round is on its way at a time, and a coin bought in it is sold only in the next", async (t) => {
  const { world, ends, rounds, turns, press, pass } = trader(t, "privy");
  let landed = false;
  world.outcome = () => landed ? { success: true, error: null } : null;
  press("MOON");
  await pass(300);
  press("MOON", { side: "sell" });
  press("NOVA");
  await pass(1_000);
  assert.deepEqual(symbols(world.requests), [["MOON"]]);
  assert.deepEqual([rounds().out?.phase, rounds().next?.coins.map(({ state }) => state)], ["landing", ["waiting", "waiting"]]);
  assert.deepEqual(turns, { "buy MOON": [], "sell MOON": ["waiting"], "buy NOVA": ["waiting"] }, "only those behind it wait");
  landed = true;
  await pass(8_000);
  assert.deepEqual(symbols(world.requests), [["MOON"], ["MOON", "NOVA"]]);
  assert.deepEqual(kinds(ends), [["ok"], ["ok"], ["ok"]]);
  assert.deepEqual(turns["buy NOVA"], ["waiting", "going"]);

  press("SOL");
  press("SOL", { side: "sell" });
  await pass(400);
  assert.deepEqual(symbols(world.requests).slice(2), [["SOL"], ["SOL"]], "one transaction trades a coin once");
});

test("a coin the server leaves out says why, and never stops the others", async (t) => {
  const { world, ends, rounds, press, pass } = trader(t, "wallet");
  world.answer = (build) => ({ ...build, trades: without(build, "MOON"), left_out: [{ coin_type: fixtureCoinType("MOON"), reason: "price_moved" }] });
  press("MOON");
  press("NOVA");
  await pass(1_000);
  assert.deepEqual(ends["buy MOON"], [{ kind: "failed", message: "The price moved past your slippage." }]);
  assert.deepEqual(ends["buy NOVA"]?.map(({ kind }) => kind), ["ok"]);
  assert.deepEqual(rounds().out?.coins.map(({ symbol, state, why }) => [symbol, state, why]), [["MOON", "not_bought", "The price moved past your slippage."], ["NOVA", "bought", undefined]]);
});

test("a trade the transaction has no room for leaves with the next one", async (t) => {
  const { world, ends, turns, press, pass } = trader(t, "privy");
  world.answer = (build) => world.requests.length > 1 ? build : { ...build, trades: without(build, "NOVA"), later: [fixtureCoinType("NOVA")] };
  press("MOON");
  press("NOVA");
  await pass(500);
  assert.deepEqual(symbols(world.requests), [["MOON", "NOVA"], ["NOVA"]]);
  assert.deepEqual(kinds(ends), [["ok"], ["ok"]]);
  assert.deepEqual(turns, { "buy MOON": [], "buy NOVA": ["waiting", "going"] });
});

test("a no in the wallet ends every coin of the round, sends nothing, and the next click asks again", async (t) => {
  const { world, ends, press, pass } = trader(t, "wallet");
  world.sign = async () => { throw new Error("User rejected the request"); };
  press("MOON");
  press("NOVA");
  await pass(1_000);
  assert.deepEqual(kinds(ends), [["cancelled"], ["cancelled"]]);
  assert.deepEqual([world.signed.length, world.sent], [1, []]);
  world.sign = async () => undefined;
  press("MOON");
  await pass(1_000);
  assert.deepEqual([world.signed.length, world.sent.length], [2, 1]);
  assert.deepEqual(ends["buy MOON"]?.map(({ kind }) => kind), ["ok"]);
});

const STOPPED: PressEnd = { kind: "cancelled", message: TRADE_NOT_SIGNED };
const TAKEN_OUT: PressEnd = { kind: "cancelled", message: "Waiting buys canceled", together: true };

test("Escape before the countdown stops the round that is built and the clicks behind it, and the next click trades", async (t) => {
  const { counted, escape } = countdownOn(t);
  const { world, ends, rounds, press, pass } = trader(t, "wallet");
  world.answer = (build) => {
    press("CC", { priceMs: null });
    escape();
    return { ...build, trades: without(build, "BB"), later: [fixtureCoinType("BB")] };
  };
  press("AA");
  press("BB");
  await pass(1_500);
  assert.deepEqual({ ...ends }, { "buy AA": [TAKEN_OUT], "buy BB": [TAKEN_OUT], "buy CC": [TAKEN_OUT] });
  assert.deepEqual([counted, world.signed, world.requests.length, rounds().next], [[], [], 1, null]);
  world.answer = (build) => build;
  press("DD");
  await pass(1_500);
  assert.deepEqual([ends["buy DD"]?.map(({ kind }) => kind), counted], [["ok"], ["Trade"]]);
});

test("once the wallet asks, Escape is the page's, and stops only a click that waits behind it", async (t) => {
  const { escape } = countdownOn(t);
  const { world, ends, press, pass } = trader(t, "wallet");
  const heard: boolean[] = [];
  world.sign = async () => {
    heard.push(escape());
    press("BB");
    heard.push(escape());
  };
  press("AA");
  await pass(1_500);
  assert.deepEqual(heard, [true, false]);
  assert.deepEqual([ends["buy AA"]?.map(({ kind }) => kind), ends["buy BB"]], [["ok"], [TAKEN_OUT]]);

  press("CC", { priceMs: null });
  await pass(5_100);
  assert.deepEqual([ends["buy CC"]?.length, escape()], [1, true], "a click whose price never came is over");
});

test("Escape stops the second try of a round Sui refused, and a build that then fails is no failure", async (t) => {
  const { counted, escape } = countdownOn(t);
  const { world, ends, press, pass } = trader(t, "privy");
  world.outcome = () => stoppedAt(0);
  world.answer = (build) => {
    if (world.requests.length === 1) return build;
    escape();
    throw new Error("offline");
  };
  press("AA");
  await pass(1_500);
  assert.deepEqual([ends["buy AA"], counted, world.signed.length], [[STOPPED], ["Trade"], 1]);
});

test("with the countdown on, Escape takes out every waiting buy of one coin with one message, and the next click buys", async (t) => {
  const { counted, escape } = countdownOn(t);
  const { wallet, world, ends, press, pass } = trader(t, "privy");
  const clicks: PressEnd[][] = [];
  for (let click = 0; click < 3; click += 1) {
    press("MOON");
    clicks.push(ends["buy MOON"]!);
  }
  press("SOL", { side: "sell" });
  escape();
  assert.deepEqual([clicks, ends["sell SOL"]], [[[TAKEN_OUT], [TAKEN_OUT], [TAKEN_OUT]], [STOPPED]]);
  assert.equal(dropWaitingBuys(wallet), false, "nothing is left for Blast mode's own Escape");
  await pass(1_500);
  assert.deepEqual([world.requests, counted], [[], []]);
  press("MOON");
  await pass(1_500);
  assert.deepEqual([ends["buy MOON"]?.map(({ kind }) => kind), symbols(world.requests)], [["ok"], [["MOON"]]]);
});

test("a no on the countdown of one buy leaves a waiting sell, and a late answer takes no newer click with it", async (t) => {
  let stop = true;
  const { counted, escape } = countdownOn(t, () => { if (stop) escape(); });
  const { world, ends, press, pass } = trader(t, "privy");
  const clicks: PressEnd[][] = [];
  for (let click = 0; click < 4; click += 1) {
    press("MOON");
    clicks.push(ends["buy MOON"]!);
  }
  press("SOL", { side: "sell", priceMs: null });
  await pass(1_500);
  assert.deepEqual([clicks, ends["sell SOL"]], [clicks.map(() => [TAKEN_OUT]), []]);
  assert.deepEqual([counted, world.requests.length, world.signed.length], [["Trade"], 1, 0], "no second countdown");

  // Escape while a buy is built: its answer comes late, and must not take a newer click with it.
  world.answer = (build) => {
    if (world.requests.length === 2) {
      escape();
      press("NOVA");
    }
    return build;
  };
  press("MOON");
  stop = false;
  await pass(3_000);
  assert.deepEqual([ends["buy MOON"], ends["buy NOVA"]?.map(({ kind }) => kind)], [[STOPPED], ["ok"]]);
});

test("a round Sui refuses names the coin that stopped it, and asks the trader's wallet for nothing more", async (t) => {
  const { world, ends, press, pass } = trader(t, "wallet");
  world.outcome = () => stoppedAt(1);
  press("MOON");
  press("NOVA");
  await pass(2_000);
  assert.equal(world.signed.length, 1);
  assert.deepEqual(ends["buy NOVA"], [{ kind: "failed", message: "It failed on Sui. You can try again." }]);
  assert.deepEqual(ends["buy MOON"], [{ kind: "failed", message: "NOVA failed on Sui and stopped this one too. You can try again." }]);
});

test("the Blast wallet, which asks nobody, tries a refused round once more and never a third time", async (t) => {
  const { world, ends, press, pass } = trader(t, "privy");
  world.outcome = () => world.sent.length === 1 ? stoppedAt(0) : { success: true, error: null };
  press("MOON");
  press("NOVA");
  await pass(500);
  assert.deepEqual([world.sent.length, kinds(ends)], [2, [["ok"], ["ok"]]]);

  world.outcome = () => stoppedAt(0);
  press("SOL");
  await pass(500);
  assert.equal(world.sent.length, 4);
  assert.deepEqual(kinds(ends)[2], ["failed"]);

  world.execute = () => Response.json({ error: { code: "reservation_expired", message: "no" } }, { status: 409 });
  press("KITE");
  await pass(500);
  assert.deepEqual([world.signed.length, world.sent.length, kinds(ends)[3]], [6, 4, ["failed"]], "one the sponsor turned away was never sent");
});

test("a trade nobody can see on Sui is never sent twice: its coin says so, and the next round leaves", async (t) => {
  const { world, ends, rounds, press, pass } = trader(t, "privy");
  world.execute = () => Response.json({ error: { code: "execution_unconfirmed", message: "?" } }, { status: 502 });
  world.outcome = () => null;
  press("MOON");
  await pass(40_000);
  press("NOVA");
  await pass(9_000);
  assert.deepEqual(symbols(world.requests), [["MOON"], ["NOVA"]]);
  const [end] = ends["buy MOON"]!;
  assert.ok(end?.kind === "ok" && end.sent);
  assert.equal(await end.recheck(), "pending");
  world.outcome = () => ({ success: true, error: null });
  assert.equal(await end.recheck(), "confirmed");
  assert.equal(ends["buy MOON"]?.length, 1);
  assert.equal(rounds().out?.coins[0]?.symbol, "NOVA");
});

test("a coin nobody can speak for says so in its round", async (t) => {
  const { world, rounds, press, pass } = trader(t, "privy");
  world.outcome = () => null;
  press("MOON");
  await pass(49_000);
  assert.deepEqual(rounds().out?.coins.map(({ state, why }) => [state, why]), [["unknown", "Not finished yet. We keep looking."]]);
});

for (const [ran, how] of [[RAN_WELL, "confirmed"], [stoppedAt(0), "failed"]] as const) {
  test(`a round whose answer got lost is looked for, and each of its coins ends as it ${how}`, async (t) => {
    browserStorage(t);
    const { wallet, world, ends, rounds, press, pass } = trader(t, "privy");
    const place = { launchId: normalizeSuiAddress("0x1a"), address: wallet };
    world.execute = () => Response.json({ error: { code: "execution_unconfirmed", message: "?" } }, { status: 502 });
    world.outcome = () => null;
    press("MOON", { launchId: place.launchId });
    press("NOVA");
    await pass(40_000);
    assert.deepEqual([kinds(ends), leftOpen(place)], [[[], []], []], "the round still waits");
    await pass(9_000);
    assert.deepEqual(rounds().out?.coins.map(({ symbol, state }) => [symbol, state]), [["MOON", "unknown"], ["NOVA", "unknown"]]);
    assert.equal(leftOpen(place).length, 1, "the coin's page warns before a second buy");
    world.outcome = () => ran;
    const told = Object.values(ends).map(([end]) => end?.kind === "ok" && end.sent ? end.recheck() : assert.fail("not looked for"));
    assert.deepEqual(await Promise.all(told), [how, how]);
    assert.deepEqual([leftOpen(place), world.signed.length], [[], 1]);
  });
}

test("a coin that was bought stays bought when the receipt of another cannot be read", async (t) => {
  const { ends, rounds, press, pass } = trader(t, "wallet");
  press("MOON");
  press("NOVA", { landed: () => { throw new Error("an event nobody knows"); } });
  await pass(1_200);
  assert.deepEqual(rounds().out?.coins.map(({ symbol, state }) => [symbol, state]), [["MOON", "bought"], ["NOVA", "unknown"]]);
  assert.deepEqual(kinds(ends), [["ok"], ["failed"]]);
});

test("a click whose price takes more than five seconds ends in words, and buys nothing later", async (t) => {
  const { world, ends, rounds, press, pass } = trader(t, "privy");
  press("MOON", { priceMs: null });
  await pass(4_900);
  assert.deepEqual(ends["buy MOON"], []);
  await pass(100);
  assert.deepEqual(ends["buy MOON"], [{ kind: "failed", message: "The price took too long. Nothing was sent. Try again." }]);
  assert.equal(rounds().next, null);
  press("NOVA", { priceMs: 5_100 });
  await pass(6_000);
  assert.deepEqual([ends["buy NOVA"]?.length, world.requests], [1, []]);
});

test("a round names the wallet that asks, and the Blast wallet has none", async (t) => {
  const kept = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value), removeItem: (key: string) => kept.delete(key) } });
  t.after(() => Reflect.deleteProperty(globalThis, "localStorage"));
  for (const [signer, name] of [["wallet", "Slush"], ["privy", null]] as const) {
    t.mock.timers.reset();
    const { wallet, rounds, press, pass } = trader(t, signer);
    kept.set(`${WALLET_SIGN_IN_STORAGE_KEY}:wallet:${wallet}`, "Slush");
    press("MOON");
    await pass(100);
    assert.deepEqual([rounds().next?.asks, rounds().next?.walletName], [signer === "wallet", name]);
    await pass(1_000);
    assert.equal(rounds().out?.walletName, name);
  }
});

test("a wallet window left open holds the next clicks 45 seconds, never forever", async (t) => {
  const { world, ends, press, pass } = trader(t, "wallet");
  const answered = Promise.withResolvers<void>();
  world.sign = () => answered.promise;
  press("MOON");
  await pass(1_000);
  press("NOVA");
  await pass(45_000);
  assert.deepEqual(ends["buy NOVA"], [{ kind: "failed", message: "Your wallet was still open on the trades before it." }]);
  assert.deepEqual(ends["buy MOON"], [], "the window still stands for it");
  answered.resolve();
  await pass(200);
  assert.deepEqual([ends["buy MOON"]?.length, world.signed.length], [1, 1]);
});

test("a click put back by a full transaction still ends 45 seconds after it was made", async (t) => {
  const { world, ends, press, pass } = trader(t, "wallet");
  let approve = () => {};
  world.sign = () => new Promise((resolve) => { approve = resolve; });
  world.answer = (build) => world.requests.length === 1 ? build : { ...build, trades: without(build, "SOL"), later: [fixtureCoinType("SOL")] };
  press("MOON");
  await pass(1_000);
  press("NOVA");
  press("SOL");
  await pass(30_000);
  approve();
  await pass(1_000);
  assert.deepEqual(symbols(world.requests), [["MOON"], ["NOVA", "SOL"]]);
  await pass(13_900);
  assert.deepEqual(ends["buy SOL"], []);
  await pass(200);
  assert.deepEqual(ends["buy SOL"]?.map(({ kind }) => kind), ["failed"]);
});

test("a click can be taken out while it waits, not once it is on its way", async (t) => {
  const { world, ends, rounds, press, pass } = trader(t, "wallet");
  press("MOON");
  press("NOVA");
  press("SOL", { priceMs: null });
  await pass(100);
  const [moon, , sol] = rounds().next!.coins;
  dropPress(moon!.id);
  dropPress(sol!.id);
  assert.deepEqual(ends["buy MOON"], [{ kind: "cancelled", message: "You took it out." }]);
  world.outcome = () => null;
  await pass(1_000);
  dropPress(rounds().out!.coins[0]!.id);
  assert.deepEqual([symbols(world.requests), ends["buy NOVA"]], [[["NOVA"]], []]);
  await pass(5_000);
  assert.deepEqual(ends["buy SOL"], [{ kind: "cancelled", message: "You took it out." }], "its price never came, and it ended once");
});

test("clicks on one coin are each their own transaction, and dropping the buys stops only those that have not left", async (t) => {
  const { wallet, world, ends, rounds, press, pass } = trader(t, "privy");
  assert.equal(dropWaitingBuys(wallet), false, "nothing waits");
  press("MOON");
  const first = ends["buy MOON"]!;
  press("MOON");
  const second = ends["buy MOON"]!;
  await pass(3_000);
  assert.deepEqual([symbols(world.requests), first.length, second.length], [[["MOON"], ["MOON"]], 1, 1]);
  world.outcome = () => null;
  press("MOON");
  const out = ends["buy MOON"]!;
  await pass(400);
  assert.equal(world.requests.length, 3);
  press("MOON");
  press("NOVA", { priceMs: null });
  press("SOL", { side: "sell" });
  await pass(100);
  assert.equal(dropWaitingBuys(wallet), true);
  for (const symbol of ["MOON", "NOVA"]) assert.deepEqual(ends[`buy ${symbol}`], [{ kind: "cancelled", message: "Waiting buys canceled", together: true }], symbol);
  assert.deepEqual([out, ends["sell SOL"], rounds().next?.coins.map(({ symbol }) => symbol)], [[], [], ["SOL"]], "the one on its way and a sale stay");
  assert.equal(dropWaitingBuys(wallet), false);
});

test("after a change of account a click that waited sends nothing, also when the new account has the same wallet", async (t) => {
  const { world, ends, press, pass } = trader(t, "privy");
  press("MOON");
  await pass(100);
  world.viewer = false;
  await pass(1_000);
  assert.deepEqual([ends["buy MOON"], world.requests], [[{ kind: "failed", message: "Your account changed. Nothing was sent." }], []]);
});

test("clicks made while another tab trades say they wait, and leave together once it is done", async (t) => {
  const { wallet, world, ends, turns, press, pass } = trader(t, "privy");
  const other = Promise.withResolvers<void>();
  const before = inTurn(wallet, null, () => other.promise);
  press("MOON");
  await pass(1_000);
  press("NOVA");
  await pass(1_000);
  assert.deepEqual([world.requests, turns], [[], { "buy MOON": ["waiting"], "buy NOVA": ["waiting"] }]);
  other.resolve();
  await before;
  await pass(500);
  assert.deepEqual([symbols(world.requests), kinds(ends)], [[["MOON", "NOVA"]], [["ok"], ["ok"]]]);
  assert.deepEqual(turns, { "buy MOON": ["waiting", "going"], "buy NOVA": ["waiting", "going"] });
});

test("a server that never answers ends its coins after 30 seconds, and the next click goes through", async (t) => {
  const { world, ends, press, pass } = trader(t, "privy");
  world.answer = () => new Promise(() => undefined);
  press("MOON");
  press("NOVA");
  await pass(1_000);
  world.answer = (build) => build;
  await pass(20_000);
  press("SOL");
  await pass(8_000);
  assert.deepEqual(kinds(ends), [[], [], []]);
  await pass(2_000);
  const [moon] = ends["buy MOON"]!;
  assert.ok(moon?.kind === "failed" && /^That took too long\. Nothing was sent\./.test(moon.message));
  assert.deepEqual([symbols(world.requests), kinds(ends)], [[["MOON", "NOVA"], ["SOL"]], [["failed"], ["failed"], ["ok"]]]);
});

test("a page that cannot reach its account ends its coins after 30 seconds", async (t) => {
  const { wallet, ends, pass } = trader(t, "privy");
  const said: PressEnd[] = ends.MOON = [];
  pressTrade({
    shown: { side: "buy", coin: fixtureCoinType("MOON"), symbol: "MOON", wallet, amount: "1 SUI" },
    kit: { batch: () => new Promise(() => undefined) },
    isCurrentViewer: () => true,
    price: async () => ({ ask: batchAsk("MOON") }),
    turn: () => undefined,
    ended: (end) => { said.push(end); },
  });
  await pass(33_500);
  assert.deepEqual(said, [{ kind: "failed", message: "Nothing was sent. Try again." }]);
});

test("a round Sui had no room for says so to every coin, and blames none", async (t) => {
  const { world, ends, press, pass } = trader(t, "wallet");
  world.outcome = () => ({ success: false, error: { $kind: "CongestedObjects", message: "", CongestedObjects: { name: "", objects: [] } } });
  press("MOON");
  press("NOVA", { side: "sell" });
  await pass(2_000);
  assert.deepEqual(ends["buy MOON"], [{ kind: "failed", message: "Sui was too busy. Nothing was bought." }]);
  assert.deepEqual(ends["sell NOVA"], [{ kind: "failed", message: "Sui was too busy. Nothing was sold." }]);
});

/** The page a countdown stands on, for tests without a DOM. What `leave` is given ends before the page does. */
function pageOf(t: TestContext) {
  const { window: windowBefore, document: documentBefore } = globalThis;
  const page = Object.assign(new EventTarget(), { location: { href: "https://blast.test/" } });
  Object.assign(globalThis, { window: page, document: Object.assign(new EventTarget(), { hidden: false }) });
  const ends: (() => void)[] = [];
  t.after(() => {
    for (const end of ends) end();
    Object.assign(globalThis, { window: windowBefore, document: documentBefore });
  });
  return { page, leave: (end: () => void) => { ends.push(end); } };
}

test("a no to the countdown of one buy stops every buy that waits behind it, and a click made after it buys", async (t) => {
  const { page, leave } = pageOf(t);
  const counted: string[] = [];
  let answer: "escape" | "cancel" | "proceed" = "escape";
  leave(installTransactionDelay(true, (request) => {
    if (!request) return;
    counted.push(request.action);
    if (answer === "escape") page.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { key: "Escape" }));
    else queueMicrotask(request[answer]);
  }, () => undefined, new AbortController().signal));

  const { world, ends, press, pass } = trader(t, "privy");
  const out: PressEnd = { kind: "cancelled", message: "Waiting buys canceled", together: true };
  for (const no of ["escape", "cancel"] as const) {
    answer = no;
    const seen = counted.length;
    const clicks: PressEnd[][] = [];
    for (let click = 0; click < 5; click += 1) {
      press("MOON", { priceMs: click === 4 ? null : 300 });
      clicks.push(ends["buy MOON"]!);
    }
    await pass(2_000);
    assert.deepEqual(clicks, Array.from({ length: 5 }, (): PressEnd[] => [out]), no);
    assert.deepEqual([counted.length - seen, world.signed], [1, []], "one countdown, and nothing was signed");
  }

  answer = "proceed";
  press("MOON");
  await pass(2_000);
  assert.deepEqual([ends["buy MOON"]?.map(({ kind }) => kind), world.signed.length], [["ok"], 1]);
});

test("a buy refused while the trader's settings are still read takes no other buy with it", async (t) => {
  const { leave } = pageOf(t);
  const account = new AbortController().signal;
  // The first look starts the read; it is there, with no countdown, for the next buy.
  leave(installTransactionDelay(undefined, () => undefined, () => { leave(installTransactionDelay(false, () => undefined, () => undefined, account)); }, account));
  const { world, ends, press, pass } = trader(t, "privy");
  const clicks: PressEnd[][] = [];
  for (let click = 0; click < 3; click += 1) {
    press("MOON");
    clicks.push(ends["buy MOON"]!);
  }
  await pass(3_000);
  assert.deepEqual(clicks.map((said) => said.map((end) => [end.kind, "together" in end])), [[["cancelled", false]], [["ok", false]], [["ok", false]]]);
  assert.equal(world.signed.length, 2);
});
