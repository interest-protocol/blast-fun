import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "#web/test/fixtures/social/test-dom.ts";

// The chart library reads the window as it loads.
installTestDom();
const { band, dailyVwap, measureFigures, spanText, vwapRuns } = await import("./drawing-studies.ts");

const HOUR = 3_600_000, DAY = 24 * HOUR;
const bar = (timestamp: number, price: number, volume = 1) => ({ timestamp, open: price, high: price, low: price, close: price, volume });

test("the VWAP is what a day's buyers paid per coin, starts again at 00:00 UTC and is one line across days", () => {
  // 10 quote coins at 1 and 10 at 2 bought 15 coins.
  const bars = [bar(DAY, 1, 10), bar(DAY + HOUR, 2, 10), bar(DAY + 2 * HOUR, 2, 0), bar(DAY + 3 * HOUR, 2, 0), bar(2 * DAY, 5, 1)];
  assert.deepEqual(dailyVwap(bars, 0), [{ vwap: 1 }, { vwap: 20 / 15 }, { vwap: 20 / 15 }, { vwap: 20 / 15 }, { vwap: 5 }]);
  assert.deepEqual(dailyVwap(bars, 2), [{}, {}, {}, {}, { vwap: 5 }], "a day whose first candles are not here has none");
  assert.deepEqual(dailyVwap(bars, Infinity), [{}, {}, {}, {}, {}]);
  // One coin each at 1 SUI, while SUI went from $2 to $4: $10 bought three.
  assert.deepEqual(dailyVwap([2, 4, 4].map((usd, index) => ({ ...bar(DAY + index * HOUR, usd), turnover: usd })), 0).at(-1), { vwap: 10 / 3 });
  // Opened at the close before it, 100 coins at 1: the read's own count, not one guessed from a high nobody paid.
  assert.deepEqual(dailyVwap([{ ...bar(DAY, 1, 100), open: 10, high: 10, bought: 100 }], 0), [{ vwap: 1 }]);
  assert.deepEqual(dailyVwap([bar(DAY, 1, 0)], 0), [{}], "no trade, no average");
  const runs = (from: number, to: number) => vwapRuns(dailyVwap(bars, 0), from, to).map((run) => run.map(({ index }) => index));
  assert.deepEqual(runs(-1, 9), [[0, 1, 2, 3, 4]], "no gap at midnight");
  assert.deepEqual(vwapRuns([{ vwap: 1 }, {}, { vwap: 2 }], 0, 3).map((run) => run.map(({ index }) => index)), [[0], [2]], "a gap only where a candle has no average");
  for (let index = 0; index < bars.length; index++) assert.deepEqual(runs(index, index + 1), [[index]], "zoomed in to one candle, its day still shows");
});

test("a measure's time takes its two largest units", () => {
  assert.equal(spanText(40_000), "40s");
  assert.equal(spanText(-3 * HOUR - 15 * 60_000), "3h 15m");
  assert.equal(spanText(2 * DAY + 4 * HOUR + 60_000), "2d 4h");
  assert.equal(spanText(2 * DAY + 60_000), "2d");
  assert.equal(spanText(0), "0m");
});

test("the pointer takes hold of a line from a few px on either side", () => {
  assert.deepEqual(band({ x: 0, y: 10 }, { x: 100, y: 10 }).map(({ y }) => y), [4, 4, 16, 16]);
  assert.deepEqual(band({ x: 10, y: 0 }, { x: 10, y: 100 }).map(({ x }) => x), [16, 16, 4, 4]);
});

test("a measure is held by its edges and label, leaves the plot with its box, and is only looked at on a phone", () => {
  const paint = { up: "g", down: "r", ink: "i", card: "c", upFill: "g", downFill: "r" };
  const at = (x: number, lock = false, y = 0) => measureFigures({ id: "m", lock, extendData: paint, points: [{ timestamp: DAY, value: 1 }, { timestamp: DAY + HOUR, value: 2 }] }, [{ x, y: y + 200 }, { x: x + 100, y: y + 100 }], { width: 800, height: 400 }, "f");
  const taken = at(300).filter(({ type }) => type !== "blastDrawFill").map(({ type }) => type);
  assert.deepEqual(taken, ["polygon", "polygon", "polygon", "polygon", "text"]);
  assert.deepEqual(at(-150), []);
  assert.deepEqual(at(850), []);
  assert.deepEqual(at(300, false, -210), [], "over the plot");
  assert.deepEqual(at(300, false, 310), [], "under it");
  assert.notDeepEqual(at(-50), []);
  assert.ok(at(300, true).every(({ ignoreEvent }) => ignoreEvent));
});
