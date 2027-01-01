import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { leaveOpenTrade, leftOpen } from "#web/components/launchpad/trade/open-trade.ts";

import { browserStorage } from "../../../../test/fixtures/social/trade/batch-fixtures.ts";
import { adoptSentTrades, anySentTrade, clearSentTrade, roomForSentTrade, saveSentTrade, sentTrades, type SentTrade } from "./sent-trades.ts";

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

/** The least that is written for these trades of a wallet, and for one alone where its coin's forms look. */
const liveSent = (trades: readonly SentTrade[]) => JSON.stringify(trades.map(({ digest, sentAt, sponsored, coins, objects }) => ({ digest, sentAt, sponsored, coins, objects })));
const liveOpen = ({ digest, sentAt }: SentTrade) => JSON.stringify([{ digest, side: "buy", tapped: true, atMs: sentAt, untilMs: sentAt + 15 * 60_000 }]);
const formKey = (wallet: string, { coins, digest }: SentTrade) => `blast:open-trade:v1:${wallet}:${coins[0]!.coin}#${digest}`;
const buyOf = (letter: string, coin: string): SentTrade => ({ ...sent(letter), lastEpoch: "1345", coins: [{ side: "buy", coin: `0x${coin.repeat(32)}::moon::MOON`, symbol: "MOON", amount: "1 SUI" }], objects: [{ id: `0x${"c0".repeat(32)}`, version: "912345678" }] });
/** A storage with room for so many characters. */
function smallStorage(t: TestContext, left: Record<string, string> = {}) {
  const size = () => Object.entries(kept).reduce((sum, [key, value]) => sum + key.length + value.length, 0);
  const storage = { room: Infinity, size };
  const kept: Record<string, string> = browserStorage(t, left, (key, value) => size() - (key in kept ? key.length + kept[key]!.length : 0) + key.length + value.length > storage.room);
  return Object.assign(storage, { kept });
}
/** The buys a page loaded again still minds: it knows only what the browser kept. */
let loads = 0;
async function reloaded(wallet: string, { coins }: SentTrade) {
  const { couldRepeat } = await import(`../../launchpad/trade/open-trade.ts?reload=${loads += 1}`) as typeof import("../../launchpad/trade/open-trade.ts");
  return couldRepeat({ coin: coins[0]!.coin, address: wallet }, "buy").map(({ digest }) => digest);
}

// Astra, 2026-12-31: with 650 characters left, a lost buy was forgotten by a reload, and Quick Buy sent a second one.
test("a nearly full storage keeps every sent trade that fits in its shortest form", async (t) => {
  const wallet = `0x${"7c".repeat(32)}`;
  const storage = smallStorage(t, { "blast:theme": "dark" });
  const [first, second] = [buyOf("H", "a1"), buyOf("J", "a2")];
  saveSentTrade(wallet, first);
  assert.equal(storage.kept[formKey(wallet, first)], liveOpen(first), "for a coin's forms it writes no more than they need");
  assert.equal((JSON.parse(storage.kept[`blast:sent-trades:${wallet}`]!) as SentTrade[])[0]!.lastEpoch, "1345", "with room the wallet's record says how long it can run");
  const live = { "blast:theme": "dark", [`blast:sent-trades:${wallet}`]: liveSent([first, second]), [formKey(wallet, first)]: liveOpen(first), [formKey(wallet, second)]: liveOpen(second) };
  storage.room = Object.entries(live).reduce((sum, [key, value]) => sum + key.length + value.length, 0);
  saveSentTrade(wallet, second);
  assert.deepEqual([await reloaded(wallet, first), await reloaded(wallet, second)], [[first.digest], [second.digest]]);
  assert.deepEqual({ ...storage.kept }, live);
});

// Astra, 2026-12-31: tabs that wrote one list in the same moment took away each other's trades, and a reload forgot them.
test("three tabs that don't see yet what the others wrote lose none of each other's trades", async (t) => {
  type OpenTrades = typeof import("#web/components/launchpad/trade/open-trade.ts");
  const wallet = `0x${"7a".repeat(32)}`;
  const place = { coin: "0x1a", address: wallet };
  const older = { digest: digest("Z"), side: "buy", atMs: Date.now() - 1_000, untilMs: Date.now() + DAY };
  const shared: Record<string, string> = { [`blast:open-trade:v1:${wallet}:0x1a`]: JSON.stringify([older]) };
  const window = globalThis.window;
  t.after(() => { globalThis.window = window; });
  const news: [key: string, value: string | null][] = [];
  const tab = async () => {
    const seen = { ...shared };
    const { keepOpenTrade, dropOpenTrade, couldRepeat } = await import(`../../launchpad/trade/open-trade.ts?reload=${loads += 1}`) as OpenTrades;
    const localStorage = Object.create({
      getItem: (key: string) => localStorage[key] ?? null,
      setItem: (key: string, value: string) => { localStorage[key] = value; news.push([key, value]); },
      removeItem: (key: string) => { delete localStorage[key]; news.push([key, null]); },
    }) as Record<string, string>;
    Object.assign(localStorage, seen);
    const here = <Answer>(act: () => Answer): Answer => { globalThis.window = { localStorage } as never; return act(); };
    return {
      sends: (letter: string) => here(() => keepOpenTrade(place, { digest: digest(letter), side: "buy", sponsored: true })),
      ends: (letter: string) => here(() => dropOpenTrade(place, digest(letter), "confirmed")),
      open: () => here(() => couldRepeat(place, "buy").map((trade) => trade.digest)),
    };
  };
  const arrive = () => { for (const [key, value] of news.splice(0)) if (value === null) delete shared[key]; else shared[key] = value; };
  const [one, two, three] = [await tab(), await tab(), await tab()];
  one.sends("P");
  two.sends("Q");
  three.sends("R");
  one.ends("P");
  arrive();
  assert.deepEqual((await tab()).open().toSorted(), [older.digest, digest("Q"), digest("R")].toSorted(), "the one an earlier version of the page kept is still there too");
  const after = await tab();
  for (const letter of ["Z", "Q", "R"]) after.ends(letter);
  arrive();
  assert.deepEqual(shared, {});
});

// Astra, 2026-12-31: a key that was there already was counted twice, so a sale that fitted was refused.
test("the room several coins need counts what is written over, to the character", (t) => {
  const wallet = `0x${"7b".repeat(32)}`;
  const storage = smallStorage(t);
  const [bought, both] = [buyOf("M", "a5"), { ...buyOf("N", "a5"), coins: ["a5", "a6"].flatMap((coin) => buyOf("N", coin).coins) }];
  saveSentTrade(wallet, bought);
  const before = { ...storage.kept };
  assert.equal(saveSentTrade(wallet, both), true);
  const needed = storage.size();
  clearSentTrade(wallet, both);
  assert.deepEqual({ ...storage.kept }, before);
  for (const [room, fits] of [[needed, true], [needed - 1, false]] as const) {
    storage.room = room;
    assert.equal(roomForSentTrade(wallet, both), fits);
    assert.deepEqual({ ...storage.kept }, before, "asking changes nothing");
  }
});

// Astra, 2026-12-31: this page's larger record took the room of a buy an older tab sent, and four days on by a wrong clock, making room erased another wallet's sale.
test("a full storage changes nothing of another wallet's, nor of another coin's, whatever the clock says", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const [mine, other] = [`0x${"7d".repeat(32)}`, `0x${"7e".repeat(32)}`];
  const storage = smallStorage(t);
  saveSentTrade(other, buyOf("K", "a3"));
  const before = { ...storage.kept };
  t.mock.timers.setTime(Date.now() + 4 * DAY);
  storage.room = storage.size();
  saveSentTrade(mine, buyOf("L", "a4"));
  assert.deepEqual({ ...storage.kept }, before);
  t.mock.timers.setTime(Date.now() - 4 * DAY);
  assert.deepEqual(sentTrades(other).map((one) => one.digest), [digest("K")]);
});

test("a trade the wallet pays for keeps, for its coin's forms, one coin that proves it can never run", (t) => {
  const wallet = `0x${"7f".repeat(32)}`;
  const { kept } = smallStorage(t);
  const trade: SentTrade = { ...buyOf("M", "a5"), sponsored: false, lastEpoch: null, objects: [{ id: "0xc0", version: "7" }, { id: "0x6a5", version: "8" }] };
  saveSentTrade(wallet, trade);
  const [open] = JSON.parse(kept[formKey(wallet, trade)]!) as { lastEpoch: unknown; objects: unknown }[];
  assert.deepEqual([open!.lastEpoch, open!.objects], [null, [{ id: "0x6a5", version: "8" }]]);
});
