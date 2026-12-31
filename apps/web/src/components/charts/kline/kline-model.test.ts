import assert from "node:assert/strict";
import test from "node:test";
import type { DrawnSeries } from "#web/components/launchpad/chart/chart-geometry.ts";
import { heikinAshi, INSPECTED_BARS, axisWith, barChanges, barFit, initialBarEnd, barTone, shownTicks, capDecimals, priceMarks, steadyAxisRange, LIVE_AXIS_SHARE, ticksUnderTag, capLabels, capText, capTickLabels, fewerTicks, liveBars, foldTrade, foldTrades, klineBars, pricePrecision, priceParts, volumeText, chartDate, graduationLabelX, momentLabelX, ticksInside, plotHeightFor, paneGaps, floorBarHeight, type Bar } from "./kline-model.ts";
import { barReader, dollarBars, dollarPeak, provenHigh } from "./candle-bars.ts";

const MINUTE = 60_000;
const T0 = 1_795_188_300_000; // a 5-minute boundary

function series(source: "curve" | "venue", candles: ReadonlyArray<[number, string, string, string, string, bigint]>): DrawnSeries {
  return {
    source,
    page: {
      poolKey: `${source}:0x1`, source, venue: source === "curve" ? "blast" : "cetus", interval: "1m", migration: null,
      candles: candles.map(([bucketStart, open, high, low, close, volumeQuote]) => ({ bucketStart, open, high, low, close, volumeQuote, trades: volumeQuote > 0n ? 2 : 0 })),
    },
  };
}

const bar = (timestamp: number, open: number, high: number, low: number, close: number, volume = 1): Bar => ({ timestamp, open, high, low, close, volume });

/** The candles as drawn, without what each says of its own trades. */
const plain = (bars: readonly (Bar | null)[]) => bars.map((item) => {
  const rest: Partial<Record<keyof Bar, unknown>> = { ...item! };
  delete rest.traded;
  return rest;
});

test("a coin's bars are priced per whole token, in USD when the quote rate is known, and the migration bucket is one bar", () => {
  // SUI at 3.12 USDC is 0.00312 quote atoms per SUI atom (9 vs 6 decimals).
  const sui = klineBars([series("venue", [[T0, "0.003", "0.0033", "0.0029", "0.00312", 5_000_000n]])], 9, 6, "1");
  assert.deepEqual(sui, [{ ...bar(T0, 3, 3.3, 2.9, 3.12, 5), turnover: 5 }]);
  const joined = klineBars([
    series("curve", [[T0, "1", "2", "1", "2", 1_000_000_000n]]),
    series("venue", [[T0, "2", "4", "0.5", "3", 2_000_000_000n], [T0 + MINUTE, "3", "3", "3", "3", 0n]]),
  ], 9, 9, null);
  assert.deepEqual(joined, [bar(T0, 1, 4, 0.5, 3, 3), bar(T0 + MINUTE, 3, 3, 3, 3, 0)]);
});

for (const [interval, step] of [["15s", 15_000], ["30s", 30_000], ["30m", 1_800_000], ["12h", 43_200_000]] as const) {
  test(`${interval} history and incoming trades share the same boundaries, OHLC and volume`, () => {
    const start = Date.UTC(2026, 10, 26, 12);
    const source = series("venue", [
      [start, "1", "3", "1", "3", 2n],
      [start + step - 1_000, "3", "4", "0.5", "2", 3n],
      [start + step, "2", "5", "2", "5", 1n],
    ]);
    const history = klineBars([{ ...source, page: { ...source.page, interval: "1s" } }], 0, 0, null, interval);
    assert.deepEqual(history, [bar(start, 1, 4, .5, 2, 5), bar(start + step, 2, 5, 2, 5)]);
    assert.deepEqual(plain(foldTrades([bar(start, 1, 3, 1, 3, 2)], interval, [
      { timestampMs: start + step - 3, price: 4, volume: 1 },
      { timestampMs: start + step - 2, price: .5, volume: 1 },
      { timestampMs: start + step - 1, price: 2, volume: 1 },
      { timestampMs: start + step, price: 5, volume: 1 },
    ])), history);
  });
}

test("Live shows a quiet coin's last close from before the window as a flat bar at its start", () => {
  const quiet = { ...series("curve", []), carriedClose: { timestampMs: T0, price: "2" } };
  assert.deepEqual(klineBars([quiet], 9, 9, null), [bar(T0, 2, 2, 2, 2, 0)]);
  const traded = { ...series("curve", [[T0 + 5_000, "2", "3", "2", "3", 1_000_000_000n]]), carriedClose: { timestampMs: T0, price: "2" } };
  assert.deepEqual(klineBars([traded], 9, 9, null), [bar(T0, 2, 2, 2, 2, 0), bar(T0 + 5_000, 2, 3, 2, 3, 1)]);
});

test("precision keeps four significant digits of the smallest price, from dollars to 1e-12", () => {
  assert.equal(pricePrecision([]), 2);
  assert.equal(pricePrecision([bar(0, 3, 3, 3.12, 3)]), 3);
  assert.equal(pricePrecision([bar(0, 1, 1, 0.001234, 1)]), 6);
  assert.equal(pricePrecision([bar(0, 1, 1, 1.5e-12, 1)]), 15);
  assert.equal(pricePrecision([bar(0, 1, 1, 1e-20, 1)]), 16);
});

test("a market-cap axis reads whole dollars, short", () => {
  assert.equal(pricePrecision([bar(0, 84_200, 90_000, 80_000, 85_000)], 0), 0);
  assert.equal(capText(84_213), "84.2K");
  assert.equal(capText(1_250_000, 2), "1.25M");
  assert.equal(capText(512.7), "513");
  // A narrow range: two places would read 1.25M twice.
  assert.deepEqual(capTickLabels([1_250_000, 1_251_000, 1_252_000]), ["1.25M", "1.251M", "1.252M"]);
  assert.deepEqual(capTickLabels([80_000, 85_000, 90_000]), ["80K", "85K", "90K"]);
  // Under $1,000 the places still grow, so neighbouring ticks never read the same.
  assert.deepEqual(capTickLabels([512, 512.1, 512.2]), ["512", "512.1", "512.2"]);
  // A flat coin's ticks $0.20 apart near $1.25M: six short places cannot part them, so they read in full.
  assert.deepEqual(capTickLabels([1_250_000, 1_250_000.2, 1_250_000.4]), ["1,250,000", "1,250,000.2", "1,250,000.4"]);
  // A candle's readout: $1.25M to $1.251M is not $1.3M twice; an equal open and low read the same.
  assert.deepEqual(capLabels([1_250_000, 1_251_000, 1_250_000, 1_251_000], 1), ["1.25M", "1.251M", "1.25M", "1.251M"]);
  assert.deepEqual(capLabels([84_213, 90_000, 80_000, 85_000], 1), ["84.2K", "90K", "80K", "85K"]);
  // A candle that only fell opens at its high: the equal pair adds no places.
  assert.deepEqual(capLabels([84_213, 84_213, 80_000, 81_000], 1), ["84.2K", "84.2K", "80K", "81K"]);
  // A dust trade too small to read apart even at six places keeps the short form.
  assert.deepEqual(capLabels([84_213.4567, 84_213.4568, 84_000, 84_100], 1), ["84.2K", "84.2K", "84K", "84.1K"]);
  // A dust gap beside a real one: the real $1,000 gap still reads apart.
  assert.deepEqual(capLabels([1_250_000, 1_251_000, 1_250_000, 1_250_000.0001], 1), ["1.25M", "1.251M", "1.25M", "1.25M"]);
  // A $1 gap near $1.25M takes all six places.
  assert.deepEqual(capLabels([1_250_000, 1_250_001], 1), ["1.25M", "1.250001M"]);
});

test("a newer tail updates in place; changed history resets", () => {
  const shown = [bar(T0, 1, 1, 1, 1), bar(T0 + MINUTE, 1, 2, 1, 2)];
  assert.deepEqual(barChanges(shown, shown), { kind: "update", bars: [], kept: shown });
  const grown = [shown[0]!, bar(T0 + MINUTE, 1, 3, 1, 3), bar(T0 + 2 * MINUTE, 3, 3, 3, 3)];
  assert.deepEqual(barChanges(shown, grown), { kind: "update", bars: grown.slice(1), kept: grown });
  // A rolling window drops its oldest bar: the screen keeps it and only the tail moves.
  const rolled = grown.slice(1);
  assert.deepEqual(barChanges(grown, rolled), { kind: "update", bars: [], kept: grown });
  assert.deepEqual(barChanges(shown, [bar(T0, 9, 9, 9, 9), shown[1]!]), { kind: "reset" });
  assert.deepEqual(barChanges(shown, shown.slice(0, 1)), { kind: "reset" });
  assert.deepEqual(barChanges(shown, [bar(T0 - MINUTE, 1, 1, 1, 1), ...shown]), { kind: "reset" }, "older history arrived");
  assert.deepEqual(barChanges([], shown), { kind: "reset" });
});

test("a trade extends its open bar or opens the next one at the previous close", () => {
  const bars = [bar(T0, 1, 2, 1, 2, 10)];
  assert.deepEqual(foldTrade(bars, "1m", { timestampMs: T0 + 30_000, price: 2.5, volume: 4 }), bar(T0, 1, 2.5, 1, 2.5, 14));
  assert.deepEqual(foldTrade(bars, "1m", { timestampMs: T0 + MINUTE + 1, price: 1.5, volume: 3 }), { ...bar(T0 + MINUTE, 2, 2, 1.5, 1.5, 3), traded: { high: 1.5, low: 1.5 } });
  assert.deepEqual(foldTrade(bars, "1s", { timestampMs: T0 + 1_500, price: 3, volume: 1 }), { ...bar(T0 + 1_000, 2, 3, 2, 3, 1), traded: { high: 3, low: 3 } });
  assert.equal(foldTrade(bars, "1m", { timestampMs: T0 - 1, price: 9, volume: 1 }), null, "history already holds it");
  const counted = [{ ...bars[0]!, bought: 6 }];
  assert.equal(foldTrade(counted, "1m", { timestampMs: T0 + 30_000, price: 2.5, volume: 4, bought: 1.6 })?.bought, 7.6);
  assert.equal(foldTrade(counted, "1m", { timestampMs: T0 + 30_000, price: 2.5, volume: 4 })?.bought, undefined, "one trade that does not say leaves it unknown");
  const [last] = counted;
  assert.equal(barChanges([last!], [{ ...last!, bought: 5 }]).kind === "update" && (barChanges([last!], [{ ...last!, bought: 5 }]) as { bars: readonly unknown[] }).bars.length, 1, "a corrected count reaches the plot");
  const older = (bought: number) => [{ ...bars[0]!, bought }, bar(T0 + MINUTE, 2, 2, 2, 2, 1)];
  assert.equal(barChanges(older(.1 + .2), older(.3)).kind, "update", "a sum's last digits reload no chart");
  assert.equal(foldTrade(bars, "1m", { timestampMs: T0 + 1, price: 0, volume: 1 }), null);
});

test("every trade history has not caught up with stays on the open bars, in time order", () => {
  const history = [bar(T0, 1, 2, 1, 2, 10)];
  const trades = [{ timestampMs: T0 + 2_500, price: 1.5, volume: 2 }, { timestampMs: T0 + 1_200, price: 3, volume: 1 }];
  assert.deepEqual(plain(foldTrades(history, "1s", trades)), [history[0]!, bar(T0 + 1_000, 2, 3, 2, 3, 1), bar(T0 + 2_000, 3, 3, 1.5, 1.5, 2)]);
  assert.deepEqual(foldTrades(history, "1m", trades), [bar(T0, 1, 3, 1, 1.5, 13)]);
  assert.equal(foldTrades(history, "1m", []), history);
});

test("Live places traded seconds side by side across idle time, keeping exact times and flat-price trades", () => {
  const first = bar(0, 2, 2, 2, 2, 1);
  const flat = { ...first, timestamp: 3_000 };
  const last = bar(2_000_000, 5, 5, 5, 5, 1);
  const waiting = liveBars([first, flat]);
  assert.deepEqual(waiting, [first, flat]);
  const next = liveBars([first, flat, last]);
  assert.deepEqual(next, [first, flat, { ...last, open: 2, low: 2, traded: { high: 5, low: 5 } }]);
  assert.equal(barChanges(waiting, next).kind, "update");
  assert.deepEqual(liveBars([]), []);
  assert.deepEqual(liveBars([{ ...first, timestamp: 400 }, flat]), waiting, "a carried close snaps to its bucket");
});

test("an older quiet bucket the server fills later reloads the chart so the plot shows it", () => {
  const bar = (minute: number, close: number, volume = 1): Bar => ({ timestamp: minute * 60_000, open: close, high: close, low: close, close, volume });
  const shown = [bar(0, 2), bar(1, 2, 0), bar(2, 2)];
  assert.equal(barChanges(shown, [bar(0, 2), bar(1, 3), bar(2, 2)]).kind, "reset");
  assert.equal(barChanges(shown, [bar(0, 4), bar(1, 2, 0), bar(2, 2)]).kind, "reset", "a traded bar that changed still reloads");
});

test("the readout counts four or more leading zeros and gives volume short", () => {
  assert.deepEqual(priceParts(0.0000812, 7), { text: "0.0000812", zeros: 4, rest: "812" });
  assert.deepEqual(priceParts(0.000812, 6), { text: "0.000812" });
  assert.deepEqual(priceParts(1.5, 2), { text: "1.50" });
  assert.equal(volumeText(0), "0");
  assert.equal(volumeText(-0), "0");
  assert.equal(volumeText(0.004567), "0.00456");
  assert.equal(volumeText(0.0000004567), "0.0₆456");
  assert.equal(volumeText(12.345), "12.35");
  assert.equal(volumeText(15_400), "15.4K");
});

test("axis dates read as short local dates, and a label that would run off the plot is dropped", () => {
  const at = Date.UTC(2026, 10, 26, 14, 30);
  assert.equal(chartDate(at, "HH:mm", "UTC"), "14:30");
  assert.equal(chartDate(at + 15_000, "HH:mm:ss", "UTC"), "14:30:15");
  assert.match(chartDate(at + 30_000, "YYYY-MM-DD HH:mm:ss", "UTC"), /Nov 26.*14:30:30/);
  assert.match(chartDate(at + 45_000, "MM-DD HH:mm:ss", "UTC"), /Nov 26.*14:30:45/);
  assert.match(chartDate(at, "MM-DD", "UTC"), /Nov 26/);
  assert.match(chartDate(at, "YYYY-MM-DD HH:mm", "UTC"), /Thu.*Nov 26.*14:30/);
  const ticks = [{ coord: 5, text: "01:00" }, { coord: 100, text: "05:00" }, { coord: 196, text: "Nov 26" }];
  assert.deepEqual(ticksInside(ticks, 200).map((tick) => tick.text), ["05:00"]);
});

test("the gaps leave the asked px free over the highest and under the lowest value, as KLineCharts widens the range", () => {
  // KLineCharts (YAxisImp.calcRange): the gaps are shares of the value range, added to both ends.
  // A share of the range: the px it frees is height × share / (1 + top + bottom).
  const freePx = (share: number, gaps: { top: number; bottom: number }, height: number) => height * share / (1 + gaps.top + gaps.bottom);
  for (const [top, bottom, height] of [[76, 16, 290], [72, 76, 403], [22, 0, 101]] as const) {
    const gaps = paneGaps(top, bottom, height);
    assert.ok(Math.abs(freePx(gaps.top, gaps, height) - top) < 1e-9, `${top}px above in ${height}`);
    assert.ok(Math.abs(freePx(gaps.bottom, gaps, height) - bottom) < 1e-9, `${bottom}px below in ${height}`);
  }
  // KLineCharts reads 1 or more as pixels, so each share stays under 1 however much is asked.
  for (const px of [112, 200, 300]) assert.ok(paneGaps(px, 30, 200).top < 1, `${px}px of 200`);
});

test("the plot's height matches the loading block that holds its place", () => {
  // The CSS fallback (--kline-plot-height: 26rem = 416px desktop at the default text size, 428px phone).
  assert.equal(plotHeightFor(false), 416);
  assert.equal(plotHeightFor(true), 428);
});

test("a floor volume bar is its share of the tallest bar in view, at least a pixel when it traded", () => {
  assert.equal(floorBarHeight(50, 100, 60), 30);
  assert.equal(floorBarHeight(100, 100, 60), 60);
  assert.equal(floorBarHeight(0.001, 100, 60), 1, "a traded bar stays visible");
  assert.equal(floorBarHeight(0, 100, 60), 0);
  assert.equal(floorBarHeight(undefined, 100, 60), 0);
  assert.equal(floorBarHeight(5, 0, 60), 0, "a quiet view draws nothing");
});

test("a price that barely moves keeps an axis half a percent tall, and a real move fills it", () => {
  const tight = { from: 10_970, to: 10_979, range: 9, realFrom: 10_970, realTo: 10_979, realRange: 9, displayFrom: 10_970, displayTo: 10_979, displayRange: 9 };
  const steady = steadyAxisRange(tight);
  assert.ok(Math.abs(steady.range - 10_974.5 * .005) < 1e-9 && Math.abs((steady.from + steady.to) / 2 - 10_974.5) < 1e-9);
  assert.equal(steady.displayRange, steady.range);
  const wide = { ...tight, from: 9_000, realFrom: 9_000, displayFrom: 9_000, range: 1_979, realRange: 1_979, displayRange: 1_979 };
  assert.deepEqual(steadyAxisRange(wide), wide, "a range that moved is kept");
  assert.equal(steadyAxisRange(tight, LIVE_AXIS_SHARE), tight, "seconds charts fit a move below 0.1%");
  const flat = { from: .55, to: .55, range: 0, realFrom: .55, realTo: .55, realRange: 0, displayFrom: .55, displayTo: .55, displayRange: 0 };
  const quiet = steadyAxisRange(flat, LIVE_AXIS_SHARE);
  assert.ok(Math.abs(quiet.range - .55 * .0005) < 1e-9, "a flat price keeps a five basis point window");
  assert.ok(Math.abs((quiet.from + quiet.to) / 2 - .55) < 1e-9);
});

test("the price axis reaches the price now when the candles in view closed elsewhere", () => {
  const candles = { from: 100, to: 120, range: 20, realFrom: 100, realTo: 120, realRange: 20, displayFrom: 100, displayTo: 120, displayRange: 20 };
  const fallen = { from: 70, to: 120, range: 50, realFrom: 70, realTo: 120, realRange: 50, displayFrom: 70, displayTo: 120, displayRange: 50 };
  assert.deepEqual(axisWith(candles, 70), fallen);
  assert.equal(axisWith(candles, 150).to, 150);
  assert.equal(axisWith(candles, 110), candles, "a price already on it moves nothing");
  assert.equal(axisWith(candles, null), candles, "nor does an unknown one");
});

test("price padding keeps its grid without negative market caps", () => {
  const ticks = ["-8000", 0, 8000, 16000].map(value => ({ value, text: String(value) }));
  assert.deepEqual(shownTicks(ticks, [2]).map(tick => tick.text), ["0", "16000"], "no number, no line");
});

test("an overview keeps trader markers clear of duplicate high and low labels", () => {
  const peak = bar(T0, 3100, 31151, 3000, 4100);
  const trough = bar(T0 + MINUTE, 4100, 4200, 2096, 3400);
  const bars = [peak, trough];
  const y = (value: number) => 400 - value / 100;
  assert.deepEqual(priceMarks(bars, null, y, 400, true), { high: false, low: false }, "a stack may overlap a neighbouring candle too");
  assert.deepEqual(priceMarks(bars, null, y, 400, false), { high: true, low: true }, "inspection restores labels");
});

test("the readout's market caps have the axis's decimals, also on a candle of one price", () => {
  const axis = capTickLabels([1_229.6, 1_229.8, 1_230]);
  assert.deepEqual(axis, ["1.2296K", "1.2298K", "1.23K"]);
  assert.equal(capDecimals(axis), 4);
  assert.deepEqual(capLabels([1_229.8, 1_229.8, 1_229.8, 1_229.8], capDecimals(axis)), ["1.2298K", "1.2298K", "1.2298K", "1.2298K"]);
  assert.equal(capDecimals(capTickLabels([84_000, 85_000])), 0);
});

test("the current-price tag covers no axis label and no high or low mark", () => {
  const ticks = [25_100, 25_200, 25_300, 25_400].map((value, index) => ({ coord: 300 - index * 40, value, text: String(value) }));
  const covered = ticksUnderTag(ticks, 25_210, 320);
  assert.deepEqual(covered, [1], "$25.21K covers the 25.2K beside it");
  assert.deepEqual(shownTicks(ticks, covered).map((tick) => tick.text), ["25100", "25300", "25400"], "its grid line goes with it");
  assert.deepEqual(ticksUnderTag(ticks, null, 320), [], "no tag, every label");
  // A close far above the bars in view: the tag is drawn at 5% of a 320 px axis (16 px), over a label at 30 px.
  const edge = [{ coord: 300, value: 25_100, text: "25100" }, { coord: 30, value: 25_400, text: "25400" }];
  assert.deepEqual(ticksUnderTag(edge, 26_000, 320), [1], "the tag held at the axis edge covers the label there");
  // 100 px tall over 95..110: y grows down.
  const y = (value: number) => (110 - value) / 15 * 100;
  assert.deepEqual(priceMarks([bar(T0, 100, 100.5, 99.8, 100.2)], 100.2, y, 100), { high: false, low: false }, "one flat price");
  const bars = [bar(T0, 100, 110, 95, 104), bar(T0 + MINUTE, 104, 104, 95.5, 95.5)];
  assert.deepEqual(priceMarks(bars, 95.5, y, 100), { high: true, low: false }, "the close sits on the low");
  assert.deepEqual(priceMarks(bars, null, y, 100), { high: true, low: true }, "no tag drawn");
  assert.deepEqual(priceMarks(bars, 95.5, (value) => (110 - value) / 15 * 1_000, 1_000), { high: true, low: true }, "a taller plot parts them");
  assert.deepEqual(priceMarks([], 95.5, y, 100), { high: false, low: false });
  assert.deepEqual(priceMarks(bars, 200, y, 100), { high: false, low: true }, "a close far above is drawn at the top edge, over the high mark");
});

test("the high mark never runs through the prices written over a phone's plot", () => {
  const bars = [bar(T0, 100, 110, 95, 104), bar(T0 + MINUTE, 104, 106, 95.5, 100)];
  const y = (top: number) => (value: number) => top + (110 - value) * 10;
  assert.deepEqual(priceMarks(bars, null, y(36), 260, false, 36), { high: false, low: true });
  assert.deepEqual(priceMarks(bars, null, y(48), 530, false, 36), { high: true, low: true }, "a tall plot leaves it a row");
  assert.deepEqual(priceMarks(bars, null, y(8), 260), { high: true, low: true }, "nothing is written over a wide plot");
});

test("a held bar is faint only when nothing traded in it", () => {
  assert.equal(barTone({ open: 1, close: 1, volume: 0 }), "held", "a carried bucket");
  assert.equal(barTone({ open: 1, close: 1, volume: 5 }, .99), "up");
  assert.equal(barTone({ open: 1, close: 1, volume: 5 }, 1.01), "down");
  assert.equal(barTone({ open: 1, close: 1, volume: 0 }, .99), "held");
  assert.equal(barTone({ open: 1, close: 1, volume: 5 }), "flat", "a trade at the last price is still a trade");
  assert.equal(barTone({ open: 1, close: 2, volume: 5 }), "up");
  assert.equal(barTone({ open: 2, close: 1, volume: 5 }), "down");
  assert.equal(barTone(null), "held");
});

test("a few bars widen and sit mid-plot; many fill it from the right", () => {
  assert.deepEqual(barFit(612, 2), { space: 48, offset: 258 }, "two weekly candles");
  assert.deepEqual(barFit(612, 1), { space: 48, offset: 282 });
  assert.deepEqual(barFit(612, 100), { space: 6, offset: 12 });
  for (const [plot, space] of [[362, 5], [612, 5], [792, 6], [1312, 10]] as const) {
    assert.deepEqual(barFit(plot, 130), barFit(plot, 20_000), "however long the history is, it opens as close");
    assert.deepEqual(barFit(plot, 20_000), { space, offset: 12 }, `${plot} px: 130 candles, or fewer at 5 px each`);
  }
});

test("quiet initial windows show the last trade without removing elapsed buckets", () => {
  const bars = Array.from({ length: 1_000 }, (_, i) => ({ volume: i === 200 ? 1 : 0 }));
  assert.equal(initialBarEnd(bars, 40), 210);
  assert.equal(initialBarEnd(bars, 1_000), 999);
  assert.equal(initialBarEnd(bars.slice(0, 220), 40), 219);
  assert.equal(initialBarEnd(bars.map(() => ({ volume: 0 })), 40), 999);
  assert.equal(initialBarEnd([], 40), -1);
});

test("overview preserves both sides of graduation, first open, extrema, last close and exact bucket membership", () => {
  const curve = series("curve", [[T0, "2", "7", "1", "5", 2n]]);
  const venue = series("venue", [
    [T0 + MINUTE, "6", "6", "3", "4", 3n],
    [T0 + 60 * MINUTE, "8", "9", "8", "9", 1n],
  ]);
  assert.deepEqual(klineBars([curve, venue], 0, 0, null, "5m"), [
    bar(T0, 2, 7, 1, 4, 5), bar(T0 + 60 * MINUTE, 8, 9, 8, 9, 1),
  ]);
});

test("a rapid reversal updates just the active candle and never leaks conversions across rates", () => {
  const page = series("venue", [
    [T0, "1", "1", "1", "1", 1_000_000_000n],
    [T0 + MINUTE, "1", "1.04", "1", "1.04", 500_000_000n],
  ]);
  const convert = barReader(9, 9, "1m");
  const before = convert([page]);
  const reversed = { ...page, page: { ...page.page, candles: [page.page.candles[0]!,
    { ...page.page.candles[1]!, low: "0.98", close: "0.98", volumeQuote: 1_000_000_000n }] } };
  const after = convert([reversed]);
  assert.equal(after[0], before[0]);
  assert.deepEqual(after[1], bar(T0 + MINUTE, 1, 1.04, .98, .98, 1));
  assert.deepEqual(barChanges(before, after), { kind: "update", bars: [after[1]], kept: after });
  assert.equal(klineBars([reversed], 9, 9, "9000", "1m")[0]!.close, 9000);
});

test("graduation keeps the time axis legible on a phone", () => {
  const tick = { coord: 105, text: "07:00" };
  assert.equal(graduationLabelX(61, 322, [tick]), 51.5);
  assert.equal(graduationLabelX(105, 322, [tick]), null);
  assert.equal(graduationLabelX(321, 322, [tick]), 290);
  assert.equal(graduationLabelX(10, 52, []), null);
  assert.equal(graduationLabelX(180, 322, [tick]), 180);
});

test("a trade pressed in the list always has its word on the time axis, over a timestamp if need be", () => {
  const tick = { coord: 105, text: "12:15" };
  assert.equal(momentLabelX(61, 322, [tick]), 51.5, "beside the timestamp while there is room");
  assert.equal(momentLabelX(105, 322, [tick]), 105);
  assert.equal(momentLabelX(2, 322, [{ coord: 30, text: "12:15" }]), 16, "never cut at an edge");
});

test("a crowded axis keeps every second number, and the same prices as it moves", () => {
  const ticks = (from: number, gap: number) => Array.from({ length: 10 }, (_, index) => ({ coord: 400 - index * gap, value: String(from + index * 10), text: "" }));
  const kept = (from: number, gap: number) => fewerTicks(ticks(from, gap)).map(({ value }) => Number(value));
  assert.deepEqual(kept(960, 34), [960, 980, 1_000, 1_020, 1_040]);
  assert.deepEqual(kept(970, 34), [980, 1_000, 1_020, 1_040, 1_060]);
  assert.equal(kept(960, 60).length, 10, "a roomy axis keeps them all");
  assert.equal(fewerTicks(ticks(960, 34).slice(0, 2)).length, 2, "two give the axis its scale");
});

test("the plot of a chart left open for hours is drawn again once it holds far more than its series", () => {
  const second = (at: number): Bar => ({ timestamp: at * 1_000, open: 1, high: 1, low: 1, close: 1, volume: 1 });
  const series = (from: number) => Array.from({ length: 300 }, (_, index) => second(from + index));
  let shown: readonly Bar[] = series(0);
  let redrawn = 0;
  let longest = 0;
  for (let from = 1; from <= 3_600; from++) {
    const changes = barChanges(shown, series(from));
    if (changes.kind === "reset") redrawn++;
    shown = changes.kind === "reset" ? series(from) : changes.kept;
    longest = Math.max(longest, shown.length);
  }
  assert.ok(longest <= 1_200, `${longest} bars held`);
  assert.ok(redrawn <= 4, `${redrawn} redraws in an hour`);
});

test("nothing carries from the curve to the pool, or over a trade without a price, into any candle", () => {
  const curve = bar(T0, 1, 1, 1, 1, 1);
  const pool = { ...bar(T0 + 9_000, 9, 9, 9, 9, 1), starts: true as const };
  const next = bar(T0 + 20_000, 8, 8, 8, 8, 1);
  const own = [curve, pool];
  assert.deepEqual(liveBars(own), own);
  assert.deepEqual(heikinAshi(liveBars(own)), own, "an averaged candle holds only the pool's prices");
  assert.equal(liveBars([...own, next])[2]!.open, 9, "the pool's own candles still connect");
  assert.equal(foldTrade(own, "1s", { timestampMs: next.timestamp, price: 8, volume: 1 })!.open, 9);
  const moved = T0 + 5_000;
  const both = bar(moved, 1, 9, 1, 9, 2);
  assert.deepEqual(heikinAshi([curve, both, next], moved), [curve, both, next], "a candle of both pools is not averaged");
  assert.deepEqual(heikinAshi([next], moved, both), [next]);
  assert.equal(heikinAshi([both, next])[1]!.open, (5 + 5) / 2);
  const lost = [{ ...curve, breaks: true as const }, bar(T0 + 9_000, 9, 9, 9, 9, 1)];
  assert.deepEqual(heikinAshi(liveBars(lost)), lost);
  assert.deepEqual(dollarBars([{ ...lost[0]!, rate: 2, trades: 1 }, { ...lost[1]!, rate: 2, trades: 1 }], 2, 1).map(({ open, close, breaks }) => [open, close, breaks]), [[2, 2, true], [18, 18, undefined]]);
  assert.equal(barChanges([curve], lost).kind, "update", "the newest candle learns it without a redraw");
});

test("the pool starts at its own first trade, and a bucket it shares with the curve does not", () => {
  const read = barReader(0, 0, "1m");
  const starts = (sources: Parameters<typeof read>[0]) => read(sources).map((item) => item.starts ?? false);
  const curve = series("curve", [[T0, "1", "5", "1", "5", 1n]]);
  const venue = series("venue", [[T0 + MINUTE, "5", "5", "3", "3", 1n], [T0 + 2 * MINUTE, "3", "3", "3", "3", 1n]]);
  assert.deepEqual(starts([venue]), [false, false], "a coin that never had a curve here has nothing to part");
  assert.deepEqual(starts([curve, venue]), [false, true, false]);
  assert.deepEqual(starts([curve, { ...venue, carriedClose: { timestampMs: T0 + 30_000, price: "3" } }]), [false, true, false, false], "a close carried in already is the pool's");
  assert.deepEqual(starts([curve, series("venue", [[T0, "5", "5", "3", "3", 1n]])]), [false], "the curve opened it");
});

test("a pool that opens at the curve's last price traded there, and an open the curve carried in did not", () => {
  const rated = (at: number, open: number, high: number, low: number, close: number, rate: number) => ({ ...bar(at, open, high, low, close), rate, trades: 2 });
  const curve = rated(T0, 1, 5, 1, 5, 1);
  const opened = { ...rated(T0 + MINUTE, 5, 5, 3, 3, 1.01), starts: true as const };
  const usd = (bars: Parameters<typeof dollarBars>[0]) => dollarBars(bars, 1, 1);
  assert.equal(usd([curve, opened])[1]!.high, 5.05);
  assert.equal(provenHigh(usd([curve, opened]), true, true, null), 5.05);
  const shared = rated(T0 + MINUTE, 5, 5, 3, 3, 1.01);
  assert.equal(usd([curve, shared])[1]!.high, 5);
  assert.equal(provenHigh(usd([curve, shared]), true, true, null), 5, "both pools in one bucket: the open is the curve's close before it");
  assert.equal(dollarPeak([curve, opened], true)!.usd, 5.05, "the lifetime high counts it too");
  assert.equal(dollarPeak([curve, shared], true)!.usd, 5);
});

test("a live trade without a price draws nothing and parts the candles around it", () => {
  const first = bar(T0, 1, 1, 1, 1);
  const at = (seconds: number, price: number | null) => ({ timestampMs: T0 + seconds * 1_000, price, volume: price ? 1 : 0 });
  assert.deepEqual(foldTrades([first], "1s", [at(2, null)]), [{ ...first, breaks: true }]);
  assert.deepEqual(foldTrades([first], "1s", [at(5, 9), at(2, null)]), [{ ...first, breaks: true }, bar(T0 + 5_000, 9, 9, 9, 9)]);
  assert.deepEqual(foldTrades([], "1s", [at(2, null)]), []);
  assert.deepEqual(foldTrades([first], "1s", [at(-2, null)]), [first], "one before the newest candle is history");
});

test("Heikin Ashi carries the prior average across quiet seconds, never across missing data or migration", () => {
  const first = { timestamp: T0, open: 1, high: 6, low: 1, close: 4, volume: 2 };
  const last = { timestamp: T0 + MINUTE, open: 8, high: 8, low: 8, close: 8, volume: 1 };
  const plotted = heikinAshi([first, last]);
  assert.deepEqual(plotted, [{ ...first, open: 2.5, close: 3 }, { ...last, open: 2.75, low: 2.75 }]);
  assert.deepEqual(heikinAshi([last], undefined, plotted[0]), plotted.slice(1));
  assert.deepEqual(heikinAshi([first, last], last.timestamp)[1], last);
  for (const gap of [{ ...first, volume: 0 }, { ...first, unseen: true as const }]) {
    assert.deepEqual(heikinAshi([gap, last]), [gap, last]);
    assert.deepEqual(heikinAshi([last], undefined, gap), [last]);
  }
});

test("a joined open is never told as a traded high or low, in either unit or on the marks", () => {
  // A second's one trade at 1 after 3, and SUI from $1 to $2 meanwhile.
  const before = { ...bar(T0, 3, 3, 3, 3), rate: 1, trades: 1 };
  const after = { ...bar(T0 + 90 * MINUTE, 1, 1, 1, 1), rate: 2, trades: 1 };
  const [, live] = liveBars([before, after]);
  assert.deepEqual([live!.open, live!.high, live!.low, live!.close, live!.traded, live!.volume], [3, 3, 1, 1, { high: 1, low: 1 }, 1]);
  const [, usd] = dollarBars([before, live!], 2, 1);
  assert.deepEqual([usd!.open, usd!.high, usd!.low, usd!.close, usd!.traded], [3, 3, 2, 2, { high: 2, low: 2 }]);
  const y = (value: number) => 200 - value * 50;
  assert.deepEqual(priceMarks([usd!], null, y, 400), { high: false, low: true }, "the candle it came from is out of view");
  assert.deepEqual(priceMarks([before, usd!], null, y, 400), { high: true, low: true }, "a trade in view did reach it");
  assert.equal(heikinAshi([before, live!])[1]!.traded, undefined, "an average is nobody's trade");
  const more = foldTrade([before, live!], "1s", { timestampMs: after.timestamp + 5, price: 2, volume: 1 })!;
  assert.deepEqual([more.high, more.low, more.traded], [3, 1, { high: 2, low: 1 }]);
});

test("a chart left on older candles keeps its place for a long time, but not every bar since", () => {
  const bars = Array.from({ length: INSPECTED_BARS + 300 }, (_, i) => bar(T0 + i * 1_000, 1, 1, 1, 1, 1));
  const after = (passed: number) => barChanges(bars, bars.slice(passed), true).kind;
  assert.deepEqual([after(1_000), after(INSPECTED_BARS), after(INSPECTED_BARS + 1)], ["update", "update", "reset"]);
});
