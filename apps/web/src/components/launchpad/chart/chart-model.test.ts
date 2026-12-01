import assert from "node:assert/strict";
import test from "node:test";

import { candleBucketStart, type Candle, type MigratedChart, type MigrationMarker, type PoolCandlePage } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { Provenance } from "@blast/core/modules/launchpad-contract/read.ts";

import { afterChartRead, candleGaps, denseInterval, chartRequest, chartSearch, fitControls, initialChart, linkedInterval, linkedRange, parseChartControls, preferredChartControls, quietRange, rangeIntervals } from "./chart-model.ts";

import { ContextRetry, fitContextCandidate } from "./chart-context-read.ts";
import { canWidenPool, chartPoolKeys, type ChartPoolRead, type ChartSnapshot } from "./chart-client.ts";
import type { ChartControls } from "./chart-model.ts";

const NOW = 1_790_338_482_000;

test("a direct link's interval and range survive a refresh; anything else is the default", () => {
  assert.deepEqual(parseChartControls({ interval: "1h", range: "7d" }), { interval: "1h", range: "7d" });
  assert.deepEqual(parseChartControls({}), { interval: "5m", range: "all" });
  assert.deepEqual(parseChartControls({ interval: "2m", range: ["24h", "7d"] }), { interval: "5m", range: "all" });
  // 1s candles are built on request and never close live: not a chart control.
  assert.deepEqual(parseChartControls({ interval: "1s", range: "1h" }), { interval: "5m", range: "1h" });
  assert.equal(chartSearch({ interval: "15m", range: "24h" }), "?interval=15m&range=24h");
  assert.deepEqual(parseChartControls(Object.fromEntries(new URLSearchParams(chartSearch({ interval: "1d", range: "30d" })))), {
    interval: "1d",
    range: "30d",
  });
});

test("a saved chart range and interval fill in only missing or invalid link values", () => {
  const initial = parseChartControls({});
  const saved = chartSearch({ interval: "15m", range: "24h" });
  assert.deepEqual(preferredChartControls(saved, "", initial), { interval: "15m", range: "24h" });
  assert.deepEqual(preferredChartControls(saved, "?range=7d", initial), { interval: "1h", range: "7d" });
  assert.deepEqual(preferredChartControls(saved, "?interval=1h&range=all", initial), { interval: "1h", range: "all" });
  assert.deepEqual(preferredChartControls(saved, "?interval=2m&range=7d&range=all", initial), { interval: "15m", range: "24h" });
});

test("each range is one bounded page per source: whole candles from the range's first bucket", () => {
  // 24 h of 15m candles: 97 buckets at most, from the bucket that holds now − 24 h.
  const day = chartRequest({ interval: "15m", range: "24h" }, NOW);
  assert.deepEqual(day, { interval: "15m", from: NOW - 86_400_000 - ((NOW - 86_400_000) % 900_000), limit: 97, capped: false });
  // A range with more buckets than a page holds asks for the page's maximum, newest first.
  assert.deepEqual(chartRequest({ interval: "1m", range: "30d" }, NOW), {
    interval: "1m",
    from: NOW - 30 * 86_400_000 - ((NOW - 30 * 86_400_000) % 60_000),
    limit: 2000,
    capped: true,
  });
  // All history: the newest page, no lower bound.
  assert.deepEqual(chartRequest({ interval: "5m", range: "all" }, NOW), { interval: "5m", limit: 2000, capped: true });
});

test("a range of weekly candles starts at the Monday 00:00 UTC week that holds its start", () => {
  // NOW is Friday 2026-09-25; 30 days earlier is Wednesday 2026-08-26, in the week of Monday 2026-08-24.
  const month = chartRequest({ interval: "1w", range: "30d" }, NOW);
  assert.equal(month.from, Date.UTC(2026, 7, 24));
  assert.equal(new Date(month.from!).getUTCDay(), 1);
  // That week and the four after it, the last still open: the whole range fits one page.
  assert.equal(month.limit, 5);
  assert.equal(month.capped, false);
});

const T0 = 1_790_337_660_000;
const CURVE_KEY = `blast_curve:0x${"a1".repeat(32)}`;

function candle(bucketStart: number, open: string, close: string): Candle {
  const [low, high] = Number(open) <= Number(close) ? [open, close] : [close, open];
  return { bucketStart, open, high, low, close, volumeQuote: 1_000n, volumeMeme: 2_000n, volumeUsd: null, buys: 1, sells: 0, trades: 1 };
}

function page(candles: Candle[], poolKey = CURVE_KEY): PoolCandlePage {
  const venue = poolKey.split(":")[0] as PoolCandlePage["venue"];
  return { poolKey, source: venue === "blast_curve" ? "curve" : "venue", venue, interval: "1m", candles, migration: null };
}

test("an interval without trades is a gap between candles, never a candle", () => {
  const contiguous = page([candle(T0, "1", "2"), candle(T0 + 60_000, "2", "3")]);
  assert.deepEqual(candleGaps(contiguous), []);
  const gapped = page([candle(T0, "1", "2"), candle(T0 + 60_000, "2", "3"), candle(T0 + 240_000, "3", "1"), candle(T0 + 300_000, "1", "1")]);
  assert.deepEqual(candleGaps(gapped), [{ from: T0 + 120_000, to: T0 + 240_000, intervals: 2 }]);
  // The candles themselves are untouched.
  assert.equal(gapped.candles.length, 4);
});

const VENUE_KEY = `cetus:0x${"c3".repeat(32)}`;
const MIGRATION: MigrationMarker = { cursor: "22:2:2:0", timestampMs: T0 + 250_000, curvePoolKey: CURVE_KEY, venuePoolKey: VENUE_KEY };
test("a graduated range omits the curve only after the entire migration bucket", () => {
  const source = { curvePoolKey: CURVE_KEY, venuePoolKey: VENUE_KEY, migration: MIGRATION };
  const start = chartRequest({ interval: "5m", range: "24h" }, MIGRATION.timestampMs + 86_400_000);
  assert.deepEqual(chartPoolKeys(source, { interval: "5m", range: "24h" }, start.from! + 86_400_000 + 299_999), [CURVE_KEY, VENUE_KEY]);
  assert.deepEqual(chartPoolKeys(source, { interval: "5m", range: "24h" }, start.from! + 86_700_000), [VENUE_KEY]);
  assert.deepEqual(chartPoolKeys(source, { interval: "5m", range: "all" }, start.from! + 86_700_000), [CURVE_KEY, VENUE_KEY]);
  assert.deepEqual(chartPoolKeys(source, { interval: "1s", range: "live" }, start.from! + 86_700_000), [CURVE_KEY, VENUE_KEY]);
});

const PROVENANCE: Provenance = {
  source: "blast-infra",
  network: "localnet",
  deployment: "5d2f2a4b",
  checkpoint: 38,
  timestampMs: T0 + 400_000,
  observedAt: T0 + 400_400,
  lagMs: 400,
};
const migrated = (candles: Candle[], poolKey: string, migration: MigrationMarker | null = MIGRATION) => ({ ...page(candles, poolKey), migration });
const CURVE_PAGE = migrated([candle(T0, "1", "2"), candle(T0 + 240_000, "2", "3")], CURVE_KEY);
const VENUE_PAGE = migrated([candle(T0 + 240_000, "5", "6")], VENUE_KEY);
const answered = (data: PoolCandlePage) => ({ state: "available" as const, data, provenance: PROVENANCE });
const down = (reason: string) => ({ state: "unavailable" as const, reason, provenance: { ...PROVENANCE, reason } });

test("an outage keeps each source's last answer Stale with its own provenance, and never another range's", () => {
  const first: MigratedChart = { curve: answered(CURVE_PAGE), venue: answered(VENUE_PAGE), migration: MIGRATION };
  const shown = afterChartRead(initialChart("1m|all"), "1m|all", first, MIGRATION);
  assert.equal(shown.curve.state, "available");
  assert.equal(shown.venue?.state, "available");

  // The venue goes down: the curve stays current, the venue keeps its last candles, Stale.
  const venueDown = afterChartRead(shown, "1m|all", { ...first, venue: down("not_ready") }, MIGRATION);
  assert.equal(venueDown.curve.state, "available");
  assert.deepEqual(venueDown.venue, { state: "stale", data: VENUE_PAGE, provenance: PROVENANCE, reason: "not_ready" });

  // A controls change starts over, so another interval never shows this one's candles, even through an outage.
  const other = afterChartRead(initialChart("5m|all", true, venueDown.migration), "5m|all", { curve: down("unreachable"), venue: down("unreachable"), migration: null }, MIGRATION);
  assert.equal(other.curve.state, "unavailable");
  assert.equal(other.venue?.state, "unavailable");
  assert.deepEqual(other.migration, MIGRATION, "the committed migration stays marked");
});

test("a read for other controls that answers last never replaces the chart shown for the current ones", () => {
  const minutes: MigratedChart = { curve: answered(CURVE_PAGE), venue: answered(VENUE_PAGE), migration: MIGRATION };
  const hours: MigratedChart = {
    curve: answered({ ...CURVE_PAGE, interval: "1h", candles: [candle(T0, "1", "3")] }),
    venue: answered({ ...VENUE_PAGE, interval: "1h", candles: [candle(T0, "5", "6")] }),
    migration: MIGRATION,
  };
  // The viewer switched from 1m to 1h and the 1h read answered...
  const shown = afterChartRead(initialChart("1h|all", true, MIGRATION), "1h|all", hours, MIGRATION);
  // ...then a live re-read that still read 1m answers last: the 1h chart stays.
  const late = afterChartRead(shown, "1m|all", minutes, MIGRATION);
  assert.equal(late.key, "1h|all");
  assert.equal(late.curve.state === "available" && late.curve.data.interval, "1h");
  assert.deepEqual(late, shown);
  // Before the 1h read answers, a 1m answer leaves it loading rather than showing 1m candles.
  const pending = initialChart("1h|all", true, MIGRATION);
  assert.deepEqual(afterChartRead(pending, "1m|all", minutes, MIGRATION), pending);
});

test("the marker is the committed migration; a page about another migration is not this launch's chart", () => {
  const elsewhere = migrated([candle(T0 + 240_000, "5", "6")], VENUE_KEY, { ...MIGRATION, cursor: "23:0:0:0" });
  const chart: MigratedChart = { curve: answered(CURVE_PAGE), venue: answered(elsewhere), migration: MIGRATION };
  const state = afterChartRead(initialChart("1m|all"), "1m|all", chart, MIGRATION);
  assert.equal(state.curve.state, "available");
  assert.equal(state.venue?.state === "unavailable" && state.venue.reason, "route-mismatch");

  // Before the summary knows of a migration, the curve's committed marker is the one shown.
  const learned = afterChartRead(initialChart("1m|all"), "1m|all", { curve: answered(CURVE_PAGE), venue: null, migration: MIGRATION }, null);
  assert.deepEqual(learned.migration, MIGRATION);
  assert.equal(learned.venue, null);
});

test("a quiet coin opens on the finest interval where a quarter of the buckets traded", () => {
  const M = 60_000;
  const now = 1_795_188_000_000 + 60 * M;
  const start = now - 60 * M;
  const busy = Array.from({ length: 30 }, (_, index) => start + index * 2 * M);
  assert.equal(denseInterval(busy, { interval: "1m", range: "1h" }, now), "1m", "half the minutes traded");
  const quiet = [start, start + 20 * M, start + 40 * M];
  assert.equal(denseInterval(quiet, { interval: "1m", range: "all" }, now), "15m");
  assert.equal(denseInterval(quiet, { interval: "1m", range: "1h" }, now), "5m", "a bounded range keeps at least 12 buckets");
  assert.equal(denseInterval([], { interval: "5m", range: "24h" }, now), "5m");
  assert.equal(denseInterval(quiet, { interval: "1s", range: "live" }, now), "1s");
});

test("each range offers only intervals that draw at least 12 candles and fit one page", () => {
  assert.deepEqual(rangeIntervals("1h"), ["1m", "5m"]);
  assert.deepEqual(rangeIntervals("24h"), ["1m", "5m", "15m", "1h"]);
  assert.deepEqual(rangeIntervals("7d"), ["15m", "1h", "4h"]);
  assert.deepEqual(rangeIntervals("30d"), ["1h", "4h", "1d"]);
  assert.deepEqual(rangeIntervals("live"), ["1s"]);
  // A one-day candle on a one-hour range is a single bar: the link snaps to the range's own interval.
  assert.deepEqual(fitControls({ range: "1h", interval: "1d" }), { range: "1h", interval: "1m" });
  assert.deepEqual(parseChartControls({ range: "24h", interval: "1w" }).range, "24h");
  assert.ok(rangeIntervals("24h").includes(parseChartControls({ range: "24h", interval: "1w" }).interval));
  assert.deepEqual(fitControls({ range: "7d", interval: "1h" }), { range: "7d", interval: "1h" });
});

test("a link names a range or an interval only once and only when valid", () => {
  assert.equal(linkedRange("?range=6h"), true);
  assert.equal(linkedRange("?range=live"), true);
  assert.equal(linkedRange("?range=bogus"), false, "an invalid range names none");
  assert.equal(linkedRange("?range=6h&range=24h"), false, "a doubled range names none");
  assert.equal(linkedRange(""), false);
  assert.equal(linkedInterval("?interval=1h"), "1h");
  assert.equal(linkedInterval("?interval=1h&interval=5m"), undefined);
  assert.equal(linkedInterval("?interval=bogus"), undefined);
});

test("a saved range the coin barely traded in opens on all history, only when older trades exist", () => {
  const now = T0 + 7 * 24 * 3_600_000;
  const sixHours: ChartControls = { interval: "5m", range: "6h" };
  const older = candle(T0, "1", "2");
  const recent = (n: number) => candle(now - n * 5 * 60_000, "2", "3");
  assert.equal(quietRange(sixHours, [answered(page([older]))], now), true, "no trade in 6 hours of a coin that traded before");
  assert.equal(quietRange(sixHours, [answered(page([older, recent(1)]))], now), true, "one trade in range, older ones read");
  assert.equal(quietRange(sixHours, [answered(page([older, recent(3), recent(2), recent(1)]))], now), false, "three trades fill the range");
  assert.equal(quietRange(sixHours, [answered(page([older, { ...recent(1), trades: 100 }, { ...recent(2), trades: 100 }]))], now), true, "many trades in two candles still lack context");
  assert.equal(quietRange(sixHours, [answered(page([recent(1)]))], now), false, "a coin whose first trade is in range has nothing older to show");
  assert.equal(quietRange(sixHours, [answered(page([{ ...older, trades: 0, volumeQuote: 0n }, recent(1)]))], now), false, "a held bucket is no trade");
  assert.equal(quietRange(sixHours, [answered(page([{ ...older, trades: 1, volumeQuote: 0n }, recent(1)]))], now), false, "zero-volume buckets do not establish older plotted activity");
  assert.equal(quietRange({ interval: "5m", range: "all" }, [answered(page([older, recent(1)]))], now), false, "all history is already all");
  assert.equal(quietRange(sixHours, [{ state: "empty", provenance: PROVENANCE }], now), false, "a pool that never traded has nothing older");
  assert.equal(quietRange(sixHours, [answered(page([older])), { state: "empty", provenance: PROVENANCE }], now), true, "an empty pool beside one that traded before");
  assert.equal(quietRange(sixHours, [answered(page([older])), down("not_ready")], now), false, "a failed read judges nothing");
  assert.equal(quietRange(sixHours, [{ state: "stale", data: page([older]), provenance: PROVENANCE, reason: "not_ready" }], now), false, "a stale read judges nothing");
  assert.equal(quietRange(sixHours, [], now), false, "no read judges nothing");
});

for (const failure of ["stale", "unavailable", "empty", "rejection"] as const) {
  test(`unusable optional finer and coarser reads keep the fetched candidate (${failure})`, async () => {
    const hour = 3_600_000;
    const end = Math.floor(NOW / hour) * hour;
    const data = { ...page(Array.from({ length: 12 }, (_, i) => candle(end - (23 - i * 2) * hour, "1", "1"))), interval: "15m" as const };
    const controls = { range: "24h", interval: data.interval } as const;
    const first: ChartSnapshot = { key: "15m|24h", readAt: NOW, pools: [[CURVE_KEY, { section: answered(data), page: data }]] };
    const intervals: string[] = [];
    const result = await fitContextCandidate(controls, async choice => {
      intervals.push(choice.interval);
      if (choice.interval === data.interval) return first;
      if (failure === "rejection") throw new Error("read failed");
      const section: ChartPoolRead["section"] = failure === "stale"
        ? { ...answered(data), state: "stale", reason: "delayed" }
        : { state: failure, reason: "no data", provenance: PROVENANCE };
      return { key: choice.interval + "|24h", readAt: NOW, pools: [[CURVE_KEY, { section, page: null }]] };
    }, NOW, 248, false, () => true);
    assert.deepEqual(intervals, ["15m", "1h"]);
    assert.deepEqual(result?.controls, controls);
    assert.equal(result?.snapshot, first);
  });
}

for (const spacing of [3, 14]) {
  test(`fit the whole sparse move when its six trades are ${spacing} days apart`, async () => {
    const day = 86_400_000;
    const end = Math.floor(NOW / day) * day;
    const candles = Array.from({ length: 6 }, (_, index) => candle(end - (5 - index) * spacing * day, "1", "1"));
    const controls = { range: "all", interval: "1d" } as const;
    const intervals: string[] = [];
    const result = await fitContextCandidate(controls, async choice => {
      intervals.push(choice.interval);
      if (intervals.length > 2) throw new Error("third read unavailable");
      const data = { ...page(candles), interval: choice.interval };
      return { key: choice.interval + "|all", readAt: NOW, pools: [[CURVE_KEY, { section: answered(data), page: data }]] };
    }, NOW, 248, false, () => true);
    assert.deepEqual(result?.controls, { ...controls, interval: spacing === 3 ? "1d" : "1w" });
    assert.equal(result?.snapshot.key, spacing === 3 ? "1d|all" : "1w|all");
    assert.deepEqual(intervals, spacing === 3 ? ["1d"] : ["1d", "1w"]);
  });
}


function contextSnapshot(controls: ChartControls, times: readonly number[], truncated = false): ChartSnapshot {
  const buckets = [...new Set(times.map(at => candleBucketStart(controls.interval, at)))];
  const data = { ...page(buckets.map(at => candle(at, "1", "2"))), interval: controls.interval, truncated };
  return { key: `${controls.interval}|${controls.range}`, readAt: NOW, pools: [[CURVE_KEY, { section: answered(data), page: data }]] };
}

test("an old coin's single weekly candle reveals its complete twenty-minute move", async () => {
  const start = candleBucketStart("1w", NOW) - 7 * 86_400_000 + 3_600_000;
  const times = Array.from({ length: 20 }, (_, i) => start + i * 60_000);
  const reads: string[] = [];
  const result = await fitContextCandidate({ range: "all", interval: "1w" }, async controls => {
    reads.push(controls.interval);
    return contextSnapshot(controls, times);
  }, NOW, 248, false, () => true);
  assert.equal(result?.controls.interval, "1m");
  assert.deepEqual(reads, ["1w", "1m"]);
});

test("a capped minute probe cannot replace its weekly anchor and falls back to daily context", async () => {
  const start = candleBucketStart("1w", NOW) - 7 * 86_400_000;
  const times = [start, start + 86_400_000, start + 2 * 86_400_000];
  const reads: string[] = [];
  const result = await fitContextCandidate({ range: "all", interval: "1w" }, async controls => {
    reads.push(controls.interval);
    return contextSnapshot(controls, controls.interval === "1m" ? times.slice(-1) : times, controls.interval === "1m");
  }, NOW, 248, false, () => true);
  assert.equal(result?.controls.interval, "1d");
  assert.deepEqual(reads, ["1w", "1m", "1d"]);
});

test("a full newest page establishes older context before fitting detail within three reads", async () => {
  const start = candleBucketStart("1w", NOW) - 7 * 86_400_000;
  const times = Array.from({ length: 10 }, (_, i) => start + i * 86_400_000);
  const reads: string[] = [];
  const result = await fitContextCandidate({ range: "all", interval: "1m" }, async controls => {
    reads.push(controls.interval);
    return contextSnapshot(controls, controls.interval === "1m" ? times.slice(-1) : times, controls.interval === "1m");
  }, NOW, 248, false, () => true);
  assert.equal(result?.controls.interval, "1d");
  assert.deepEqual(reads, ["1m", "1w", "1d"]);
});

test("a finer candidate cannot drop a discovered venue hidden by the curve's same-week activity", async () => {
  const times = [candleBucketStart("1w", NOW) - 7 * 86_400_000];
  const first = contextSnapshot({ range: "all", interval: "1w" }, times);
  const both = { ...first, pools: [...first.pools, ["venue", first.pools[0]![1]] as const] };
  const result = await fitContextCandidate({ range: "all", interval: "1w" }, async controls =>
    controls.interval === "1w" ? both : contextSnapshot(controls, [times[0]!, times[0]! + 60_000]), NOW, 248, false, () => true);
  assert.equal(result?.snapshot, both);
});


function checkpointSnapshot(checkpoint: number) {
  const snapshot = contextSnapshot({ range: "all", interval: "1d" }, [T0]);
  const [pool, read] = snapshot.pools[0]!;
  return { ...snapshot, pools: [[pool, { ...read, section: { ...read.section, provenance: { ...PROVENANCE, checkpoint } } }]] } as ChartSnapshot;
}

test("a lagging context read retries on a fresh publication after its cache expires", () => {
  const retry = new ContextRetry();
  const shown = checkpointSnapshot(100).pools[0]![1].section;
  const lagging = checkpointSnapshot(99);
  assert.equal(canWidenPool(lagging.pools[0]![1].section, shown), false);
  assert.equal(retry.defer(lagging.pools, new Map([[CURVE_KEY, shown]]), NOW), true);
  assert.equal(retry.take(NOW + 14_999, [shown]), false);
  assert.equal(retry.take(NOW + 15_000, [down("offline")]), false);
  assert.equal(retry.take(NOW + 15_001, [shown]), true);
  assert.equal(canWidenPool(checkpointSnapshot(101).pools[0]![1].section, shown), true);
  assert.equal(retry.take(NOW + 30_000, [shown]), false, "one publication spends the allowance");
});

test("two lagging responses cannot start an ongoing context retry loop", () => {
  const retry = new ContextRetry();
  const shown = checkpointSnapshot(100).pools[0]![1].section;
  const lagging = checkpointSnapshot(99).pools;
  assert.equal(retry.defer(lagging, new Map([[CURVE_KEY, shown]]), NOW), true);
  assert.equal(retry.take(NOW + 15_000, [shown]), true);
  assert.equal(retry.defer(lagging, new Map([[CURVE_KEY, shown]]), NOW + 15_001), false);
  assert.equal(retry.take(NOW + 60_000, [shown]), false);
});

test("manual selection cancels a pending context retry", () => {
  const retry = new ContextRetry();
  const shown = checkpointSnapshot(100).pools[0]![1].section;
  retry.defer(checkpointSnapshot(99).pools, new Map([[CURVE_KEY, shown]]), NOW);
  retry.cancel();
  assert.equal(retry.take(NOW + 30_000, [shown]), false);
  assert.equal(retry.defer(checkpointSnapshot(99).pools, new Map([[CURVE_KEY, shown]]), NOW + 30_000), false);
});

test("missing and unavailable sources do not masquerade as retryable cache lag", () => {
  const retry = new ContextRetry();
  const shown = checkpointSnapshot(100).pools[0]![1].section;
  assert.equal(retry.defer(checkpointSnapshot(99).pools, new Map(), NOW), false);
  assert.equal(retry.defer([[CURVE_KEY, { section: down("offline"), page: null }]], new Map([[CURVE_KEY, shown]]), NOW), false);
});


test("rotation can refit immediately without renewing the cache retry allowance", () => {
  const retry = new ContextRetry();
  const shown = checkpointSnapshot(100).pools[0]![1].section;
  const lagging = checkpointSnapshot(99).pools;
  const previous = new Map([[CURVE_KEY, shown]]);
  retry.defer(lagging, previous, NOW);
  retry.resized();
  assert.equal(retry.pending, false, "the independent width fit is not blocked for 15 seconds");
  assert.equal(retry.defer(lagging, previous, NOW + 5_000), true);
  assert.equal(retry.take(NOW + 20_000, [shown]), true);
  retry.resized();
  assert.equal(retry.defer(lagging, previous, NOW + 21_000), false, "rotation does not renew a spent retry");
});
