import assert from "node:assert/strict";
import test from "node:test";

import type { PoolTrade } from "@blast/core/modules/launchpad-contract/venue-history.ts";

import { parsePoolCandlePage, type Candle, type PoolCandlePage } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { StreamChartPage } from "./chart-client.ts";
import { applyChartFrame, candlesFromTrades, ChartBackfillRequired, continueLive, livePriceMove, liveTrace, parseChartFrame, wholeSeconds, type ChartFrame } from "./chart-live-model.ts";
import { chartRequest, parseChartControls, parseLiveChartControls, type ChartCandle } from "./chart-model.ts";
import { joinedPage, sumUsd } from "./join-candles.ts";

const POOL = `blast_curve:0x${"11".repeat(32)}`;
const DEPLOYMENT = "ab".repeat(32);
const NOW = 1_790_000_000_000;
const expected = { network: "mainnet" as const, deployment: DEPLOYMENT };
const request = chartRequest({ interval: "1s", range: "all" }, NOW);
const candle = (bucketStart: number, close = "1"): Candle => ({ bucketStart, open: close, high: close, low: close, close, volumeQuote: 7n, volumeMeme: 9n, volumeUsd: null, buys: 1, sells: 0, trades: 1 });
const page = (candles: Candle[] = [candle(NOW)]): PoolCandlePage => ({ poolKey: POOL, source: "curve", venue: "blast_curve", interval: "1s", candles, migration: null });

function wire(checkpoint = 11, at = NOW + 100, price = "2", part = 2) {
  return {
    type: "trade", cursor: `${checkpoint}:1:0:${part}`, checkpoint, timestamp_ms: at,
    provenance: { network: "mainnet", deployment_fingerprint: DEPLOYMENT, checkpoint, timestamp_ms: at, observed_ms: at + 20, lag_ms: 20 },
    trade: { cursor: `${checkpoint}:1:0:0`, timestamp_ms: at, digest: "1".repeat(32), pool_key: POOL, venue: "blast_curve", trader: null, side: "buy", kind: "buy", quote_amount: "18446744073709551615", meme_amount: "3", price, volume_usd: "0.000000000000000001", venue_swap: null },
  };
}

test("1s candles belong to Live; a 1s link on a history range takes that range's interval", () => {
  assert.equal(parseChartControls({ interval: "1s" }).interval, "15m");
  // 3,600 one-second candles do not fit one 2,000-candle page: the hour would be half drawn.
  assert.deepEqual(parseLiveChartControls({ interval: "1s", range: "1h" }), { interval: "1m", range: "1h" });
  assert.deepEqual(chartRequest({ interval: "1s", range: "1h" }, NOW), { interval: "1s", from: NOW - 3_600_000, limit: 2000, capped: true });
});

test("Live links select one-second candles and share one cache key across opening times", () => {
  const live = parseLiveChartControls({ range: "live", interval: "1h" });
  assert.deepEqual(live, { range: "live", interval: "1s" });
  assert.deepEqual(chartRequest(live, NOW), { interval: "1s", limit: 301, capped: false });
  assert.deepEqual(chartRequest(live, NOW + 3_000), chartRequest(live, NOW));
  assert.equal(parseChartControls({ range: "live", interval: "1s" }).range, "all");
});

test("a Live trade without a price adds no candle, and the next one starts at its own price", () => {
  const at = (checkpoint: number, seconds: number, price: string | null) => {
    const frame = parseChartFrame(wire(checkpoint, NOW + seconds * 1_000, price ?? "1"), POOL, expected, null);
    assert.ok(frame.type === "trade");
    return { ...frame.trade, price };
  };
  const [first, next] = candlesFromTrades([at(11, 0, "1"), at(12, 1, null), at(13, 2, "9")]) as ChartCandle[];
  assert.deepEqual([first!.close, first!.trades, first!.breaks], ["1", 1, true]);
  assert.deepEqual([next!.open, next!.high, next!.low, next!.close, next!.breaks], ["9", "9", "9", "9", undefined]);
  const joined = candlesFromTrades([at(11, 0, "1"), at(12, 0, null), at(13, 0, "9")]) as ChartCandle[];
  assert.deepEqual(joined.map(({ open, close, trades, breaks }) => [open, close, trades, breaks]), [["1", "9", 2, true]], "one second stays one candle");
  assert.deepEqual(candlesFromTrades([at(11, 0, null)]), []);
});

test("live trades update the displayed candle until its boundary, then open the next at its close", () => {
  for (const [interval, width] of [["15s", 15_000], ["30s", 30_000], ["30m", 1_800_000], ["12h", 43_200_000]] as const) {
    const at = NOW - NOW % width;
    const settings = { interval, capped: true, limit: 2 };
    const first = applyChartFrame({ ...page([candle(at)]), interval }, parseChartFrame(wire(11, at + width - 1, "3"), POOL, expected, null), settings);
    const next = applyChartFrame(first, parseChartFrame(wire(12, at + width, "2"), POOL, expected, null), settings);
    assert.deepEqual(next.candles.map(c => [c.bucketStart, c.open, c.close, c.trades]), [[at, "1", "3", 2], [at + width, "3", "2", 1]]);
    const trimmed = applyChartFrame(next, parseChartFrame(wire(13, at + 2 * width, "2"), POOL, expected, null), settings);
    assert.equal(trimmed.truncated, true);
    assert.equal(trimmed.candles.length, 2);
  }
});

test("1s updates keep exact prices, u64 volumes, nullable USD sums and separate outer/inner cursors", () => {
  const frame = parseChartFrame(wire(), POOL, expected, null);
  assert.equal(frame.cursor, "11:1:0:2");
  assert.equal(frame.type === "trade" && frame.trade.cursor, "11:1:0:0");
  const priced = { ...page(), candles: page().candles.map((held) => ({ ...held, volumeUsd: "1.5" })) };
  const first = applyChartFrame(priced, frame, request);
  assert.deepEqual(first.candles[0], { bucketStart: NOW, open: "1", high: "2", low: "1", close: "2", volumeQuote: 18446744073709551622n, volumeMeme: 12n, volumeUsd: "1.500000000000000001", buys: 2, sells: 0, trades: 2,
    traded: { high: "2", low: "1" }, lastTrade: { volumeUsd: "0.000000000000000001", quoteAmount: 18446744073709551615n } });
  const raw = wire(12, NOW + 200, "0.000000000000000000000000000000000001");
  raw.trade.side = "sell";
  const next = applyChartFrame(first, parseChartFrame(raw, POOL, expected, null), request);
  assert.equal(next.candles[0].volumeUsd, "1.500000000000000002");
  assert.equal(next.candles[0].low, raw.trade.price);
  assert.equal(next.candles[0].sells, 1);
  assert.equal(page().candles[0].volumeQuote, 7n, "the durable baseline is immutable");
});

// This fails if the open candle keeps the dollars of a part of its trades: its price would be drawn too low.
test("the open candle has dollars only while every one of its trades has them", () => {
  const trade = (checkpoint: number, at: number, usd: string | null) => {
    const raw = wire(checkpoint, at);
    return parseChartFrame({ ...raw, trade: { ...raw.trade, volume_usd: usd } }, POOL, expected, null);
  };
  const dollars = (held: string | null, ...trades: (string | null)[]) =>
    trades.reduce((shown, usd, at) => applyChartFrame(shown, trade(11 + at, NOW + 100 + at, usd), request), page([{ ...candle(NOW), volumeUsd: held }])).candles[0].volumeUsd;
  assert.equal(dollars("4", "2", "1.5"), "7.5");
  assert.equal(dollars(null, "2", "1.5"), null, "a graduated presale's stored candle has none");
  assert.equal(dollars("4", null, "1.5"), null, "one trade without a price");
  const second = applyChartFrame(page(), trade(11, NOW + 1_000, "2"), request);
  assert.equal(second.candles[1].volumeUsd, "2", "a new candle starts with its first trade's");
  assert.deepEqual((second.candles[1] as ChartCandle).lastTrade, { volumeUsd: "2", quoteAmount: 18446744073709551615n }, "what its close was worth when it traded");
});

test("a new second opens at the previous close across gaps and never fills empty seconds", () => {
  const next = applyChartFrame(page(), parseChartFrame(wire(11, NOW + 3_100, "2"), POOL, expected, null), request);
  assert.deepEqual(next.candles.map((item) => [item.bucketStart, item.open, item.high, item.low]), [[NOW, "1", "1", "1"], [NOW + 3000, "1", "2", "1"]]);
  assert.equal(next.candles.length, 2);
  assert.throws(() => applyChartFrame(page([]), parseChartFrame(wire(), POOL, expected, null), { ...request, from: NOW }), ChartBackfillRequired);
  assert.equal(applyChartFrame(page([]), parseChartFrame(wire(), POOL, expected, null), request).candles[0].open, "2");
});

test("fills and unpriced trades add no candles or volumes; pages stay bounded", () => {
  const raw = wire();
  raw.trade.kind = "opening_round_fill";
  assert.deepEqual(applyChartFrame(page(), parseChartFrame(raw, POOL, expected, null), request), page());
  const original = page([candle(NOW - 1000), candle(NOW)]);
  const next = applyChartFrame(original, parseChartFrame(wire(11, NOW + 1000), POOL, expected, null), { ...request, limit: 2 });
  assert.deepEqual(next.candles.map((item) => item.bucketStart), [NOW, NOW + 1000]);
});

test("derived intervals use engine UTC/Monday buckets and never use the attached open 1m candle", () => {
  const monday = Date.UTC(2026, 9, 26);
  const raw = { ...wire(11, monday + 1000), candle: { bucket_start: 999 } };
  const week: PoolCandlePage = { ...page([candle(monday - 7 * 86_400_000)]), interval: "1w" };
  const next = applyChartFrame(week, parseChartFrame(raw, POOL, expected, null), chartRequest({ interval: "1w", range: "all" }, monday));
  assert.equal(next.candles.at(-1)?.bucketStart, monday);
  assert.equal(next.candles.at(-1)?.open, "1");
});

test("candle_closed replaces the engine interval authoritatively without adding volumes twice", () => {
  const at = Math.floor(NOW / 60_000) * 60_000;
  const raw = wire(12, at + 60_000);
  const closed = { type: "candle_closed", cursor: raw.cursor, checkpoint: raw.checkpoint, timestamp_ms: raw.timestamp_ms, provenance: raw.provenance, pool_key: POOL, interval: "1m", candle: { bucket_start: at, interval: "1m", open: "1", high: "3", low: "1", close: "3", volume_quote: "100", volume_meme: "200", volume_usd: null, buys: 2, sells: 0, trades: 2 } };
  const minute: PoolCandlePage = { ...page([candle(at)]), interval: "1m" };
  const frame = parseChartFrame(closed, POOL, expected, null);
  const next = applyChartFrame(minute, frame, chartRequest({ interval: "1m", range: "all" }, NOW));
  assert.equal(next.candles[0].volumeQuote, 100n);
  assert.equal(next.candles[0].close, "3");
  assert.deepEqual(applyChartFrame(next, frame, chartRequest({ interval: "1m", range: "all" }, NOW)), next);
  assert.deepEqual(applyChartFrame(page(), frame, request), page(), "a minute close is not a one-second candle");
  assert.throws(() => parseChartFrame({ ...closed, interval: "1s" }, POOL, expected, null));
});

// This fails if a joined candle keeps a high, a low or money that its corrected part no longer has.
test("a shorter candle the server closes, or closes again, makes the one joined from it anew", () => {
  for (const [interval, part, width] of [["30m", "15m", 900_000], ["12h", "4h", 14_400_000]] as const) {
    const whole = interval === "30m" ? 2 * width : 3 * width, at = Math.floor(NOW / whole) * whole;
    const settings = { interval, capped: true, limit: 10 } as const;
    const close = (start: number, high: string, end: string, more: Readonly<{ volume?: string; interval?: string }> = {}) => {
      const { volume = "7" } = more, checkpoint = 12, now = start + width;
      return parseChartFrame({ type: "candle_closed", cursor: `${checkpoint}:0:0:0`, checkpoint, timestamp_ms: now, provenance: { ...wire(checkpoint, now).provenance }, pool_key: POOL, interval: more.interval ?? part,
        candle: { bucket_start: start, interval: more.interval ?? part, open: "1", high, low: "1", close: end, volume_quote: volume, volume_meme: "9", volume_usd: null, buys: 1, sells: 0, trades: 1 } }, POOL, expected, null);
    };
    const read = joinedPage({ ...page([candle(at)]), interval: part }, interval);
    const first = applyChartFrame(read, close(at, "3", "1", { volume: "10" }), settings);
    const drawn = ({ candles }: StreamChartPage) => candles.map((c) => [c.bucketStart, c.open, c.high, c.low, c.close, c.volumeQuote, c.trades]);
    assert.deepEqual(drawn(first), [[at, "1", "3", "1", "1", 10n, 1]]);
    const second = applyChartFrame(first, parseChartFrame(wire(13, at + width, "2"), POOL, expected, null), settings);
    assert.deepEqual(drawn(second), [[at, "1", "3", "1", "2", 18446744073709551625n, 2]], "a trade in its next part is counted once");
    const corrected = applyChartFrame(second, close(at, "2", "1", { volume: "20" }), settings);
    assert.deepEqual(drawn(corrected), [[at, "1", "2", "1", "2", 18446744073709551635n, 2]], "the corrected high and money, and the trade after it");
    const bought = { ...candle(at + width, "2"), open: "1", low: "1", volumeQuote: 18446744073709551615n, volumeMeme: 3n, volumeUsd: "0.000000000000000001" };
    const again = joinedPage({ ...page([{ ...candle(at), high: "2", volumeQuote: 20n }, bought]), interval: part }, interval);
    assert.deepEqual(drawn(corrected), drawn(again), "what a new read would draw");
    assert.throws(() => applyChartFrame(second, close(at, "3", "3"), settings), ChartBackfillRequired, "the next part opened elsewhere");
    assert.equal(applyChartFrame(second, close(at - whole, "3", "2"), settings), second, "older than what is drawn");
    assert.equal(applyChartFrame(second, close(at, "3", "2", { interval: "5m" }), settings), second, "another size says nothing here");
    assert.throws(() => applyChartFrame(second, close(at + whole, "2", "1"), settings), ChartBackfillRequired, "trades nobody here saw");
    assert.throws(() => applyChartFrame(first, close(at + width, "1", "1"), settings), ChartBackfillRequired, "nor inside the newest candle");
    const kept = applyChartFrame(second, parseChartFrame(wire(14, at + whole, "2"), POOL, expected, null), { ...settings, limit: 1 });
    assert.deepEqual([kept.candles.length, kept.parts!.length], [1, 1], "parts leave with their candle");
    assert.throws(() => applyChartFrame({ ...page([candle(at)]), interval }, close(at, "3", "1"), settings), ChartBackfillRequired, "a page without its parts is read again");
  }
});

test("money that moved for no dollars leaves the dollars of a sum unknown", () => {
  const paid = (volumeUsd: string | null, volumeQuote = 7n) => ({ volumeUsd, volumeQuote });
  assert.equal(sumUsd(paid("100"), paid("0")), null, "half the dollars over all the volume would halve the price");
  assert.equal(sumUsd(paid("0.000"), paid("100")), null);
  assert.equal(sumUsd(paid("100"), paid(null)), null);
  assert.equal(sumUsd(paid("1.5"), paid("2.25")), "3.75");
  assert.equal(sumUsd(paid("0", 0n), paid("2")), "2");
  assert.equal(sumUsd(paid("2"), paid(null, 0n)), "2", "no money needs no dollars");
});

test("foreign deployments, pools, malformed envelopes and migration crossing cannot alter candles", () => {
  const raw = wire();
  assert.throws(() => parseChartFrame(raw, POOL, { ...expected, deployment: "cd".repeat(32) }, null));
  assert.throws(() => parseChartFrame({ ...raw, cursor: "12:0:0:0" }, POOL, expected, null));
  assert.throws(() => parseChartFrame({ ...raw, trade: { ...raw.trade, pool_key: `blast_curve:0x${"22".repeat(32)}` } }, POOL, expected, null));
  const migrated = { ...page(), migration: { cursor: "11:0:0:0", timestampMs: NOW, curvePoolKey: POOL, venuePoolKey: null } };
  assert.throws(() => applyChartFrame(migrated, parseChartFrame(raw, POOL, expected, migrated.migration), request), ChartBackfillRequired);
  const body = { interval: "1s", candles: [], migration: null };
  assert.deepEqual(parsePoolCandlePage(POOL, "1s", body).candles, []);
});

const ROUND = { duration_ms: "3600000", starts_at_ms: String(NOW), ends_at_ms: String(NOW + 3_600_000), total_committed_quote: "18446744073709551615", bidder_count: 4, settlement: null, delivered_count: 0, undelivered_count: 4, state: "open" };
function roundWire(checkpoint = 11, round: Record<string, unknown> = ROUND, poolKey = POOL) {
  const at = NOW + 100;
  return { type: "opening_round", cursor: `${checkpoint}:3:0:0`, checkpoint, timestamp_ms: at, pool_key: poolKey, opening_round: round, provenance: { network: "mainnet", deployment_fingerprint: DEPLOYMENT, checkpoint, timestamp_ms: at, observed_ms: at + 20, lag_ms: 20 } };
}

test("an opening round frame parses its round and never touches candles or requires backfill", () => {
  const frame = parseChartFrame(roundWire(), POOL, expected, null);
  assert.equal(frame.type, "opening_round");
  assert.equal(frame.type === "opening_round" && frame.openingRound.bidderCount, 4);
  assert.equal(frame.type === "opening_round" && frame.openingRound.totalCommittedQuote, 18446744073709551615n);
  const before = page();
  assert.equal(applyChartFrame(before, frame, request), before);
  assert.throws(() => parseChartFrame(roundWire(11, { ...ROUND, undelivered_count: 3 }), POOL, expected, null));
  assert.throws(() => parseChartFrame(roundWire(11, ROUND, `blast_curve:0x${"22".repeat(32)}`), POOL, expected, null));
  assert.throws(() => parseChartFrame({ ...roundWire(), cursor: "12:3:0:0" }, POOL, expected, null));
});

test("the Live tape applies an execution once and agrees with a clean tape fetch", () => {
  const earlier = parseChartFrame(wire(11, NOW - 101, "1"), POOL, expected, null);
  const next = parseChartFrame(wire(12, NOW + 375, "2"), POOL, expected, null);
  assert.ok(earlier.type === "trade" && next.type === "trade");
  const liveRequest = chartRequest({ interval: "1s", range: "live" }, NOW);
  const liveTrades = [earlier.trade];
  const before = { ...page(candlesFromTrades(liveTrades)), liveTrades };
  const after = applyChartFrame(before, next, liveRequest);
  assert.equal(applyChartFrame(after, next, liveRequest), after);
  assert.deepEqual(after.liveTrades, [earlier.trade, next.trade]);
  assert.deepEqual(after.candles, candlesFromTrades([earlier.trade, next.trade]));
});

// This fails if a second busier than the tape holds loses its open, its high or its volume, or a full tape redraws old candles.
test("a busy coin's candles outlive the tape they came from", () => {
  const liveRequest = chartRequest({ interval: "1s", range: "live" }, NOW);
  let live: ReturnType<typeof page> & { liveTrades?: readonly PoolTrade[] } = { ...page([]), liveTrades: [] };
  const second = Math.ceil(NOW / 1_000) * 1_000;
  for (let index = 0; index < 450; index++) {
    // 150 trades a second for three seconds. The very first is the highest.
    const frame = parseChartFrame(wire(11 + index, second + Math.floor(index / 150) * 1_000 + index % 150, index === 0 ? "9" : "2"), POOL, expected, null);
    const next = applyChartFrame(live, frame, liveRequest) as typeof live;
    if (live.candles.length > 1) assert.equal(next.candles[0], live.candles[0], "a finished candle is never made again");
    live = next;
  }
  assert.equal(live.liveTrades!.length, 200);
  assert.deepEqual(live.candles.map(({ high, open, trades }) => [open, high, trades]), [["9", "9", 150], ["2", "2", 150], ["2", "2", 150]]);
});

test("the Live trace holds confirmed prices to the coverage edge and breaks at an unpriced execution", () => {
  const at = (frame: ReturnType<typeof parseChartFrame>) => { assert.ok(frame.type === "trade"); return frame.trade; };
  const before = at(parseChartFrame(wire(10, NOW - 10_000, "1"), POOL, expected, null));
  const traded = at(parseChartFrame(wire(11, NOW + 1_000, "2"), POOL, expected, null));
  const unpriced = { ...at(parseChartFrame(wire(12, NOW + 2_000, "3"), POOL, expected, null)), price: null };
  assert.deepEqual(liveTrace([before, traded], NOW, NOW + 5_000), [
    { timestampMs: NOW, price: "1" }, { timestampMs: NOW + 1_000, price: "2" }, { timestampMs: NOW + 5_000, price: "2" },
  ]);
  assert.deepEqual(liveTrace([before, traded, unpriced], NOW, NOW + 5_000).slice(-2), [
    { timestampMs: NOW + 1_999.5, price: "2" }, { timestampMs: NOW + 2_000, price: null },
  ], "nothing is drawn after a price the tape cannot confirm");
  assert.deepEqual(liveTrace([{ ...before, price: null }], NOW, NOW + 5_000), [], "no confirmed price, no trace");
  assert.deepEqual(liveTrace([before], NOW, NOW - 1), [], "coverage that ends before the window draws nothing");
});

test("a cut list of trades draws only the seconds it holds whole", () => {
  const second = Math.ceil(NOW / 1_000) * 1_000;
  const trades = [[0, "3"], [900, "4"], [1_000, "5"], [2_000, "6"]].map(([at, price], index) => {
    const frame = parseChartFrame(wire(11 + index, second + Number(at), String(price)), POOL, expected, null);
    assert.ok(frame.type === "trade");
    return frame.trade;
  });
  assert.equal(wholeSeconds(trades, false).length, 3);
  assert.deepEqual(wholeSeconds(trades, true).map(({ open, close }) => [open, close]), [["4", "5"], ["5", "6"]]);
  const [only] = wholeSeconds(trades.slice(0, 2), true);
  assert.deepEqual([only?.open, only?.high, only?.low, only?.close, only?.volumeQuote, only?.trades], ["4", "4", "4", "4", 0n, 0], "of a list inside one second only the last price is sure");
  const held: StreamChartPage = { poolKey: POOL, venue: "blast_curve", source: "curve", interval: "1s", migration: null, liveTrades: trades.slice(0, 1), truncated: true, candles: wholeSeconds(trades.slice(0, 1), true) };
  const last = applyChartFrame(held, { type: "trade", poolKey: POOL, checkpoint: 12, cursor: trades[1]!.cursor, trade: trades[1]! } as ChartFrame, { interval: "1s", capped: false }).candles.at(-1);
  assert.deepEqual([last?.open, last?.high, last?.close, last?.trades], ["4", "4", "4", 0], "nor is it with one more trade in that second");
  assert.deepEqual(last && "lastTrade" in last && last.lastTrade, { volumeUsd: trades[1]!.volumeUsd, quoteAmount: trades[1]!.quoteAmount }, "whose dollars are its close");
});

test("a new read of Live goes on from the candles it meets, and stands alone where it does not", () => {
  const second = Math.ceil(NOW / 1_000) * 1_000;
  const trades = ["9", "3", "4", "5", "6"].map((price, index) => {
    const frame = parseChartFrame(wire(11 + index, second + index * 400, price), POOL, expected, null);
    assert.ok(frame.type === "trade");
    return frame.trade;
  });
  const page = (from: number, to: number, truncated = false): StreamChartPage => {
    const liveTrades = trades.slice(from, to);
    return { poolKey: POOL, venue: "blast_curve", source: "curve", interval: "1s", migration: null, liveTrades, truncated, candles: wholeSeconds(liveTrades, truncated) };
  };
  const joined = continueLive(page(0, 3), page(1, 5, true));
  assert.deepEqual(joined.candles, page(0, 5).candles, "the first second keeps its high, and what came since is added once");
  assert.deepEqual(joined.liveTrades, page(1, 5).liveTrades);
  const later = page(3, 5, true);
  assert.equal(continueLive(page(0, 3), later), later, "a gap");
  const other = { ...page(0, 3), liveTrades: [trades[1]!, trades[2]!].map((trade, index) => index ? trade : { ...trade, cursor: trades[0]!.cursor }) };
  const read = page(1, 5, true);
  assert.equal(continueLive(other, read), read, "the page had missed a trade the read has");
  assert.equal(continueLive(null, read), read);
  const corrected = { ...read, liveTrades: read.liveTrades!.map((trade, index) => index ? trade : { ...trade, price: null }) };
  assert.equal(continueLive(page(0, 3), corrected), corrected, "a price that was corrected");
  const recounted = { ...read, liveTrades: read.liveTrades!.map((trade, index) => index ? trade : { ...trade, quoteAmount: trade.quoteAmount + 1n }) };
  assert.equal(continueLive(page(0, 3), recounted), recounted, "or a volume");
  const moved = { ...read, liveTrades: read.liveTrades!.map((trade, index) => index ? trade : { ...trade, timestampMs: trade.timestampMs - 1 }) };
  assert.equal(continueLive(page(0, 3), moved), moved, "or a time");
  const whole = { ...page(0, 3), truncated: false };
  assert.equal(continueLive(page(1, 3, true), whole), whole, "every trade there is, with one the page had missed");
});

test("Live compares consecutive execution prices, even for buys in the same candle", () => {
  const buy = (price: string | null) => ({ kind: "buy", price } as const);
  const rising = [buy("100"), buy("110")];
  assert.equal(livePriceMove(rising), "up");
  assert.equal(livePriceMove([...rising, buy("105")]), "down");
  assert.equal(livePriceMove([...rising, buy("110.00")]), "flat");
  assert.equal(livePriceMove([...rising, { kind: "opening_round_fill", price: "99" }]), "up");
  assert.equal(livePriceMove([...rising, buy(null), buy("105")]), null);
  assert.equal(livePriceMove([buy("105")]), null, "another pool starts with no comparison");
  assert.equal(livePriceMove(undefined), null);
});
