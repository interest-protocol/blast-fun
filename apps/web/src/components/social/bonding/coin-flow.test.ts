import assert from "node:assert/strict";
import test from "node:test";

import { FLOW_WINDOWS, type FlowWindow } from "#web/components/blast-ui/blocks/coin/flow-windows.ts";
import { liveCoinStats, type LiveCoinStats, type LiveWindow } from "#web/components/launchpad/coin/live-coin.ts";
import { FLOW_PAGES, FLOW_SERVES_MS, flowOf, pageDay, windowStart, type FlowPage, type FlowPageName, type FlowSides, type ListedDay } from "./coin-flow.ts";

const MINUTE = 60_000;
const NOW = Date.UTC(2026, 11, 30, 12);
type Bucket = FlowPage["candles"][number];
const candle = (minutesAgo: number, buys: number, sells: number, over: Partial<Bucket> = {}): Bucket =>
  ({ bucketStart: NOW - minutesAgo * MINUTE, buys, sells, volumeUsd: "10", volumeQuote: 10n, close: "1", ...over });
const page = (...candles: FlowPage["candles"]): FlowPage => ({ checkpoint: 100, timestampMs: NOW, candles });
const WINDOW: LiveWindow = { buys: 5, sells: 2, trades: 7, volumeUsd: "58", boughtUsd: "50", soldUsd: "8", buyers: 4, sellers: 1, changeBps: 120 };
const frame = (over: Partial<LiveWindow> = {}, top: Partial<LiveCoinStats> = {}): LiveCoinStats => {
  const empty = liveCoinStats({ type: "coin_stats", pool_key: "curve:0x1", checkpoint: 200, timestamp_ms: NOW, lifecycle: "live" } as unknown as Parameters<typeof liveCoinStats>[0]);
  const all = { ...WINDOW, ...over };
  return { ...empty, ...top, windows: { "5m": all, "1h": all, "6h": all, "24h": all } };
};
const flow = (over: Partial<Parameters<typeof flowOf>[0]>) => flowOf({ pages: { short: null, long: null }, stats: null, listed: null, now: NOW, ...over });
const both = (read: FlowPage | null | undefined) => ({ short: read, long: read });
const NO_LISTED: ListedDay = { day: null, recent: null };
const UNKNOWN: FlowSides = { trades: null, pressure: null, move: null };

test("a window counts its own buckets, and never one that has left it", () => {
  const read = page(candle(90, 50, 50), candle(30, 4, 1), candle(5, 0, 1), candle(3, 2, 3));
  assert.deepEqual(flow({ pages: both(read) })["5m"].trades, { buys: 2, sells: 4 });
  assert.deepEqual(flow({ pages: both(read) })["1h"].trades, { buys: 6, sells: 5 });
  // Reviewed at a815ad703: 33% buying where the true figure was 0%. The buy is from a second before the five minutes.
  const later = { ...page(candle(5, 1, 0), candle(3, 0, 2)), timestampMs: NOW + 1_000 };
  assert.deepEqual(flow({ pages: both(later), now: NOW + 1_000 })["5m"].trades, { buys: 0, sells: 2 });
  for (const window of FLOW_WINDOWS) for (const past of [0, 1, 59_999, 299_999]) {
    const spanMs = { "5m": 5, "1h": 60, "6h": 360, "24h": 1_440 }[window] * MINUTE;
    const from = windowStart(window, NOW + past) - (NOW + past - spanMs);
    const { stepMs } = FLOW_PAGES[window === "5m" || window === "1h" ? "short" : "long"];
    assert.ok(from >= 0 && from < stepMs, `${window} is its own length, less part of a bucket`);
  }
});

test("a listed coin has no count for a window our record does not reach; a launch's record is its whole life", () => {
  const hour = (read: FlowPage, listed: ListedDay | null) => flow({ pages: both(read), listed })["1h"].trades;
  assert.equal(hour(page(candle(30, 4, 1)), NO_LISTED), null, "half an hour never stands for an hour");
  assert.deepEqual(hour(page(candle(30, 4, 1)), null), { buys: 4, sells: 1 });
  assert.deepEqual(hour(page(candle(61, 9, 9), candle(30, 4, 1)), NO_LISTED), { buys: 4, sells: 1 });
  // A page with no candle at all has no history to tell, for either: it never reads as no trades.
  for (const listed of [null, NO_LISTED]) assert.equal(hour(page(), listed), null);
  // A full page has let go of what came before it, a launch's too.
  assert.equal(hour(page(...Array.from({ length: FLOW_PAGES.short.limit }, (_, at) => candle(50 - at / 2, 1, 0))), null), null);
});

test("the answer with the higher checkpoint stands alone, whichever came last", () => {
  const read = page(candle(90, 9, 9), candle(3, 1, 0, { close: "2" }));
  const framed = { trades: { buys: 5, sells: 2 }, pressure: { bought: 50, sold: 8, buyers: 4, sellers: 1, unpriced: 0, window: "5m" }, move: 120 };
  const paged = { trades: { buys: 1, sells: 0 }, pressure: null, move: 10_000 };
  assert.deepEqual(flow({ pages: both(read), stats: frame() })["5m"], framed, "all of the message's");
  assert.deepEqual(flow({ pages: both({ ...read, checkpoint: 201 }), stats: frame() })["5m"], paged, "all of the page's: its dollars are not known, so none are borrowed");
  assert.deepEqual(flow({ pages: both(read), stats: frame({}, { checkpoint: 99 }) })["5m"], paged);
  assert.deepEqual(flow({ pages: both(read), stats: frame({ buys: null, sells: null }) })["5m"], paged, "a listed coin's message has no windows");
  assert.deepEqual(flow({ pages: both(undefined), stats: frame() })["5m"], framed, "a page on its way holds nothing up");
});

test("one buy never stands for five minutes that hold only a sell", () => {
  // Reviewed at de9c0d352 and a815ad703: the stream was away for 20 seconds, and missed the sell.
  const before = { ...page(candle(90, 1, 0), candle(2, 1, 0)), timestampMs: NOW - 20_000 };
  const after = { ...page(candle(90, 1, 0), candle(2, 0, 1)), checkpoint: 101 };
  assert.deepEqual(flow({ pages: both(before) })["5m"], { trades: { buys: 1, sells: 0 }, pressure: null, move: 0 }, "as it was counted");
  assert.deepEqual(flow({ pages: both(after) })["5m"].trades, { buys: 0, sells: 1 }, "and then as the next answer counts it");
});

test("a late answer says when it was counted, and an old one is a dash in every figure", () => {
  const read = page(candle(1_500, 1, 0), candle(64, 7, 7), candle(3, 0, 1));
  const at = (ms: number, stats: LiveCoinStats | null = null) => {
    const all = flow({ pages: stats ? both(null) : both(read), stats, now: NOW + ms });
    return FLOW_WINDOWS.map((window) => all[window].trades === null ? "—" : all[window].upTo === undefined ? "now" : all[window].upTo === NOW ? "late" : "wrong");
  };
  for (const stats of [null, frame()]) {
    assert.deepEqual(at(MINUTE, stats), ["now", "now", "now", "now"]);
    assert.deepEqual(at(MINUTE + 1, stats), ["late", "late", "now", "now"]);
    assert.deepEqual(at(2.5 * MINUTE + 1, stats), ["—", "late", "now", "now"]);
    assert.deepEqual(at(5 * MINUTE + 1, stats), ["—", "late", "late", "late"]);
    assert.deepEqual(at(FLOW_SERVES_MS + 1, stats), ["—", "—", "—", "—"]);
  }
  assert.deepEqual(flow({ stats: frame(), now: NOW + 3 * MINUTE })["5m"], UNKNOWN);
  assert.deepEqual(flow({ pages: both(undefined) })["5m"], { trades: undefined, pressure: null, move: undefined }, "still reading");
  assert.deepEqual(flow({ pages: both(undefined), stats: frame(), now: NOW + 3 * MINUTE })["5m"].trades, undefined, "an old message does not end the wait");
  assert.deepEqual(flow({})["24h"], UNKNOWN);
});

test("each read is due again before its answer is late", () => {
  // Spread by a fifth, up to ten seconds in the edge's cache, and the page's clock steps by five.
  for (const { everyMs, lateMs } of Object.values(FLOW_PAGES)) assert.ok(everyMs * 1.2 + 15_000 + 2_000 < lateMs);
});

test("a page's move is in dollars, between two closes of that page at the rate of their own buckets", () => {
  const move = (...candles: FlowPage["candles"]) => flow({ pages: both(page(...candles)) })["5m"].move;
  assert.equal(move(candle(40, 1, 0), candle(7, 1, 0, { close: "4" }), candle(2, 1, 0, { close: "5" })), 2_500, "against the last close from before the window");
  assert.equal(move(candle(7, 1, 0, { volumeQuote: 10n, volumeUsd: "10" }), candle(2, 1, 0, { volumeQuote: 40n, volumeUsd: "44" })), 1_000, "the quote coin rose by a tenth");
  assert.equal(move(candle(40, 1, 0)), 0, "a quiet coin has not moved, which is a zero");
  assert.equal(move(candle(2, 1, 0)), null, "a coin with no price that long ago has no move");
  for (const unpriced of [{ volumeUsd: null }, { volumeUsd: "0" }, { volumeQuote: 0n }]) {
    assert.equal(move(candle(7, 1, 0, unpriced), candle(2, 1, 0)), null);
    assert.equal(move(candle(7, 1, 0), candle(2, 1, 0, unpriced)), null, "no price is not a fall to nothing");
  }
});

test("a message's dollars stand only with a price on every side that traded, and its wallets only on the curve", () => {
  const day = (over: Partial<LiveWindow>, top?: Partial<LiveCoinStats>) => flow({ stats: frame(over, top) })["24h"];
  assert.equal(day({ soldUsd: null }).pressure, null);
  assert.equal(day({ soldUsd: "0" }).pressure, null, "sells for $0 have no price: the bar never says 100% buying");
  assert.deepEqual(day({ soldUsd: "0" }).trades, { buys: 5, sells: 2 });
  assert.equal(day({ sells: 0, soldUsd: "0" }).pressure?.sold, 0, "no sells are $0");
  const graduated = day({}, { lifecycle: "migrated" }).pressure!;
  assert.deepEqual([graduated.bought, graduated.buyers, graduated.sellers], [50, null, null]);
  assert.equal(day({ changeBps: null }).move, null);
});

test("a listed coin nobody counted falls back to the DEXes' day, then to its last trades by name", () => {
  const recent = { trades: { buys: 12, sells: 8 }, pressure: { bought: 12, sold: 4, buyers: 2, sellers: 1, unpriced: 0, window: "recent" }, count: 20, at: NOW, live: true };
  const day = { trades: { buys: 30, sells: 10 }, atMs: NOW, checkpoint: 90 };
  const sides = (listed: ListedDay, pages: Record<FlowPageName, FlowPage | null | undefined> = both(null), now = NOW) => flow({ listed, pages, now });
  assert.deepEqual(sides({ day, recent })["24h"], { trades: day.trades, pressure: null, move: null });
  assert.equal(sides({ day, recent }, both(null), NOW + 6 * MINUTE)["24h"].upTo, NOW);
  assert.deepEqual(sides({ day, recent }, both(null), NOW + 11 * MINUTE)["24h"].lastTrades, 20);
  assert.deepEqual(sides({ day: null, recent })["24h"], { trades: recent.trades, pressure: recent.pressure, move: null, lastTrades: 20 });
  assert.equal(sides({ day: null, recent })["1h"].trades, null, "they are no hour's");
  assert.equal(sides({ day: null, recent }, both(undefined))["24h"].trades, undefined, "nothing stands in while the count is read");
  assert.deepEqual(sides({ day, recent }, both(page(candle(1_500, 1, 0), candle(3, 2, 0))))["24h"].trades, { buys: 2, sells: 0 }, "the pools Blast tracks come first");
});

test("a page's day ends at the page's own time, and trades nobody priced leave it partial", () => {
  const read = page(candle(1_500, 9, 9, { volumeUsd: "900" }), candle(1_439, 1, 0, { volumeUsd: "7" }), candle(30, 4, 1, { volumeUsd: null }), candle(1, 1, 0, { volumeUsd: "3" }));
  assert.deepEqual(pageDay(read, NOW + 9 * MINUTE), { usd: "10", partial: true }, "nine minutes later the first bucket is still in it");
  assert.equal(pageDay(read, NOW + FLOW_SERVES_MS + 1), null);
  assert.equal(pageDay(page(candle(30, 1, 1)), NOW), null, "half an hour is no day");
  assert.deepEqual(pageDay(page(candle(1_500, 1, 1), candle(30, 1, 0, { volumeUsd: null })), NOW), { usd: null, partial: true });
});

/** The same numbers each run, and a failure names its round. */
function dice(seed: number) {
  let state = seed;
  return () => (state = (state * 1_664_525 + 1_013_904_223) >>> 0) / 2 ** 32;
}
type Trade = Readonly<{ checkpoint: number; timestampMs: number; side: "buy" | "sell" }>;
const count = (trades: readonly Trade[]) => ({ buys: trades.filter(({ side }) => side === "buy").length, sells: trades.filter(({ side }) => side === "sell").length });

const inside = (made: readonly Trade[], window: FlowWindow, end: number) => made.filter((one) => one.timestampMs >= windowStart(window, end) && one.timestampMs <= end);

const stateOf = ({ trades, upTo }: Readonly<{ trades: unknown; upTo?: number }>) => trades === null ? "unknown" : upTo === undefined ? "now" : "late";

/** Some hundreds of trades at random times, and each page as the server would have answered it at a random moment. */
function randomRound(round: number) {
  const roll = dice(round);
  const now = NOW + Math.floor(roll() * 10 * MINUTE);
  const span = roll() < 0.3 ? 40 * MINUTE : 30 * 60 * MINUTE;
  const made: readonly Trade[] = Array.from({ length: 5 + Math.floor(roll() * 400) }, () => Math.floor(now - span * roll() ** 4)).sort((a, b) => a - b)
    .map((timestampMs, at) => ({ checkpoint: 1_000 + at, timestampMs, side: roll() < 0.5 ? "buy" : "sell" }));
  const read = (name: FlowPageName): FlowPage => {
    const timestampMs = now - Math.floor(roll() * (roll() < 0.5 ? 1 : 12) * MINUTE);
    const { stepMs, limit } = FLOW_PAGES[name];
    const held = made.filter((one) => one.timestampMs <= timestampMs);
    const buckets = Map.groupBy(held, (one) => Math.floor(one.timestampMs / stepMs) * stepMs);
    return { checkpoint: held.at(-1)?.checkpoint ?? 999, timestampMs, candles: [...buckets].map(([bucketStart, trades]) => ({ ...candle(0, 0, 0), bucketStart, ...count(trades) })).slice(-limit) };
  };
  return { now, made, pages: { short: read("short"), long: read("long") } };
}

test("random trades and late answers: every count is the plain count of the window it names", () => {
  const seen = { now: 0, late: 0, unknown: 0 };
  for (let round = 0; round < 400; round++) {
    const { now, made, pages } = randomRound(round);
    const all = flow({ pages, now });
    for (const window of FLOW_WINDOWS) {
      const { trades } = all[window];
      const { timestampMs, candles } = pages[window === "5m" || window === "1h" ? "short" : "long"];
      const name = `round ${round}, ${window}`;
      const old = now - timestampMs > (window === "5m" ? 2.5 : 10) * MINUTE;
      assert.deepEqual(trades, old || candles.length === 0 ? null : count(inside(made, window, timestampMs)), name);
      seen[stateOf(all[window])]++;
    }
  }
  assert.ok(Object.values(seen).every((times) => times > 100), JSON.stringify(seen));
});
