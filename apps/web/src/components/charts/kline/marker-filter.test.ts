import assert from "node:assert/strict";
import test from "node:test";
import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import { clearsMinimum, DEFAULT_MIN_TRADE, filterPersonTrades, marksNote, minTradeLabel, parseMinTrade } from "./marker-filter.ts";
import type { PersonTrade } from "./people-bubbles.ts";
import { attachTraders, sizedLevels, tradeFigures, type MarkerUnits } from "./trade-detail.ts";
import type { TradeLevel } from "./trade-levels.ts";

const A = `0x${"a".repeat(64)}`, ME = `0x${"f".repeat(64)}`;
const trade = (usd: number | null, side: "buy" | "sell" = "buy", extra: Partial<Extract<PersonTrade, { address: string }>> = {}): PersonTrade =>
  ({ id: String(Math.random()), address: A, timestampMs: 1_000 + (usd ?? 0), side, usd, labels: [], ...extra });

test("a fresh chart hides trades under $100 and remembers only sizes it offers", () => {
  assert.equal(DEFAULT_MIN_TRADE, 100);
  assert.equal(parseMinTrade(null), 100);
  assert.equal(parseMinTrade("0"), 0, "All is a choice, not a missing one");
  assert.equal(parseMinTrade("500"), 500);
  assert.equal(parseMinTrade("10"), 10, "the earlier default, once picked, stays the viewer's own choice");
  assert.equal(parseMinTrade("7"), 100, "an unknown size falls back to the default");
  assert.deepEqual([minTradeLabel(0), minTradeLabel(50)], ["All", "$50"]);
});

test("dev sells, the viewer's own trades and trades of unknown size always show", () => {
  assert.equal(clearsMinimum({ usd: 9.99, side: "buy" }, 10), false);
  assert.equal(clearsMinimum({ usd: 10, side: "buy" }, 10), true);
  assert.equal(clearsMinimum({ usd: 0.01, side: "sell", dev: true }, 500), true, "a dev sell of any size");
  assert.equal(clearsMinimum({ usd: 0.01, side: "buy", dev: true }, 10), false, "dev dust buys are what the filter hides");
  assert.equal(clearsMinimum({ usd: 0.01, side: "buy", own: true }, 500), true);
  assert.equal(clearsMinimum({ usd: null, side: "buy" }, 500), true, "an unmeasured trade is never counted as small");
  assert.equal(clearsMinimum({ usd: null, side: "buy" }, 0), true);
});

test("the viewer's own small trade shows when the feed names them by callsign instead of wallet", () => {
  const named = (callsign: string): PersonTrade => ({ id: callsign, address: null, profile: { callsign, avatarUrl: null }, timestampMs: 1, side: "buy", usd: 1, labels: [] });
  const { shown } = filterPersonTrades([named("kai"), named("maralin")], 10, new Set([ME]), "kai");
  assert.deepEqual(shown.map(row => row.id), ["kai"]);
});

test("the filter says whether it hid a trade, and whether it kept one of unknown size", () => {
  const mine = trade(1, "buy", { address: ME.toUpperCase().replace("0X", "0x") });
  const dev = trade(2, "sell", { labels: ["deployer"] });
  const { shown, hidden, unsized } = filterPersonTrades([trade(5), trade(20), mine, dev, trade(null)], 10, new Set([ME]));
  assert.deepEqual(shown.map(row => row.usd), [20, 1, 2, null]);
  assert.deepEqual([hidden, unsized], [true, true]);
  const always = [trade(null, "buy", { address: ME }), trade(null, "sell", { labels: ["deployer"] })];
  assert.equal(filterPersonTrades(always, 10, new Set([ME])).unsized, false, "these two show at any size");
  assert.equal(filterPersonTrades([trade(5)], 0, new Set([ME])).hidden, false, "All hides nothing");
});

test("the note says what the marks leave out at every size, and nothing when they leave out nothing", () => {
  const all = { hidden: false, unsized: false };
  assert.equal(marksNote(all, 10, null), null);
  assert.deepEqual(marksNote({ ...all, hidden: true }, 10, null), { text: "Markers under $10 hidden", short: null, under: 10 });
  assert.deepEqual(marksNote(all, 50, "Dec 3"), { text: "Markers for trades of $50 or more since Dec 3", short: "Since Dec 3", under: 50 });
  assert.deepEqual(marksNote(all, 0, "09:12"), { text: "Markers since 09:12", short: "Since 09:12", under: null });
  assert.equal(marksNote({ ...all, unsized: true }, 50, "Dec 3")?.text, "Markers for trades of $50 or more, or of unknown size, since Dec 3");
  assert.equal(marksNote({ ...all, unsized: true }, 0, "Dec 3")?.text, "Markers since Dec 3");
});

// 2 SUI (9 decimals) for 1,000 coins (6 decimals): 0.002 SUI a coin. At $3 a SUI and 1B coins circulating, a $6M cap.
const units: MarkerUnits = { quoteSymbol: "SUI", quoteType: "0x2::sui::SUI", quoteDecimals: 9, memeDecimals: 6, tradeUsd: "3", circulating: 1_000_000_000 };
const QUOTE = 2_000_000_000n, MEME = 1_000_000_000n;

test("a fill's card figures come from its own atoms, and any figure the inputs cannot give is missing", () => {
  const figures = tradeFigures(QUOTE, MEME, null, units);
  assert.equal(figures.usd, 6);
  assert.deepEqual(figures.quote, { amount: "2", symbol: "SUI", coinType: "0x2::sui::SUI" });
  assert.match(figures.cap ?? "", /^\$6(\.0+)?M$/);
  const executed = tradeFigures(QUOTE, MEME, 5.5, units);
  assert.deepEqual([executed.usd, executed.cap], [5.5, "$5.5M"], "the tape's execution dollars win, for the size and the cap");
  assert.deepEqual(tradeFigures(QUOTE, MEME, null, { ...units, tradeUsd: null, circulating: null }), { usd: null, quote: figures.quote, cap: null });
  assert.deepEqual(tradeFigures(null, null, null, units), { usd: null, quote: null, cap: null });
});

test("a group mark takes the wallet only of the tape row with the same time, atoms and side", () => {
  const level: TradeLevel = { side: "buy", count: 2, value: 1, label: "1", group: "Smart Money", marks: [
    { timestampMs: 5, value: 1, quote: QUOTE, meme: MEME },
    { timestampMs: 6, value: 1, quote: QUOTE, meme: MEME },
  ] };
  const row = (timestampMs: number, kind: string, quote = QUOTE) =>
    ({ timestampMs, kind, actor: A, amounts: { quote, meme: MEME } }) as unknown as ActivityRow;
  const [matched] = attachTraders([level], [row(5, "curve_buy"), row(6, "curve_sell"), row(6, "curve_buy", 1n)]);
  assert.deepEqual(matched!.marks!.map(mark => mark.trader), [A, undefined], "a sell or other amount at the same time is another fill");
  assert.deepEqual(attachTraders([level], []), [level]);
});

test("the size filter thins group markers, keeps their average, and gives each shown mark its figures", () => {
  const level: TradeLevel = { side: "buy", count: 2, value: 1, label: "1", group: "Smart Money", marks: [
    { timestampMs: 5, value: 1, quote: QUOTE, meme: MEME },
    { timestampMs: 6, value: 1, quote: QUOTE / 10n, meme: MEME },
  ] };
  const { levels, hidden } = sizedLevels([level], 1, units);
  assert.equal(levels[0]!.value, 1);
  assert.deepEqual(levels[0]!.marks!.map(mark => mark.detail?.usd), [6]);
  assert.equal(hidden, true, "$0.60 is under $1");
  assert.equal(sizedLevels([level], 0, units).hidden, false);
});
