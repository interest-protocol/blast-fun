import assert from "node:assert/strict";
import test from "node:test";
import { atPeaks, barReader, dollarBars, dollarHighs, dollarPeak, joinBars, keepClosings, provenHigh, tradedHigh, withClosings, type Bar, type KeptClosings } from "./candle-bars.ts";
import { barChanges, barTone, liveBars, foldTrades } from "./kline-model.ts";
import { joinInterval } from "#web/components/launchpad/chart/chart-history.ts";
import { applyChartFrame, candlesFromTrades } from "#web/components/launchpad/chart/chart-live-model.ts";

const HOUR = 3_600_000;

type Interval = Parameters<typeof withClosings>[2]["interval"];

/** A chart through one visit, as it draws the bars each time: `running` is when the bucket now open started. */
function visit(interval: Interval, coins: number | null = 1) {
  let kept: KeptClosings = new Map();
  return (bars: readonly Bar[], now: number, running = bars.at(-1)!.timestamp) => {
    const known = withClosings(bars, kept, { trades: [], interval, quoteDecimals: 9, now: now / (coins ?? 1), running });
    kept = keepClosings(kept, known);
    return dollarBars(known, now, coins);
  };
}

/** Each bar's colour as the chart picks it, with the close before it. */
const tones = (bars: readonly Bar[]) => bars.map((bar, index) => barTone(bar, bars[index - 1]?.close));

/** The bars side by side, the newest still open. */
function openBars(bars: readonly Bar[], now: number, coins: number | null = 1) {
  return visit("1s", coins)(bars, now);
}

/** One bar of several trades, with the dollars per quote coin its volume gives. */
function priced(timestamp: number, close: number, rate?: number, open = close): Bar {
  return { timestamp, open, high: Math.max(open, close), low: Math.min(open, close), close, volume: 1, ...(rate && { rate, trades: 5 }) };
}

test("of a second with trades that were never here only the close is known, on its own, joined and in dollars", () => {
  const unseen: Bar = { timestamp: 0, open: 3, high: 3, low: 3, close: 3, volume: 0, closing: 2, unseen: true };
  const joined = joinBars(priced(0, 5, 2), unseen);
  assert.deepEqual(joined, unseen);
  assert.deepEqual(liveBars([priced(-1_000, 2), unseen])[1], unseen, "nor does it open at the close before it");
  assert.deepEqual(openBars([joined], 2), [{ timestamp: 0, open: 6, high: 6, low: 6, close: 6, volume: 0, unseen: true }]);
});

test("each bar is worth what the quote coin was worth then, the newest too", () => {
  // The coin rose 4% in SUI while SUI rose from $0.50 to $0.60: every bar is up in dollars.
  const history = [priced(0, 1, .5), priced(1, .98, .55, 1), priced(2, 1.04, .58, .98)];
  const drawn = openBars(history, .6);
  assert.deepEqual(drawn.map(({ close }) => Number(close.toFixed(4))), [.5, .539, .6032]);
  assert.deepEqual(drawn.slice(1).map(({ open }, index) => open === drawn[index]!.close), [true, true], "a bar opens where the last one closed, in dollars");
  assert.deepEqual(tones(drawn), ["flat", "up", "up"]);
  // A tick of the quote coin is on the price tag, and moves no bar.
  assert.deepEqual(openBars(history, .61), drawn);
  // A market cap counts the coins in circulation; without them every bar uses the rate now.
  assert.equal(openBars(history, 600, 1000)[0]!.close, 500);
  assert.equal(openBars(history, 600, null)[0]!.close, 600);
});

test("a bar whose trades partly had no dollar price takes the last whole rate", () => {
  const rates = (...bars: Bar[]) => openBars([...bars, priced(99, 1)], 9).slice(0, -1).map(({ close }) => close);
  assert.deepEqual(rates(priced(0, 1), priced(1, 1, .2), priced(2, 1, .5)), [.5, .5, .5], "history before the first dollar price");
  assert.deepEqual(rates(priced(0, 1, .5), priced(1, 1, .3), priced(2, 1, .52)), [.5, .5, .52], "one bar counted short");
  assert.deepEqual(rates(priced(0, 1, 1), priced(1, 1, .8), priced(2, 1, 1)), [1, 1, 1], "a fifth of one bar's dollars missing");
  assert.deepEqual(rates(priced(0, 1, 1), { ...priced(1, 1, .8), trades: 1 }, priced(2, 1, 1)), [1, .8, 1], "one trade's dollars are never partly missing");
  assert.deepEqual([1, 1e-9].map((unit) => dollarPeak([priced(0, 1, unit), { ...priced(1, 1, .9 * unit), high: 10 }, priced(2, 1, unit)], true)!.usd / unit).map((high) => Number(high.toFixed(6))), [9, 9], "a tenth under is whole in any unit");
  assert.deepEqual(rates(priced(0, 1, 9), { ...priced(1, 1), volume: 0 }, priced(2, 1, 6)), [9, 9, 6], "a real fall across a quiet stretch");
  assert.deepEqual(rates(priced(0, 1, 8.5), priced(1, 1), priced(2, 1, 8.8)), [8.5, 8.5, 8.8], "whole rates each side of a bar without one");
  assert.deepEqual(rates(priced(0, 1), priced(1, 1)), [9, 9], "no dollar price at all");
});

test("live trades without a dollar price never move a closed bar", () => {
  const history = [priced(0, 1, .5), priced(1, 1.1, .52, 1)];
  const first = openBars([...history, priced(2, 1.2, undefined, 1.1)], .55);
  const second = openBars([...history, priced(2, 1.2, undefined, 1.1), priced(3, 1.3, undefined, 1.2)], .55);
  assert.equal(barChanges(first, second).kind, "update", "a new bar joins without a redraw");
  const ticked = openBars([...history, priced(2, 1.2, undefined, 1.1), priced(3, 1.3, undefined, 1.2)], .56);
  assert.deepEqual(barChanges(second, ticked), { kind: "update", bars: [ticked[3]], kept: ticked });
});

test("a buy whose dollars are not known yet closes at today's rate after quiet days, from the last candle's close", () => {
  const history = [priced(0, 6_000, 1.11), priced(100 * HOUR, 6_020, undefined, 6_000)];
  const draw = visit("1h");
  const values = (bars: readonly Bar[]) => bars.map(({ open, close }) => [open, close].map(Math.round));
  const drawn = [[6_660, 6_660], [6_660, 6_020]];
  assert.deepEqual(values(draw(history, 1)), drawn);
  assert.equal(barTone(draw(history, 1)[1]!), "down");
  assert.deepEqual(values(draw(history, 1.2)), drawn, "a tick of the quote coin");
  assert.deepEqual(values(draw(history, 1.2, 101 * HOUR)), drawn, "its hour ended");
  assert.deepEqual(values(draw([...history, priced(200 * HOUR, 6_020, 1.2)], 1.2)).slice(0, 2), drawn, "the next buy came");
});

test("a high the bar only inherited from its open is worth what the open was", () => {
  const [, fell] = openBars([priced(0, 10, 1), priced(1, 7, 1.2, 10), priced(2, 7, 1.2)], 1.2);
  assert.deepEqual([fell!.open, fell!.high, fell!.low].map((value) => Number(value.toFixed(4))), [10, 10, 8.4]);
  const [, traded] = openBars([priced(0, 10, 1), { ...priced(1, 7, 1.2, 10), high: 11 }, priced(2, 7, 1.2)], 1.2);
  assert.equal(Number(traded!.high.toFixed(4)), 13.2, "a high that traded counts at its own time's rate");
});

test("the newest bar closes at the dollars of its last trade, not at what the quote coin is worth now", () => {
  // SUI rose from $0.90 to $1.10 through a busy day, $1 on average. The last trade paid $1.10.
  const busy = { ...priced(1, 7, 1, 8), high: 10, low: 6, closing: 1.1 };
  const before = priced(0, 8, .9);
  const draw = visit("1d");
  const drawn = draw([before, busy], 1.1)[1]!;
  assert.deepEqual([drawn.high, Number(drawn.close.toFixed(4))], [10, 7.7], "as the price tag while it trades");
  assert.deepEqual(draw([before, busy], 1.4)[1], drawn, "then the quote coin moves alone");
  // The day ends, the server's own candle takes its place, and somebody trades again: no trade of that day, so no move.
  const stored = { ...busy, closing: undefined };
  assert.deepEqual(draw([before, busy], 1.4, 2)[1], drawn, "its day ended");
  assert.deepEqual(draw([before, stored], 1.4, 2)[1], drawn, "the server's candle");
  const next = draw([before, stored, priced(2, 7, 1.4)], 1.4);
  assert.deepEqual(next.slice(1).map(({ open, close }) => [open, close].map((value) => Number(value.toFixed(4)))), [[7.2, 7.7], [7.7, 9.8]], "the next day's trade");
  assert.equal(draw([before, { ...stored, close: 6.5 }], 1.4, 2)[1]!.close, 6.5, "a trade this visit missed");
  assert.equal(visit("1d")([before, stored], 1.4, 2)[1]!.close, 7, "after a reload it has its own average, as every older one");
});

test("a second trade at the same price closes the candle at its own dollars, not at the first one's", () => {
  const first = { ...priced(0, 7, 1), closing: 1 };
  const draw = visit("1d");
  assert.equal(draw([first], 1)[0]!.close, 7);
  // SUI is up 5% when the next trade comes, at the same price in SUI.
  const second = { ...first, volume: 2, rate: 1.025, trades: 2, closing: 1.05 };
  assert.equal(draw([second], 1.05)[0]!.close, 7 * 1.05);
  const stored = { ...second, closing: undefined };
  assert.equal(draw([stored], 1.4, 1)[0]!.close, 7 * 1.05, "and is what the visit keeps");
});

test("one buy on Monday stays as it was while the quote coin moves, before and after its day and week end", () => {
  for (const interval of ["1d", "1w"] as const) for (const buys of [1, 5]) {
    const buy = { ...priced(0, 6_000, 1.11), trades: buys };
    for (const now of [1.11, 1, .6, 2]) for (const running of [0, 999 * HOUR]) {
      const [bar] = visit(interval)([buy], now, running);
      assert.deepEqual([bar!.open, bar!.high, bar!.low, bar!.close].map(Math.round), [6_660, 6_660, 6_660, 6_660], `${interval}, ${buys} buys, $${now}`);
      assert.equal(barTone(bar!), "flat");
    }
  }
});

test("the newest bar with a trade's dollars missing draws no false low", () => {
  const partly = (rate: number) => ({ ...priced(1, 9, rate, 10), volume: 2 });
  assert.equal(openBars([priced(0, 10, 1), partly(.5)], 1)[1]!.low, 9);
  assert.equal(openBars([{ ...partly(.5), closing: 1 }], 2)[0]!.low, 9, "with no bar before it, its last trade says so");
  assert.equal(openBars([partly(.5)], 1)[0]!.low, 4.5, "nothing says so: today's rate can be another day's");
  assert.equal(openBars([priced(0, 10, 1), { ...partly(.8), low: 5 }], .8)[1]!.low, 4, "a real fall in the quote coin");
});

test("a bar without a dollar price of its own takes its last trade's", () => {
  const stored = { ...priced(400 * HOUR, 1.1, undefined, 1), closing: .9 };
  const [, bar] = dollarBars([priced(0, 1, 1.11), stored], .8, 1);
  assert.deepEqual([bar!.open, bar!.close].map((value) => Number(value.toFixed(4))), [1.11, .99], "a graduated presale's candle, once somebody trades");
});

test("a live trade keeps the rate it arrived with once its bar closes", () => {
  const live = foldTrades([priced(0, 1, .5)], "1m", [{ timestampMs: 60_000, price: 2, volume: 1, rate: .6 }, { timestampMs: 60_001, price: 3, volume: 1, rate: .8 }, { timestampMs: 120_000, price: 3, volume: 1, rate: .8 }]);
  assert.equal(openBars(live, .9)[1]!.close, 3 * .8);
});

test("a finished candle keeps the dollars it traded at, and the next opens there however long nobody trades", () => {
  // MUD, 25 Dec: one buy of 2 SUI at $6.66K, then nobody for days while SUI fell. The quiet candles draw no fall.
  const buy = priced(0, 6_000, 1.11);
  const drawn = (bars: readonly Bar[], hoursLater: number) => visit("1h")(bars, 1, hoursLater * HOUR)
    .map((bar) => [Math.round(bar.open), Math.round(bar.close), barTone(bar)]);
  assert.deepEqual(drawn([buy], 100), [[6_660, 6_660, "flat"]]);
  assert.deepEqual(drawn([buy], 0), [[6_660, 6_660, "flat"]], "its own hour too, still open");
  const next = priced(100 * HOUR, 6_020, 1, 6_000);
  assert.deepEqual(drawn([buy, next], 100), [[6_660, 6_660, "flat"], [6_660, 6_020, "down"]], "one line, no gap");
  assert.deepEqual(visit("1h")([buy, next], 1)[1]!.traded, { high: 6_020, low: 6_020 }, "and nobody paid $6.66K then");
  assert.deepEqual(drawn([buy, { ...next, timestamp: HOUR }], 100), [[6_660, 6_660, "flat"], [6_660, 6_020, "down"]], "side by side, a candle still opens where the last one closed");
});

test("Live keeps a quiet trade at its actual dollar rate until another trade lands", () => {
  const quiet = liveBars([priced(0, 1, 1.1)]);
  const live = (now: number) => dollarBars(quiet, now, 1);
  assert.deepEqual(live(1.2).map(({ open, close }) => [open, close]), [[1.1, 1.1]]);
  assert.deepEqual(live(1.2), live(1));
  const busy = liveBars([{ ...priced(0, 1, 1.1), closing: 1.2 }]);
  assert.deepEqual(dollarBars(busy, 1, 1).map(({ close }) => close), [1.2], "the last of that second's trades");
  const traded = liveBars([...quiet, priced(4_000, 1, 1)]);
  assert.deepEqual(dollarBars(traded, 1, 1).map(({ open, close }) => [open, close]), [[1.1, 1.1], [1.1, 1]], "the new rate applies only to the new trade");
  const unpriced = liveBars([{ ...priced(0, 1), volume: 0 }]);
  assert.deepEqual(dollarBars(unpriced, 1.2, 1).map(({ close }) => close), [1.2], "no trade in reach to say what it was worth");
});

test("a coin paid in dollars is drawn as it traded, quiet days or not", () => {
  const paid = [{ ...priced(0, 5, 1), high: 6, low: 4 }, { ...priced(HOUR, 7, 1, 5), high: 8 }, { ...priced(200 * HOUR, 6, 1, 7), low: 5 }];
  const values = (bars: readonly Bar[]) => bars.map(({ open, high, low, close }) => [open, high, low, close]);
  for (const running of [200, 900]) assert.deepEqual(values(visit("1h")(paid, 1, running * HOUR)), values(paid));
});

test("rounding is no move", () => {
  assert.deepEqual(tones(openBars([priced(0, 1, .3 / .1), priced(1, 1)], 3)), ["flat", "flat"]);
});

test("the dollar high counts each bar's trades at its own rate, never an open carried in from before", () => {
  const dollarHigh = (...from: Parameters<typeof dollarPeak>) => dollarPeak(...from)?.usd;
  assert.deepEqual(dollarPeak([priced(0, 3, 1), priced(1, 2, 4), priced(2, 1, 4)], true), { usd: 8, at: 1 }, "the best day in dollars, not in the quote coin");
  assert.equal(dollarHigh([priced(0, 10, 1), priced(1, 7, 1.2, 10)], true), 10);
  assert.equal(dollarHigh([priced(0, 5, 1, 10)], true), 10, "a coin that opened at its high");
  assert.equal(dollarHigh([priced(0, 5, 1, 10)], false), 5, "a range whose first bar opens at a close from before it");
  assert.equal(dollarHigh([{ ...priced(0, 10), volume: 0 }, priced(1, 7, 1.2, 10)], false), 7 * 1.2, "a close carried into a quiet range");
  assert.equal(dollarPeak([priced(0, 3)], true), null, "no dollar price in any day");
});

test("a day's candle tops out at the dollar high the line is drawn at, and no candle stands over it", () => {
  const DAY = 24 * HOUR;
  const day = (index: number, open: number, close: number, high: number) => ({ ...priced(index * DAY, close, 1, open), high });
  // At the day's average rate the best trade reads 6.90, though it was paid 7.21; another day reads over both.
  const days = [day(1, 5, 6, 6.9), day(2, 6, 4, 7.5), day(3, 4, 3, 4)];
  const highs = (...from: Parameters<typeof atPeaks>) => atPeaks(...from).map(({ high }) => high);
  const peak = { usd: 7.21, at: DAY + 5 * HOUR };
  assert.deepEqual(highs(days, "1d", [peak]), [7.21, 7.21, 4]);
  assert.deepEqual(highs([day(1, 5, 6, 8), day(2, 6, 9, 9.5)], "1d", [{ usd: 7, at: DAY }]), [7, 9], "never under its own body");
  assert.equal(atPeaks(days, "1d", [peak])[2], days[2], "a candle that stays the same is the same bar");
  assert.deepEqual(highs(days, "1d", [{ usd: 7.21 }]), [6.9, 7.21, 4], "an hour nobody could read names no candle");
  assert.equal(atPeaks(days, "1h", [peak]), days, "an hour's candle says its own high");
  assert.equal(atPeaks(days, "1d", []), days);
  // Live trades raise the high on day 3, and again on day 4: only the candle still running follows each.
  const third = { usd: 7.4, at: 3 * DAY + HOUR }, fourth = { usd: 8, at: 4 * DAY + HOUR };
  const longer = [...days, day(4, 3, 5, 5)];
  assert.deepEqual(highs(days, "1d", [peak, third]), [7.21, 7.21, 7.4]);
  assert.deepEqual(highs(longer, "1d", [peak, third]), [7.21, 7.21, 7.4, 5]);
  assert.deepEqual(highs(longer, "1d", [peak, third, fourth]), [7.21, 7.21, 7.4, 8]);
  // A redrawn older bar reloads the whole chart: the high of a coin paid in dollars differs from its candle's in the last digits only.
  const [top] = dollarBars([{ ...priced(0, 5, 1), high: 6, low: 4 }], 1, 1);
  for (const usd of [6 * (1 - 1e-15), 6 * (1 + 1e-15)]) assert.equal(atPeaks([top!], "1d", [{ usd, at: 0 }])[0], top);
});

test("the high on screen is a trade's or the price now, never a quiet bar repriced since", () => {
  const live = openBars([{ ...priced(0, 10), volume: 0 }, priced(1, 7, 1.2, 10)], 1.2);
  assert.equal(tradedHigh(live, true), 7 * 1.2, "a close carried into Live from before the quote coin rose");
  const reopened = dollarBars([priced(0, 10, 1), priced(100 * HOUR, 7, 1.2, 10)], 1.2, 1);
  assert.deepEqual([reopened[1]!.open, tradedHigh(reopened, true)], [10, 10], "an open after quiet days is the close before them");
  assert.equal(tradedHigh(openBars([priced(0, 9, 1, 12), priced(1, 9, 1)], 1), true), 12, "Live's first second opened at a trade");
  assert.equal(provenHigh([priced(0, 7)], true, true, 10.5), 10.5, "the price now, above every trade");
  assert.equal(provenHigh([priced(0, 12), priced(1, 7)], true, true, 7), 12, "a trade above the price now");
  assert.equal(tradedHigh([{ ...priced(0, 10), volume: 0 }], true), 0, "nothing traded");
  assert.equal(provenHigh([priced(0, 12), priced(1, 7)], true, false, 7), 7, "days: the price now, not a high at an average rate");
});

test("a trade at the last close's own price is a high in the dollars it paid, not in those of the candle before", () => {
  const trade = (at: number, price: string, volumeUsd: string) => ({ cursor: `${at}:0:0:0`, checkpoint: at, timestampMs: at * 1_000, kind: "swap", side: "buy", price, quoteAmount: 1_000_000_000n, memeAmount: 1n, volumeUsd });
  const candles = candlesFromTrades([trade(1, "10", "2"), trade(9, "10", "1"), trade(9, "8", "1")] as never);
  const read = barReader(9, 9)([{ source: "venue", page: { interval: "1s", candles } }] as never);
  const [, bar] = dollarBars(read, 1, 1);
  assert.deepEqual([bar!.open, bar!.high, bar!.close, bar!.traded], [20, 20, 8, { high: 10, low: 8 }]);
  assert.equal(tradedHigh([bar!], false), 10);
});

test("a correction of what a candle's trades reached is drawn", () => {
  const bar: Bar = { timestamp: 0, open: 10, high: 10, low: 6, close: 8, volume: 1, traded: { high: 8, low: 6 } };
  const change = barChanges([bar], [{ ...bar, traded: { high: 9, low: 6 } }]);
  assert.deepEqual(change.kind === "update" && change.bars.map(({ traded }) => traded?.high), [9]);
});

/** Candles after a close of 10 while the quote coin was worth $1. Every later trade paid $2 for one. */
const swap = (at: number, price: string, volumeUsd = "2") => ({ cursor: `${at}:${price}:0:0`, checkpoint: at, timestampMs: at * 1_000, kind: "swap", side: "buy", price, quoteAmount: 1_000_000_000n, memeAmount: 1n, volumeUsd });

test("a stored candle does not say that its open was traded, and a live trade below it proves nothing", () => {
  const before = candlesFromTrades([swap(1, "10", "1")] as never);
  const stored = { ...before[0]!, bucketStart: 9_000, open: "10", high: "10", low: "7", close: "7", volumeQuote: 2_000_000_000n, volumeUsd: "4", trades: 2 };
  const provenance = { source: "blast-infra", network: "mainnet" } as const;
  const page = { poolKey: "cetus:0x1", source: "venue", venue: "cetus", interval: "1s", migration: null, candles: [...before, stored] } as const;
  const { candles } = applyChartFrame(page as never, { type: "trade", poolKey: page.poolKey, cursor: "9:9:0:0", provenance, trade: { ...swap(9, "6"), poolKey: page.poolKey } } as never, { interval: "1s", capped: false } as never);
  assert.deepEqual([candles[1]!.trades, (candles[1] as { traded?: object }).traded], [3, { high: "7", low: "6" }]);
  const [, bar] = dollarBars(barReader(9, 9)([{ source: "venue", page: { ...page, candles } }] as never), 1, 1);
  assert.equal(bar!.high, 14, "its last stored trade, not the $20 nobody is known to have paid");
});

test("a trade at the open's own price stays a high through longer candles, joined bars and the coin's high in dollars", () => {
  const candles = candlesFromTrades([swap(1, "10", "1"), swap(15, "10"), swap(16, "8")] as never);
  const drawn = (interval: "1s" | "15s", shown: typeof candles, as?: "15s") => barReader(9, 9, as)([{ source: "venue", page: { interval, candles: shown } }] as never);
  for (const bars of [drawn("15s", joinInterval(candles, "15s")), drawn("1s", candles, "15s")]) {
    assert.deepEqual(dollarBars(bars, 1, 1).map(({ high }) => high), [10, 20]);
    assert.deepEqual(dollarHighs(bars, true), [10, 20]);
  }
});

test("a candle opens at the dollars an unseen second closed at", () => {
  const unseen: Bar = { timestamp: 0, open: 10, high: 10, low: 10, close: 10, volume: 0, closing: 2, unseen: true };
  const [first, second] = openBars([unseen, { ...priced(1_000, 8, 1, 10), traded: { high: 8, low: 8 } }], 1);
  assert.deepEqual([first!.close, second!.open], [20, 20]);
});
