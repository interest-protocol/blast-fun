import assert from "node:assert/strict";
import { test } from "node:test";

import { coinStatsFrameSchema, type CoinStatsFrame } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import { liveCoinStats, liveMove, streamedMove, newerStats, statsAfterRead } from "./live-coin.ts";

const COIN = `0x${"a".repeat(64)}::meme::MEME`;
const POOL = "cetus:0x51e883ba7c0b566a26cbc8a94cd33eb0abd418a77cc1e60ad22fd9b1f29cd2ab";

/**
 * A frame as the hub hands it over: parsed by `coinStatsFrameSchema` first
 * (`market-stream-hub.ts:1291`), because that is the only way a listener ever receives one.
 * Parsing here rather than casting is the point -- it keeps these cases honest about what can
 * actually reach the decoder.
 */
function frame(checkpoint: number, extra: Record<string, unknown> = {}): CoinStatsFrame {
  return coinStatsFrameSchema.parse({
    type: "coin_stats", coin: COIN, pool_key: POOL, checkpoint, timestamp_ms: 1,
    cursor: "1:0:0:0", provenance: {}, ...extra,
  });
}

const EMPTY_WINDOW = { buyers: null, sellers: null, buys: null, sells: null, trades: null, volumeUsd: null, boughtUsd: null, soldUsd: null, ownRates: false, unpriced: null, changeBps: null };
const EMPTY_HEALTH = { top10Bps: null, devBps: null, devSold: null, devBoughtBps: null, devSoldBps: null, sniperBps: null, insiderBps: null, bundledBps: null, top25Bps: null, curveBps: null };

// The wire type for a signed figure allows 80 characters, and the page draws these as percentages.
// `bpsOrNull` -- the same helper Home's lanes decode with -- rejects anything past a safe integer or
// outside the contract's own range, so a reader that sends nonsense draws no figure rather than an
// absurd one. The bound was a regex here before the frame decoder replaced it, and for a while
// nothing replaced the regex.
test("a move outside the contract's range is no move at all, not a number the page would draw", () => {
  const change = (value: string) => liveCoinStats(frame(7, { market: { change_24h_bps: value } })).changeBps;
  assert.equal(change("-2124"), -2124);
  assert.equal(change("1000000000"), 1_000_000_000, "the contract's own ceiling still reads");
  assert.equal(change("1000000001"), null, "one past it does not");
  assert.equal(change("9".repeat(80)), null, "and neither does a figure past a safe integer");
  // A string that is not a number at all is the schema's job, not this one, and it does it: the
  // frame is rejected whole before any of it reaches the page. That is the right layer for a
  // malformed field, which is why the decoder is only asked about range here.
  assert.throws(() => change("not-a-number"), /Invalid string/);
});

test("a coin_stats frame gives the page its numbers, the whole frame's worth", () => {
  // The day's volume is `volume_24h` (curve trades plus DEX swaps) with its completeness; the tape's own sum never stands in.
  const stats = liveCoinStats(frame(7, {
    lifecycle: "migrated", holders: 1_204, progress_bps: 6_200, price: "0.5",
    market: { fdv_usd: "1250000.5", market_cap_usd: "840000", change_24h_bps: "-2124" },
    window_24h: { volume_usd: "99", trades: 3 },
    volume_24h: { usd: "8400.25", usd_complete: false },
    health: { top10_bps: "1873", top25_bps: "2610", dev_bps: "250", dev_sold: false, sniper_bps: "40", insider_bps: "12", bundled_bps: "8", reserves: [{ label: "curve", bps: "7100" }, { label: "pool", bps: "200" }] },
    windows: {
      "5m": { buyers: 4, sellers: 1, buys: 9, sells: 2, trades: 11, volume_usd: "512.00", change_bps: "180" },
      "6h": { buyers: 36, sellers: 15, buys: 74, sells: 23, trades: 97, volume_usd: "11000.00", change_bps: "322" },
      "1h": { buyers: 31, sellers: 12, buys: 60, sells: 20, trades: 80, volume_usd: "9100.00", change_bps: "-45" },
      "24h": { buyers: 420, sellers: 190, buys: 900, sells: 410, trades: 1310, volume_usd: "8400.25", change_bps: "-2124" },
    },
  }));
  assert.equal(stats.marketCapUsd, "840000");
  assert.equal(stats.progressBps, 6_200);
  assert.equal(stats.holdersUnavailable, false);
  // The four figures the page polled for while the decoder was dropping them.
  assert.equal(stats.windows["24h"].buyers, 420, "wallets that bought, not buys");
  assert.equal(stats.health.top10Bps, 1873, "basis points, as a number: the schema floors the reader's string");
  // Without this, 1873 bps is the ten largest wallets' share of a supply that is 71% curve.
  assert.equal(stats.health.curveBps, 7100, "the curve's own share, which Home's read cannot answer");
  assert.deepEqual([stats.health.devBps, stats.health.devSold], [250, false]);
  assert.equal(stats.windows["5m"].changeBps, 180);
  assert.deepEqual(stats, {
    poolKey: POOL, checkpoint: 7, asOfMs: 1, price: "0.5", lifecycle: "migrated", holders: 1_204, holdersUnavailable: false,
    holderRead: { holders: 1_204, checkpoint: 7, atMs: 1 }, tradedSinceMs: 0, quoteUsd: null,
    fdvUsd: "1250000.5", marketCapUsd: "840000", progressBps: 6_200, curveUsd: null,
    health: { top10Bps: 1873, top25Bps: 2610, devBps: 250, devSold: false, devBoughtBps: null, devSoldBps: null, sniperBps: 40, insiderBps: 12, bundledBps: 8, curveBps: 7100 },
    windows: {
      "5m": { buyers: 4, sellers: 1, buys: 9, sells: 2, trades: 11, volumeUsd: "512.00", boughtUsd: null, soldUsd: null, ownRates: false, unpriced: null, changeBps: 180 },
      "6h": { buyers: 36, sellers: 15, buys: 74, sells: 23, trades: 97, volumeUsd: "11000.00", boughtUsd: null, soldUsd: null, ownRates: false, unpriced: null, changeBps: 322 },
      "1h": { buyers: 31, sellers: 12, buys: 60, sells: 20, trades: 80, volumeUsd: "9100.00", boughtUsd: null, soldUsd: null, ownRates: false, unpriced: null, changeBps: -45 },
      "24h": { buyers: 420, sellers: 190, buys: 900, sells: 410, trades: 1310, volumeUsd: "8400.25", boughtUsd: null, soldUsd: null, ownRates: false, unpriced: null, changeBps: -2124 },
    },
    volumeUsd: "8400.25", volumeComplete: false, changeBps: -2124,
  });
});

// This fails if the stream's move stands for ever, or is of another moment or another dollar rate than the price on screen.
test("the stream's move over a period is taken to the price on screen and ends two minutes after its frame", () => {
  const DAY = 86_400_000;
  // From $1 to 0.5 SUI at $2.02.
  const stats = liveCoinStats(frame(7, { price: "0.5", quote_usd: { price: "202", expo: -2, publish_time: 1, age_ms: 0 }, market: { change_24h_bps: "100" } }));
  assert.equal(stats.quoteUsd, "2.02");
  const shown = (price: string, rate: string | null, more = {}, timestampMs = 1) => ({ rate, usd: rate, asOfMs: timestampMs, close: { poolKey: POOL, price, cursor: null, provenance: { checkpoint: 8, timestampMs }, ...more } }) as never;
  const move = (at: Parameters<typeof streamedMove>[2], now = 1) => streamedMove(liveMove(stats, "24h"), DAY, at, now);
  assert.equal(move(null), 100);
  assert.equal(move(shown("0.5", "2.02")), 100);
  // Reviewed at eeb7f45fd: $0.99 stood beside +1%, because the coin's price in SUI was the same.
  assert.equal(move(shown("0.5", "1.98")), -100, "SUI fell");
  assert.equal(move(shown("0.5", "2.06")), 300, "SUI rose");
  assert.equal(move(shown("0.49", "2.02")), -102, "a trade");
  assert.equal(move(shown("0.505", "2")), 100, "a trade and a rate that cancel out");
  assert.equal(move(shown("0.5", null)), null, "no dollar rate");
  for (const rate of ["1.98", "2.06"]) {
    assert.equal(move(shown("0.5", rate, { behindFence: true }, -DAY)), null, `a price from before the day, at $${rate}`);
    assert.notEqual(move(shown("0.5", rate, { behindFence: true }, 1 - DAY)), null, "one from its start");
    assert.notEqual(move(shown("0.5", rate, {}, -DAY)), null, "a confirmed price is the price now");
  }
  assert.equal(move(shown("0.5", "2.02", { poolKey: "cetus:0x2" })), undefined, "another pool's price");
  assert.equal(streamedMove({ ...stats, changeBps: 100, quoteUsd: null }, DAY, shown("0.5", "2.02"), 1), undefined, "a frame without its rate");
  assert.equal(move(null, 120_000), 100);
  assert.equal(move(null, 120_001), null, "too old: it says no move, and no older answer stands in");
  assert.equal(move(shown("0.5", "2.02", {}, 120_001)), null, "a price from two minutes later");
  assert.equal(streamedMove({ ...stats, changeBps: null }, DAY, null, 1), undefined);
});

test("a curve's money is what buyers paid in, in dollars", () => {
  const paid = { liquidity_quote: "3000000000", quote_decimals: "9", quote_usd: { price: "2", expo: 0, publish_time: 1, age_ms: 0 } };
  assert.equal(Number(liveCoinStats(frame(7, paid)).curveUsd), 6);
});

test("a frame that carries none of it answers null, never a zero", () => {
  const bare = liveCoinStats(frame(7, { window_24h: null }));
  assert.deepEqual(bare.health, EMPTY_HEALTH);
  assert.deepEqual(bare.windows, { "5m": EMPTY_WINDOW, "1h": EMPTY_WINDOW, "6h": EMPTY_WINDOW, "24h": EMPTY_WINDOW });
  assert.deepEqual([bare.holders, bare.progressBps, bare.marketCapUsd, bare.changeBps], [null, null, null, null]);
  // Volume's completeness is the one figure that reads true when absent: nothing partial was claimed.
  assert.deepEqual([bare.volumeUsd, bare.volumeComplete], [null, true]);
  // Today's frame still sends only `window_24h`; the day's volume is `volume_24h` alone.
  assert.equal(liveCoinStats(frame(7, { window_24h: { volume_usd: "8400.25" } })).volumeUsd, null);
  assert.equal(liveCoinStats(frame(7, { holders_unavailable: true })).holdersUnavailable, true,
    "the reader could not count: that is not zero holders");
});

/**
 * The decoder validates nothing, so this is where the guard has to be proved. These are the cases
 * the hand-written decoder used to reject one field at a time; the schema the hub actually runs
 * rejects the whole frame, which is stricter.
 */
test("the hub's schema refuses a frame the decoder would otherwise have to", () => {
  const bad = (extra: Record<string, unknown>) =>
    coinStatsFrameSchema.safeParse({ type: "coin_stats", coin: COIN, pool_key: POOL, checkpoint: 7, timestamp_ms: 1, cursor: "1:0:0:0", provenance: {}, ...extra }).success;
  assert.equal(bad({ holders: -1 }), false, "a negative count");
  assert.equal(bad({ market: { fdv_usd: "1e9" } }), false, "an amount that is not a decimal string");
  assert.equal(bad({ market: { change_24h_bps: 12 } }), false, "a move sent as a number, not the reader's string");
  assert.equal(bad({ progress_bps: 10_001 }), false, "past a whole curve");
  assert.equal(coinStatsFrameSchema.safeParse({ ...{ type: "price" }, coin: COIN, pool_key: POOL, checkpoint: 7, timestamp_ms: 1, cursor: "1:0:0:0", provenance: {} }).success, false, "another frame's type");
  assert.equal(coinStatsFrameSchema.safeParse(null).success, false);
  // A health block that does not parse drops alone, and never costs the frame its other figures.
  const salvaged = coinStatsFrameSchema.safeParse({ type: "coin_stats", coin: COIN, pool_key: POOL, checkpoint: 7, timestamp_ms: 1, cursor: "1:0:0:0", provenance: {}, holders: 5, health: { top10_bps: "nonsense" } });
  assert.equal(salvaged.success, true);
  assert.equal(salvaged.success && liveCoinStats(salvaged.data).holders, 5);
});

test("the newest stats win, and a stats frame never shows behind the page's own read", () => {
  const older = liveCoinStats(frame(5))!;
  const newer = liveCoinStats(frame(9))!;
  assert.equal(newerStats(newer, older), newer);
  assert.equal(newerStats(older, newer).checkpoint, newer.checkpoint);
  assert.equal(newerStats(null, older), older);
  assert.equal(statsAfterRead(newer, 9), null);
  assert.equal(statsAfterRead(newer, 8), newer);
  assert.equal(statsAfterRead(newer, null), newer);
  assert.equal(statsAfterRead(null, 8), null);
});

test("a holder count and the proof of a trade outlive the frames that say nothing of them, with their own dates", () => {
  const day = 86_400_000;
  const at = 10 * day;
  const next = (checkpoint: number, extra: Record<string, unknown> = {}) => liveCoinStats(frame(checkpoint, { timestamp_ms: at + checkpoint, ...extra }));
  const counted = next(101, { health: { holders: 1 }, volume_24h: { usd: "9" } });
  assert.deepEqual([counted.holderRead, counted.tradedSinceMs], [{ holders: 1, checkpoint: 101, atMs: at + 101 }, at + 101 - day]);
  const priced = newerStats(counted, next(102, { price: "1" }));
  assert.deepEqual([priced.checkpoint, priced.holderRead, priced.tradedSinceMs], [102, counted.holderRead, counted.tradedSinceMs]);
  assert.deepEqual(newerStats(priced, next(103, { holders_unavailable: true })).holderRead, { holders: null, checkpoint: 103, atMs: at + 103 });
  assert.equal(next(1, { windows: { "24h": { trades: 1 } } }).tradedSinceMs, at + 1 - day, "a count alone proves a trade");
  assert.equal(next(1, { windows: { "24h": { trades: 0, volume_usd: "0" } } }).tradedSinceMs, 0);
  assert.equal(next(1, { volume_5m: { usd: "2", usd_complete: true } }).tradedSinceMs, at + 1 - 300_000);
  assert.equal(next(1, { pool_key: `blast_curve:0x${"1".repeat(64)}`, volume_5m: { usd: "2", usd_complete: true } }).tradedSinceMs, 0, "a curve's 5 min volume counts tiny trades");
  assert.equal(next(1, { pool_key: `blast_curve:0x${"1".repeat(64)}`, windows: { "1m": { volume_usd: "0.02" } } }).tradedSinceMs, 0, "and so does its volume in every window");
});

// This fails if a frame without a period's move forgets the last one, or lends it its own time and price.
test("each period's last move outlives the frames without it, with its own frame's time and price", () => {
  const says = (checkpoint: number, price: string, windows: object) => liveCoinStats(frame(checkpoint, { timestamp_ms: checkpoint, price, windows }));
  const move = (bps: string) => ({ change_bps: bps });
  const first = says(1, "1", { "1h": move("100"), "6h": move("600") });
  const third = [says(2, "2", { "6h": move("620") }), says(3, "3", {})].reduce(newerStats, first);
  assert.deepEqual((["1h", "6h", "5m"] as const).map((period) => { const last = liveMove(third, period); return last && [last.checkpoint, last.asOfMs, last.price, last.changeBps]; }), [[1, 1, "1", 100], [2, 2, "2", 620], undefined]);
  // A frame that comes late counts only for a period whose last move is older still.
  const late = newerStats(third, says(2, "2", { "1h": move("120"), "6h": move("999") }));
  assert.deepEqual([late.checkpoint, liveMove(late, "1h")?.changeBps, liveMove(newerStats(late, says(1, "1", { "1h": move("100") })), "1h")?.changeBps], [3, 120, 120]);
});

test("a window's buys and sells are in dollars only with the quote coin's price and decimals", () => {
  const windows = { "24h": { buy_quote: "6000000000", sell_quote: "2000000000", buyers: 2, sellers: 1 } };
  const quote_usd = { price: "15", expo: -1, publish_time: 1, age_ms: 0 };
  const day = (more: object) => { const { boughtUsd, soldUsd } = liveCoinStats(frame(7, { windows, ...more })).windows["24h"]; return [boughtUsd, soldUsd].map((usd) => usd && Number(usd)); };
  assert.deepEqual(day({ quote_usd, quote_decimals: "9" }), [9, 3]);
  assert.deepEqual(day({ quote_usd }), [null, null]);
  assert.deepEqual(day({ quote_decimals: "9" }), [null, null]);
});
