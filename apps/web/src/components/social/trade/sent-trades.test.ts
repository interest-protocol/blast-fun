import assert from "node:assert/strict";
import test from "node:test";

import { leaveOpenTrade, leftOpen } from "#web/components/launchpad/trade/open-trade.ts";

import { browserStorage } from "../../../../test/fixtures/social/trade/batch-fixtures.ts";
import { adoptSentTrades, anySentTrade, clearSentTrade, saveSentTrade, type SentTrade } from "./sent-trades.ts";

const DAY = 24 * 60 * 60_000;
const digest = (letter: string) => letter.repeat(43);
const sent = (letter: string, sentAt = Date.now()): SentTrade => ({
  digest: digest(letter), sentAt, sponsored: true, coins: [{ side: "buy", coin: "0xa::moon::MOON", symbol: "MOON", amount: "1 SUI" }], objects: [{ id: "0xc0", version: "7" }],
});

test("a trade sent before a reload is handed out once, and gone once it settled", (t) => {
  const old = sent("A");
  const kept = browserStorage(t, { "blast:sent-trades:0x1": JSON.stringify([old]), "blast:theme": "dark" });
  assert.equal(anySentTrade(), true);
  assert.deepEqual(adoptSentTrades("0x2"), [], "another wallet's stays its own");
  assert.deepEqual([adoptSentTrades("0x1"), adoptSentTrades("0x1")], [[old], []]);
  clearSentTrade("0x1", old);
  assert.deepEqual([anySentTrade(), Object.keys(kept)], [false, ["blast:theme"]]);
});

test("a trade this page sent is its own to follow, and the page after a reload finds it", (t) => {
  const kept = browserStorage(t);
  const [first, second] = [sent("B"), sent("C")];
  saveSentTrade("0x3", first);
  saveSentTrade("0x3", second);
  assert.deepEqual(adoptSentTrades("0x3"), []);
  assert.deepEqual(JSON.parse(kept["blast:sent-trades:0x3"]!), [first, second]);
});

test("a trade that can no longer run, or is not one, is left out", (t) => {
  const [young, old] = [sent("D", Date.now() - 2 * DAY), sent("E", Date.now() - 4 * DAY)];
  browserStorage(t, { "blast:sent-trades:0x4": JSON.stringify([old, { digest: "?" }, null, young]), "blast:sent-trades:0x5": "{" });
  assert.deepEqual(adoptSentTrades("0x4"), [young]);
  assert.deepEqual(adoptSentTrades("0x5"), []);
});

test("a browser that blocks storage sends trades all the same", (t) => {
  const before = globalThis.window;
  globalThis.window = { get localStorage(): Storage { throw new Error("blocked"); } } as never;
  t.after(() => { globalThis.window = before; });
  saveSentTrade("0x6", sent("F"));
  assert.equal(anySentTrade(), false);
  clearSentTrade("0x6", sent("F"));
  assert.deepEqual(adoptSentTrades("0x6"), []);
});

test("the page of each curve coin knows of a lost one-tap trade, and is free again once its end is known", (t) => {
  const kept = browserStorage(t);
  const [moon] = sent("G").coins;
  const trade: SentTrade = { ...sent("G"), coins: [{ ...moon!, launchId: "0x1a" }, { ...moon!, side: "sell", launchId: "0x1b" }, moon!] };
  const open = () => ["0x1a", "0x1b"].map((launchId) => leftOpen({ coin: launchId, address: "0x7" }).map(({ side, tapped }) => [side, tapped]));
  saveSentTrade("0x7", trade);
  assert.deepEqual(open(), [[], []], "the round itself still waits for it");
  leaveOpenTrade(trade.digest);
  assert.deepEqual(open(), [[["buy", true]], [["sell", true]]]);
  clearSentTrade("0x7", trade);
  assert.deepEqual([open(), Object.keys(kept)], [[[], []], []]);
});

// Astra, 2026-12-31: with 650 characters left, a lost buy was forgotten by a reload, and Quick Buy sent a second one.
test("a nearly full storage keeps a sent trade for the coin's forms, as live does, and drops what could end it sooner", async (t) => {
  let room = Infinity;
  const kept: Record<string, string> = browserStorage(t, { "blast:theme": "dark" }, (key, value) => size() - (key in kept ? key.length + kept[key]!.length : 0) + key.length + value.length > room);
  const wallet = `0x${"7c".repeat(32)}`;
  const trade = (letter: string, coin: string): SentTrade => ({ ...sent(letter), lastEpoch: "1345", coins: [{ side: "buy", coin, symbol: "MOON", amount: "1 SUI" }], objects: [{ id: `0x${"c0".repeat(32)}`, version: "912345678" }] });
  const [first, second] = [trade("H", `0x${"a1".repeat(32)}::moon::MOON`), trade("J", `0x${"a2".repeat(32)}::moon::MOON`)];
  const size = () => Object.entries(kept).reduce((sum, [key, value]) => sum + key.length + value.length, 0);
  const live = (trades: readonly SentTrade[]) => {
    const key = (coin: string) => `blast:open-trade:v1:${wallet}:${coin}`;
    const record = ({ digest, sentAt, sponsored, coins, objects }: SentTrade) => ({ digest, sentAt, sponsored, coins, objects });
    const open = ({ digest, sentAt }: SentTrade) => ({ digest, side: "buy", tapped: true, atMs: sentAt, untilMs: sentAt + 15 * 60_000 });
    const lists: [string, unknown[]][] = [[`blast:sent-trades:${wallet}`, trades.map(record)], ...trades.map((one): [string, unknown[]] => [key(one.coins[0]!.coin), [open(one)]])];
    return "blast:themedark".length + lists.reduce((sum, [name, list]) => sum + name.length + JSON.stringify(list).length, 0);
  };
  // A page loaded again knows only what the browser kept.
  let loads = 0;
  const reloaded = async ({ coins }: SentTrade) => {
    const { couldRepeat } = await import(`../../launchpad/trade/open-trade.ts?reload=${loads += 1}`) as typeof import("../../launchpad/trade/open-trade.ts");
    return couldRepeat({ coin: coins[0]!.coin, address: wallet }, "buy").map(({ digest, lastEpoch }) => [digest, lastEpoch]);
  };

  saveSentTrade(wallet, first);
  assert.deepEqual(await reloaded(first), [[first.digest, "1345"]], "with room it keeps the end too");
  room = live([first, second]);
  saveSentTrade(wallet, second);
  assert.deepEqual([await reloaded(first), await reloaded(second)], [[[first.digest, undefined]], [[second.digest, undefined]]]);
  assert.equal((JSON.parse(kept[`blast:sent-trades:${wallet}`]!) as SentTrade[]).length, 2);
  assert.ok(size() <= room);
});
