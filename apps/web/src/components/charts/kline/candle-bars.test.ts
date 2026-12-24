import assert from "node:assert/strict";
import test from "node:test";
import { dollarBars, dollarHigh, provenHigh, tradedHigh, type Bar } from "./candle-bars.ts";
import { barChanges, barTone, foldTrades } from "./kline-model.ts";

/** One bar of several trades, with the dollars per quote coin its volume gives. */
function priced(timestamp: number, close: number, rate?: number, open = close): Bar {
  return { timestamp, open, high: Math.max(open, close), low: Math.min(open, close), close, volume: 1, ...(rate && { rate, trades: 5 }) };
}

test("each bar is worth what the quote coin was worth then, and the newest what it is worth now", () => {
  // The coin rose 4% in SUI while SUI rose from $0.50 to $0.60: every bar is up in dollars.
  const history = [priced(0, 1, .5), priced(1, .98, .55, 1), priced(2, 1.04, .58, .98)];
  const drawn = dollarBars(history, .6, 1);
  assert.deepEqual(drawn.map(({ close }) => Number(close.toFixed(4))), [.5, .539, .624]);
  assert.deepEqual(drawn.slice(1).map(({ open }, index) => open === drawn[index]!.close), [true, true], "a bar opens where the last one closed, in dollars");
  assert.deepEqual(drawn.map(barTone), ["flat", "up", "up"]);
  // A tick of the quote coin moves the newest bar only.
  const ticked = dollarBars(history, .61, 1);
  assert.deepEqual(barChanges(drawn, ticked), { kind: "update", bars: [ticked[2]], kept: ticked });
  // A market cap counts the coins in circulation; without them every bar uses the rate now.
  assert.equal(dollarBars(history, 600, 1000)[0]!.close, 500);
  assert.equal(dollarBars(history, 600, null)[0]!.close, 600);
});

test("a bar whose trades partly had no dollar price takes the last whole rate", () => {
  const rates = (...bars: Bar[]) => dollarBars([...bars, priced(99, 1)], 9, 1).slice(0, -1).map(({ close }) => close);
  assert.deepEqual(rates(priced(0, 1), priced(1, 1, .2), priced(2, 1, .5)), [.5, .5, .5], "history before the first dollar price");
  assert.deepEqual(rates(priced(0, 1, .5), priced(1, 1, .3), priced(2, 1, .52)), [.5, .5, .52], "one bar counted short");
  assert.deepEqual(rates(priced(0, 1, 1), priced(1, 1, .8), priced(2, 1, 1)), [1, 1, 1], "a fifth of one bar's dollars missing");
  assert.deepEqual(rates(priced(0, 1, 1), { ...priced(1, 1, .8), trades: 1 }, priced(2, 1, 1)), [1, .8, 1], "one trade's dollars are never partly missing");
  assert.deepEqual([1, 1e-9].map((unit) => dollarHigh([priced(0, 1, unit), { ...priced(1, 1, .9 * unit), high: 10 }, priced(2, 1, unit)], true)! / unit).map((high) => Number(high.toFixed(6))), [9, 9], "a tenth under is whole in any unit");
  assert.deepEqual(rates(priced(0, 1, 9), { ...priced(1, 1), volume: 0 }, priced(2, 1, 6)), [9, 9, 6], "a real fall across a quiet stretch");
  assert.deepEqual(rates(priced(0, 1, 8.5), priced(1, 1), priced(2, 1, 8.8)), [8.5, 8.5, 8.8], "whole rates each side of a bar without one");
  assert.deepEqual(rates(priced(0, 1), priced(1, 1)), [9, 9], "no dollar price at all");
});

test("live trades without a dollar price never move a closed bar", () => {
  const history = [priced(0, 1, .5), priced(1, 1.1, .52, 1)];
  const first = dollarBars([...history, priced(2, 1.2, undefined, 1.1)], .55, 1);
  const second = dollarBars([...history, priced(2, 1.2, undefined, 1.1), priced(3, 1.3, undefined, 1.2)], .55, 1);
  assert.equal(barChanges(first, second).kind, "update", "a new bar joins without a redraw");
  const ticked = dollarBars([...history, priced(2, 1.2, undefined, 1.1), priced(3, 1.3, undefined, 1.2)], .56, 1);
  assert.deepEqual(barChanges(second, ticked), { kind: "update", bars: [ticked[3]], kept: ticked });
});

test("a high the bar only inherited from its open is worth what the open was", () => {
  const [, fell] = dollarBars([priced(0, 10, 1), priced(1, 7, 1.2, 10), priced(2, 7, 1.2)], 1.2, 1);
  assert.deepEqual([fell!.open, fell!.high, fell!.low].map((value) => Number(value.toFixed(4))), [10, 10, 8.4]);
  const [, traded] = dollarBars([priced(0, 10, 1), { ...priced(1, 7, 1.2, 10), high: 11 }, priced(2, 7, 1.2)], 1.2, 1);
  assert.equal(Number(traded!.high.toFixed(4)), 13.2, "a high that traded counts at its own time's rate");
});

test("a tick of the quote coin moves where the newest bar closes, not the high it traded at", () => {
  const [, bar] = dollarBars([priced(0, 8, 1), { ...priced(1, 7, 1), high: 10 }], 1.2, 1);
  assert.deepEqual([bar!.high, Number(bar!.close.toFixed(4))], [10, 8.4]);
});

test("the newest bar with a trade's dollars missing draws no false low", () => {
  const partly = (rate: number) => ({ ...priced(1, 9, rate, 10), volume: 2 });
  assert.equal(dollarBars([priced(0, 10, 1), partly(.5)], 1, 1)[1]!.low, 9);
  assert.equal(dollarBars([partly(.5)], 1, 1)[0]!.low, 9, "with no bar before it");
  assert.equal(dollarBars([priced(0, 10, 1), { ...partly(.8), low: 5 }], .8, 1)[1]!.low, 4, "a real fall in the quote coin");
});

test("a live trade keeps the rate it arrived with once its bar closes", () => {
  const live = foldTrades([priced(0, 1, .5)], "1m", [{ timestampMs: 60_000, price: 2, volume: 1, rate: .6 }, { timestampMs: 60_001, price: 3, volume: 1, rate: .8 }, { timestampMs: 120_000, price: 3, volume: 1, rate: .8 }]);
  assert.equal(dollarBars(live, .9, 1)[1]!.close, 3 * .7);
});

test("quiet Live seconds stay flat at the price now, and rounding is no move", () => {
  const quiet = [priced(0, 1, 1.1), ...[1, 2].map((at) => ({ ...priced(at, 1), volume: 0 }))];
  assert.deepEqual(dollarBars(quiet, 1.2, 1).map(({ open, close }) => [open, close]), [[1.1, 1.2], [1.2, 1.2], [1.2, 1.2]]);
  assert.deepEqual(dollarBars([priced(0, 1, .3 / .1), priced(1, 1)], 3, 1).map(barTone), ["flat", "flat"]);
});

test("the dollar high counts each bar's trades at its own rate, never an open carried in from before", () => {
  assert.equal(dollarHigh([priced(0, 3, 1), priced(1, 2, 4), priced(2, 1, 4)], true), 8, "the best day in dollars, not in the quote coin");
  assert.equal(dollarHigh([priced(0, 10, 1), priced(1, 7, 1.2, 10)], true), 10);
  assert.equal(dollarHigh([priced(0, 5, 1, 10)], true), 10, "a coin that opened at its high");
  assert.equal(dollarHigh([priced(0, 5, 1, 10)], false), 5, "a range whose first bar opens at a close from before it");
  assert.equal(dollarHigh([{ ...priced(0, 10), volume: 0 }, priced(1, 7, 1.2, 10)], false), 7 * 1.2, "a close carried into a quiet range");
  assert.equal(dollarHigh([priced(0, 3)], true), null, "no dollar price in any day");
});

test("the high on screen is a trade's or the price now, never a quiet bar repriced since", () => {
  const live = dollarBars([{ ...priced(0, 10), volume: 0 }, priced(1, 7, 1.2, 10)], 1.2, 1);
  assert.equal(tradedHigh(live, true), 7 * 1.2, "a close carried into Live from before the quote coin rose");
  assert.equal(tradedHigh(dollarBars([priced(0, 9, 1, 12), priced(1, 9, 1)], 1, 1), true), 12, "Live's first second opened at a trade");
  assert.equal(tradedHigh(dollarBars([priced(0, 7, 1)], 1.5, 1), true), 10.5, "the price now, above every trade");
  assert.equal(tradedHigh([{ ...priced(0, 10), volume: 0 }], true), 0, "nothing traded");
  assert.equal(provenHigh(dollarBars([priced(0, 12, 1), priced(1, 7, 1)], 1, 1), true, false), 7, "days: the last trade, not a high at an average rate");
});
