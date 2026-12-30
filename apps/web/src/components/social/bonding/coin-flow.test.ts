import assert from "node:assert/strict";
import test from "node:test";

import { FLOW_WINDOWS, type FlowWindow } from "#web/components/blast-ui/blocks/coin/flow-windows.ts";
import { liveCoinStats, type LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import type { Pressure } from "./CoinPageParts.tsx";
import type { PressureTrade } from "./coin-market-facts.ts";
import { fiveMinuteMove, FLOW_PAGES, flowCounts, FLOW_SERVES_MS, flowOf, flowSides, frameMoves, pageDay, windowStart, type FlowCounts, type FlowPage } from "./coin-flow.ts";
import { NOTHING_HEARD } from "./heard-trades.ts";

const MINUTE = 60_000;
const NOW = Date.UTC(2026, 11, 30, 12);
const candle = (minutesAgo: number, buys: number, sells: number, volumeUsd: string | null = "10", close = "1") =>
  ({ bucketStart: NOW - minutesAgo * MINUTE, buys, sells, volumeUsd, close });
const page = (...candles: FlowPage["candles"]): FlowPage => ({ checkpoint: 100, timestampMs: NOW, candles });
const trade = (checkpoint: number, side: "buy" | "sell", minutesAgo = 0, usd: number | null = 5): PressureTrade => ({ checkpoint, side, usd, timestampMs: NOW - minutesAgo * MINUTE });
const heard = (from: number | null, ...trades: readonly PressureTrade[]) => ({ from, trades: trades.map((one, at) => [String(at), one] as const) });
const ALL = heard(0);

test("a window counts its own buckets, and the clock takes one out of it without a read", () => {
  const read = page(candle(90, 50, 50), candle(30, 4, 1), candle(3, 2, 3));
  assert.deepEqual(flowCounts("5m", read, ALL, NOW, true), { buys: 2, sells: 3 });
  assert.deepEqual(flowCounts("1h", read, ALL, NOW, true), { buys: 6, sells: 4 });
  assert.deepEqual(flowCounts("5m", read, ALL, NOW + 4 * MINUTE, true), { buys: 0, sells: 0 });
});

test("a streamed trade is added once: never one that the page has counted, nor one from before the window", () => {
  const landed = heard(100, trade(100, "buy"), trade(101, "buy"), trade(102, "sell"), trade(103, "sell", 7));
  assert.deepEqual(flowCounts("5m", page(candle(3, 2, 3)), landed, NOW, true), { buys: 3, sells: 4 });
  assert.deepEqual(flowCounts("1h", page(candle(3, 2, 3)), landed, NOW, true), { buys: 3, sells: 5 });
});

test("a listed coin has no count for a window our record does not reach; a launch's record is its whole life", () => {
  const read = page(candle(30, 4, 1));
  assert.equal(flowCounts("1h", read, ALL, NOW, false), null, "half an hour never stands for an hour");
  assert.deepEqual(flowCounts("1h", read, ALL, NOW, true), { buys: 4, sells: 1 });
  assert.deepEqual(flowCounts("1h", page(candle(61, 9, 9), candle(30, 4, 1)), ALL, NOW, false), { buys: 4, sells: 1 });
  // A page with no candle at all has no history to tell, for either: it never reads as no trades.
  assert.equal(flowCounts("1h", page(), ALL, NOW, true), null);
  assert.equal(flowCounts("1h", page(), ALL, NOW, false), null);
  // A full page has let go of what came before it, a launch's too.
  const full = page(...Array.from({ length: FLOW_PAGES.short.limit }, (_, at) => candle(50 - at / 2, 1, 0)));
  assert.equal(flowCounts("1h", full, ALL, NOW, true), null);
});

test("without every trade since, a page ends where it was counted, says so, and soon stands for nothing", () => {
  const read = page(candle(1_500, 1, 0), candle(64, 7, 7), candle(30, 4, 1), candle(3, 0, 1));
  const later = trade(101, "sell", -1);
  for (const away of [heard(null, later), heard(101, later)]) {
    const at = (minutes: number) => FLOW_WINDOWS.map((window) => flowCounts(window, read, away, NOW + minutes * MINUTE, true));
    assert.deepEqual(at(0.4), [{ buys: 0, sells: 1 }, { buys: 4, sells: 2 }, { buys: 11, sells: 9 }, { buys: 11, sells: 9 }], "to half a bucket a window's edge is not known anyway");
    assert.deepEqual(at(2), [{ buys: 0, sells: 1, upTo: NOW }, { buys: 4, sells: 2, upTo: NOW }, { buys: 11, sells: 9 }, { buys: 11, sells: 9 }], "never with the trade that was heard after a gap");
    assert.deepEqual(at(3).map((counts) => counts?.upTo), [undefined, NOW, NOW, NOW]);
    assert.equal(at(3)[0], null, "half of five minutes ago");
    assert.deepEqual(flowCounts("24h", read, away, NOW + FLOW_SERVES_MS + 1, true), null);
  }
  const flow = flowOf({ short: undefined, long: read }, ALL, NOW, true);
  assert.deepEqual([flow["5m"], flow["1h"], flow["6h"]?.buys, flow["24h"]?.sells], [undefined, undefined, 11, 9]);
  assert.equal(flowCounts("1h", null, ALL, NOW, true), null);
});

test("one buy never stands for five minutes that hold only a sell", () => {
  // Reviewed at de9c0d352: the page is from four minutes ago, and the stream was away for the sell.
  const read: FlowPage = { checkpoint: 100, timestampMs: NOW - 4 * MINUTE, candles: [candle(90, 1, 0), candle(5, 1, 0)] };
  const sides = (from: number | null, ...trades: readonly PressureTrade[]) =>
    flowSides({ window: "5m", counts: flowCounts("5m", read, heard(from, ...trades), NOW, true), stats: null, heard: heard(from, ...trades), day: null, listed: null, now: NOW });
  assert.equal(sides(null).trades, null);
  assert.equal(sides(101).trades, null);
  assert.deepEqual(sides(100, trade(101, "sell", 1)).trades, { buys: 1, sells: 1 }, "with it, both are counted");
});

test("a page's day ends at the page's own time, and trades nobody priced leave it partial", () => {
  const read = page(candle(1_500, 9, 9, "900"), candle(1_439, 1, 0, "7"), candle(30, 4, 1, null), candle(1, 1, 0, "3"));
  assert.deepEqual(pageDay(read, NOW + 9 * MINUTE), { usd: "10", partial: true }, "nine minutes later the first bucket is still in it");
  assert.equal(pageDay(read, NOW + FLOW_SERVES_MS + 1), null);
  assert.equal(pageDay(page(candle(30, 1, 1)), NOW), null, "half an hour is no day");
  assert.deepEqual(pageDay(page(candle(1_500, 1, 1), candle(30, 1, 0, null)), NOW), { usd: null, partial: true });
});

test("the five-minute move compares the price with the last close from before the five minutes", () => {
  const read = page(candle(40, 1, 0, "1", "2"), candle(7, 1, 0, "1", "4"), candle(2, 1, 0, "1", "5"));
  const shown = (price: string, checkpoint = 100) => ({ price, checkpoint });
  assert.equal(fiveMinuteMove(read, shown("6"), ALL, NOW), 5_000);
  assert.equal(fiveMinuteMove(read, null, ALL, NOW), 2_500, "without a live price the last close stands");
  assert.equal(fiveMinuteMove(page(candle(40, 1, 0, "1", "2")), shown("2"), ALL, NOW), 0, "a quiet coin has not moved, which is a zero");
  assert.equal(fiveMinuteMove(page(candle(2, 1, 0)), shown("6"), ALL, NOW), null, "a coin with no price that long ago has no move");
  assert.equal(fiveMinuteMove(null, shown("6"), ALL, NOW), null);
  // Reviewed at de9c0d352: a price from behind the page's checkpoint.
  assert.equal(fiveMinuteMove(read, shown("6", 99), ALL, NOW), 2_500, "the page's close is newer than that price");
  assert.equal(fiveMinuteMove(read, shown("6", 99), heard(100, trade(101, "buy")), NOW), null, "and a trade since is newer than both");
  assert.equal(fiveMinuteMove(read, shown("6", 101), heard(100, trade(101, "buy")), NOW), 5_000);
  assert.equal(fiveMinuteMove(read, shown("6"), heard(null), NOW + MINUTE), null, "trades may be missing: a stale close is not a price that did not move");
  assert.equal(fiveMinuteMove(read, shown("6", 102), heard(100, trade(101, "buy", 6)), NOW), null, "the close from before the window is not known");
});

test("a frame's own move stands while nothing was missed, and with a trade since only for a price from after it", () => {
  const stats = { ...frame({}), checkpoint: 100, asOfMs: NOW };
  const later = trade(101, "buy", -0.5);
  assert.equal(frameMoves(stats, null, heard(100), NOW + MINUTE), true);
  assert.equal(frameMoves(stats, null, heard(null), NOW + MINUTE), false);
  assert.equal(frameMoves(stats, { checkpoint: 100 }, heard(100, later), NOW + MINUTE), false);
  assert.equal(frameMoves(stats, { checkpoint: 101 }, heard(100, later), NOW + MINUTE), true);
});

/** The same numbers each run, and a failure names its round. */
function dice(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

const spanMs: Readonly<Record<FlowWindow, number>> = { "5m": 5 * MINUTE, "1h": 60 * MINUTE, "6h": 360 * MINUTE, "24h": 1_440 * MINUTE };
const pageName = (window: FlowWindow) => window === "5m" || window === "1h" ? "short" : "long";
/** Half a bucket: what a window's edges are known to. */
const edge = (window: FlowWindow) => FLOW_PAGES[pageName(window)].stepMs / 2;
const servesMs = (window: FlowWindow) => (window === "5m" ? 2.5 : 10) * MINUTE;
const count = (trades: readonly PressureTrade[]) => ({ buys: trades.filter(({ side }) => side === "buy").length, sells: trades.filter(({ side }) => side === "sell").length });
const usd = (trades: readonly PressureTrade[], which: "buy" | "sell") => trades.filter(({ side }) => side === which).reduce((sum, one) => sum + one.usd!, 0);

/** Trades over 40 minutes or 30 hours, most of them recent. One checkpoint has one time. */
function randomTrades(roll: () => number, now: number): readonly PressureTrade[] {
  const span = roll() < 0.3 ? 40 * MINUTE : 30 * 60 * MINUTE;
  const times = Array.from({ length: 5 + Math.floor(roll() * 400) }, () => Math.floor(now - span * roll() ** 4)).sort((a, b) => a - b);
  let last = { checkpoint: 1_000, timestampMs: 0 };
  return times.map((timestampMs) => {
    if (!last.timestampMs || roll() >= 0.2) last = { checkpoint: last.checkpoint + 1, timestampMs };
    return { ...last, side: roll() < 0.5 ? "buy" : "sell", usd: 1 + Math.floor(roll() * 9) };
  });
}

/** What a read of `atMs` holds. */
function readAt(made: readonly PressureTrade[], atMs: number) {
  const held = made.filter(({ timestampMs }) => timestampMs <= atMs);
  return { held, checkpoint: held.at(-1)?.checkpoint ?? 999, timestampMs: atMs };
}

function randomPage(name: keyof typeof FLOW_PAGES, made: readonly PressureTrade[], atMs: number): FlowPage {
  const { stepMs, limit } = FLOW_PAGES[name];
  const { held, ...read } = readAt(made, atMs);
  const buckets = Map.groupBy(held, ({ timestampMs }) => Math.floor(timestampMs / stepMs) * stepMs);
  return { ...read, candles: [...buckets].map(([bucketStart, trades]) => ({ bucketStart, ...count(trades), close: "1", volumeUsd: "1" })).slice(-limit) };
}

/** The stream last began at some checkpoint, and may be away again. Of what was before that gap it gave some. */
function randomStream(roll: () => number, made: readonly PressureTrade[]) {
  const gap = made[Math.floor(made.length * (1 - roll() ** 3 * 0.5)) - 1]!.checkpoint;
  return heard(roll() < 0.8 ? gap : null, ...made.filter((one) => one.checkpoint > gap || roll() < 0.6));
}

type Round = Readonly<{ made: readonly PressureTrade[]; stream: ReturnType<typeof heard>; now: number }>;
const wholeFrom = ({ from }: Round["stream"], checkpoint: number) => from !== null && from <= checkpoint;

/** Holds a window's counts to the plain count of what was traded in it, and names what kind of answer it was. */
function checkCounts(window: FlowWindow, counts: FlowCounts | null | undefined, read: FlowPage, { made, stream, now }: Round, name: string) {
  const whole = wholeFrom(stream, read.checkpoint);
  const age = now - read.timestampMs;
  if (!counts) {
    assert.ok(read.candles.length === 0 || (!whole && age > servesMs(window)), `${name}: a known count was held back`);
    return "unknown";
  }
  const { upTo, ...sides } = counts;
  const endMs = whole ? now : read.timestampMs;
  const start = windowStart(window, endMs);
  assert.deepEqual(sides, count(made.filter(({ timestampMs }) => timestampMs >= start && timestampMs <= endMs)), name);
  assert.ok(Math.abs(start - (endMs - spanMs[window])) <= edge(window), `${name}: the window's own length`);
  assert.equal(upTo, !whole && age > edge(window) ? read.timestampMs : undefined, `${name}: says when it ends`);
  return whole ? "now" : "ended";
}

/** The same for a curve's frame: its counts and its dollars are of the same trades. */
function checkFrame(window: FlowWindow, atMs: number, { made, stream, now }: Round, name: string) {
  const read = readAt(made, atMs);
  const own = read.held.filter(({ timestampMs }) => timestampMs > atMs - spanMs[window]);
  const stats = { ...frame({ ...count(own), boughtUsd: String(usd(own, "buy")), soldUsd: String(usd(own, "sell")), buyers: 1, sellers: 1 }), checkpoint: read.checkpoint, asOfMs: atMs };
  const { trades, pressure } = flowSides({ window, counts: null, stats, heard: stream, day: null, listed: null, now });
  if (now - atMs > edge(window)) return assert.equal(trades, null, `${name}: an old frame`);
  const all = [...own, ...wholeFrom(stream, read.checkpoint) ? made.filter(({ checkpoint }) => checkpoint > read.checkpoint) : []];
  assert.deepEqual([trades, pressure?.bought, pressure?.sold], [count(all), usd(all, "buy"), usd(all, "sell")], `${name}: frame`);
}

test("random trades, gaps and late answers: every count is the plain count of the window it names", () => {
  const seen = { now: 0, ended: 0, unknown: 0 };
  for (let round = 0; round < 400; round++) {
    const roll = dice(round);
    const now = NOW + Math.floor(roll() * 10 * MINUTE);
    const made = randomTrades(roll, now);
    const some: Round = { made, stream: randomStream(roll, made), now };
    // A page may be new, or up to twelve minutes late.
    const answered = () => now - Math.floor(roll() * (roll() < 0.5 ? 1 : 12) * MINUTE);
    const pages = { short: randomPage("short", made, answered()), long: randomPage("long", made, answered()) };
    const flow = flowOf(pages, some.stream, now, true);
    const framedAt = now - Math.floor(roll() * MINUTE);
    for (const window of FLOW_WINDOWS) {
      seen[checkCounts(window, flow[window], pages[pageName(window)], some, `round ${round}, ${window}`)]++;
      checkFrame(window, framedAt, some, `round ${round}, ${window}`);
    }
  }
  assert.ok(Object.values(seen).every((times) => times > 100), JSON.stringify(seen));
});

const DAY: Pressure = { bought: 12, sold: 0, buyers: 2, sellers: 0, unpriced: 0, window: "24h" };
const COUNTS: FlowCounts = { buys: 3, sells: 1 };
const frame = (over: Partial<LiveCoinStats["windows"]["24h"]>, lifecycle = "live"): LiveCoinStats => {
  const empty = liveCoinStats({ type: "coin_stats", pool_key: "curve:0x1", checkpoint: 9, timestamp_ms: NOW, lifecycle } as unknown as Parameters<typeof liveCoinStats>[0]);
  const all = { ...empty.windows["24h"], ...over };
  return { ...empty, windows: { "5m": all, "1h": all, "6h": all, "24h": all } };
};
const sides = (over: Partial<Parameters<typeof flowSides>[0]>) => flowSides({ window: "24h", counts: COUNTS, stats: null, day: null, heard: NOTHING_HEARD, listed: null, now: NOW, ...over });

test("the day's dollars never stand beside counts of another read", () => {
  // Reviewed at bd8da8378: 0 buys and 1 sell stood over a bar that was all buying.
  assert.deepEqual(sides({ counts: { buys: 0, sells: 1 }, day: DAY }), { trades: null, pressure: DAY, upTo: undefined });
  assert.equal(sides({ day: { ...DAY, upTo: NOW } }).upTo, NOW);
  assert.deepEqual(sides({ window: "1h", day: DAY }), { trades: COUNTS, pressure: null, upTo: undefined }, "the day's dollars are no hour's");
});

test("a curve's fresh frame gives a window's counts, dollars and wallets together, and each trade since moves them all", () => {
  const live = { buys: 5, sells: 2, boughtUsd: "50", soldUsd: "8", buyers: 4, sellers: 1 };
  const all = { bought: 50, sold: 8, buyers: 4, sellers: 1, unpriced: 0, window: "5m" };
  const five = (over: Partial<Parameters<typeof flowSides>[0]>, stats = frame(live)) => sides({ stats, window: "5m", ...over });
  assert.deepEqual(five({}), { trades: { buys: 5, sells: 2 }, pressure: all });
  assert.deepEqual(five({ heard: heard(9, trade(9, "buy"), trade(10, "buy")) }), { trades: { buys: 6, sells: 2 }, pressure: { ...all, bought: 55, buyers: null } });
  assert.deepEqual(five({ heard: heard(10, trade(11, "buy")) }), { trades: { buys: 5, sells: 2 }, pressure: all }, "one was missed, so none is added");
  assert.deepEqual(five({ heard: heard(9, trade(10, "sell", 0, null)) }), { trades: { buys: 5, sells: 3 }, pressure: null }, "nobody priced it");
  assert.deepEqual(five({}, frame({ ...live, soldUsd: null })), { trades: { buys: 5, sells: 2 }, pressure: null });
  assert.equal(five({}, frame({ ...live, soldUsd: "0" })).pressure, null);
  assert.equal(five({ now: NOW + 31_000 }).trades, COUNTS, "five minutes have moved on");
  assert.equal(five({}, frame(live, "migrated")).trades, COUNTS, "after graduation a frame counts the curve alone");
});

test("a listed coin nobody counted falls back to the DEX's day, then to its last trades by name", () => {
  const recent = { trades: { buys: 12, sells: 8 }, pressure: { ...DAY, sold: 4 }, count: 20, at: NOW, live: true };
  const listed = { day: { buys: 30, sells: 10, atMs: NOW }, recent };
  assert.deepEqual(sides({ counts: null, listed }), { trades: { buys: 30, sells: 10 }, pressure: null });
  assert.equal(sides({ counts: null, listed, now: NOW + 3 * MINUTE }).upTo, NOW);
  assert.deepEqual(sides({ counts: null, listed: { day: null, recent } }), { trades: recent.trades, pressure: recent.pressure, lastTrades: 20 });
  assert.equal(sides({ counts: null, day: DAY, listed: { day: null, recent } }).pressure, DAY, "the day's own dollars come first");
  assert.deepEqual(sides({ counts: undefined, listed: { day: null, recent } }), { trades: undefined, pressure: null }, "nothing stands in while the count is read");
  assert.equal(sides({ counts: null, window: "1h", listed }).trades, null);
  assert.equal(sides({ counts: COUNTS, listed }).trades, COUNTS);
});
