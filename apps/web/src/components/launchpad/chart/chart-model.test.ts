import assert from "node:assert/strict";
import test from "node:test";

import { candleBucketStart, type Candle, type MigratedChart, type MigrationMarker, type PoolCandlePage } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { Provenance } from "@blast/core/modules/launchpad-contract/read.ts";

import { afterChartRead, candleGaps, allChartInterval, chartRequest, chartSearch, choseAllInterval, coinChoice, coinChoices, fitControls, initialChart, intervalOffReason, keepCoinChoice, linkedInterval, linkedRange, LIVE_CHART_CONTROLS, parseChartControls, preferredChartControls, quietRange, rangeIntervals, sparseVenue, busyTape, choseNothing, controlsReaching, opensOnSeconds } from "./chart-model.ts";

import { ContextRetry, openingHistory } from "./chart-context-read.ts";
import { canWidenPool, chartPoolKeys, type ChartSnapshot } from "./chart-client.ts";
import type { ChartControls } from "./chart-model.ts";

const NOW = 1_790_338_482_000;

test("a direct link's interval and range survive a refresh; anything else is the default", () => {
  assert.deepEqual(parseChartControls({ interval: "1h", range: "7d" }), { interval: "1h", range: "7d" });
  assert.deepEqual(parseChartControls({}), { interval: "15m", range: "all" });
  assert.deepEqual(parseChartControls({ interval: "2m", range: ["24h", "7d"] }), { interval: "15m", range: "all" });
  // 1s candles are built on request and never close live: not a chart control.
  assert.deepEqual(parseChartControls({ interval: "1s", range: "1h" }), { interval: "1m", range: "1h" });
  assert.equal(chartSearch({ interval: "15m", range: "24h" }), "?interval=15m&range=24h");
  assert.deepEqual(parseChartControls(Object.fromEntries(new URLSearchParams(chartSearch({ interval: "1d", range: "30d" })))), {
    interval: "1d",
    range: "30d",
  });
});

test("a saved chart range and interval fill in only missing or invalid link values", () => {
  const initial = parseChartControls({});
  const saved = chartSearch({ interval: "15m", range: "24h" });
  assert.deepEqual(preferredChartControls(saved, "", initial, "0xcoin"), { interval: "15m", range: "24h" });
  assert.deepEqual(preferredChartControls(saved, "?range=7d", initial, "0xcoin"), { interval: "1h", range: "7d" });
  assert.deepEqual(preferredChartControls(saved, "?interval=1h&range=all", initial, "0xcoin"), { interval: "1h", range: "all" });
  assert.deepEqual(preferredChartControls(saved, "?interval=2m&range=7d&range=all", initial, "0xcoin"), { interval: "15m", range: "24h" });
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
  assert.deepEqual(chartRequest({ interval: "15m", range: "all" }, NOW), { interval: "15m", limit: 2000, capped: true });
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
  assert.deepEqual(chartPoolKeys(source, { interval: "15m", range: "all" }, start.from! + 86_700_000), [CURVE_KEY, VENUE_KEY]);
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

test("an expired close still fits the launch and venue together without triggering a finer read", () => {
  const curve = answered(CURVE_PAGE);
  const venue = answered(VENUE_PAGE);
  const history = openingHistory([curve, venue]);
  assert.ok(history?.fresh && history.times.length === 3);
  assert.deepEqual(openingHistory([curve, { ...venue, state: "stale", reason: "expired-snapshot" }]),
    { times: history.times, fresh: false });
  assert.equal(openingHistory([curve, down("missing")]), null);
});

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

test("the initial read covers the launch without paging through a busy coin", () => {
  const day = 86_400_000;
  assert.equal(allChartInterval(undefined, NOW), "15m");
  assert.equal(allChartInterval(NOW - 90 * day, NOW), "4h");
  assert.equal(allChartInterval(NOW - 22 * day, NOW), "1h");
  assert.equal(allChartInterval(NOW - 8 * day, NOW), "15m");
  assert.equal(allChartInterval(NOW - 3 * day, NOW), "15m");
  assert.equal(allChartInterval(NOW - 3 * day, NOW, 60), "1m");
  assert.equal(allChartInterval(NOW - 3 * day, NOW, 61), "15m");
  assert.equal(allChartInterval(NOW - 3 * day, NOW, 0), "15m");
  assert.equal(allChartInterval(NOW - 10 * day, NOW, 38), "1h");
  assert.equal(allChartInterval(NOW - day, NOW), "5m");
  assert.equal(allChartInterval(NOW + 1000, NOW), "1m");
});

test("each range offers only intervals that draw at least 12 candles and fit one page", () => {
  assert.deepEqual(rangeIntervals("1h"), ["1m", "5m"]);
  assert.deepEqual(rangeIntervals("24h"), ["1m", "5m", "15m", "30m", "1h"]);
  assert.deepEqual(rangeIntervals("7d"), ["15m", "30m", "1h", "4h", "12h"]);
  assert.deepEqual(rangeIntervals("30d"), ["1h", "4h", "12h", "1d"]);
  assert.deepEqual(rangeIntervals("live"), ["1s"]);
  // A greyed interval says which way the range must go for it.
  assert.equal(intervalOffReason("6h", "1h"), "needs a longer range");
  assert.equal(intervalOffReason("7d", "1m"), "needs a shorter range");
  assert.equal(intervalOffReason("1h", "1s"), null);
  assert.equal(intervalOffReason("6h", "5m"), null);
  assert.equal(intervalOffReason("all", "1w"), null);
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
  assert.equal(quietRange({ interval: "15m", range: "all" }, [answered(page([older, recent(1)]))], now), false, "all history is already all");
  assert.equal(quietRange(sixHours, [{ state: "empty", provenance: PROVENANCE }], now), false, "a pool that never traded has nothing older");
  assert.equal(quietRange(sixHours, [answered(page([older])), { state: "empty", provenance: PROVENANCE }], now), true, "an empty pool beside one that traded before");
  assert.equal(quietRange(sixHours, [answered(page([older])), down("not_ready")], now), false, "a failed read judges nothing");
  assert.equal(quietRange(sixHours, [{ state: "stale", data: page([older]), provenance: PROVENANCE, reason: "not_ready" }], now), false, "a stale read judges nothing");
  assert.equal(quietRange(sixHours, [], now), false, "no read judges nothing");
});

function contextSnapshot(controls: ChartControls, times: readonly number[], truncated = false): ChartSnapshot {
  const buckets = [...new Set(times.map(at => candleBucketStart(controls.interval, at)))];
  const data = { ...page(buckets.map(at => candle(at, "1", "2"))), interval: controls.interval, truncated };
  return { key: `${controls.interval}|${controls.range}`, readAt: NOW, pools: [[CURVE_KEY, { section: answered(data), page: data }]] };
}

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

test("the first venue swaps retain the curve through a disconnect and release it after recovery", () => {
  const key = "1m|1h";
  const first = { curve: answered(CURVE_PAGE), venue: answered(VENUE_PAGE), migration: MIGRATION };
  const swapped = afterChartRead(initialChart(key, true, MIGRATION), key, first, MIGRATION);
  assert.equal(sparseVenue(swapped.venue), true);
  const offline = afterChartRead(swapped, key, { ...first, venue: down("not_ready") }, MIGRATION);
  assert.equal(sparseVenue(offline.venue), true);
  const recovered = afterChartRead(offline, key, { ...first, venue: answered({
    ...VENUE_PAGE, candles: [...VENUE_PAGE.candles, candle(T0 + 300_000, "6", "7"), candle(T0 + 360_000, "7", "8")],
  }) }, MIGRATION);
  assert.equal(sparseVenue(recovered.venue), false);
});

test("a coin opens on its own range, another coin on the latest choice, and a link wins over both", () => {
  const initial = { interval: "4h", range: "all" } as const;
  const fields = new URLSearchParams("range=24h&interval.24h=5m&interval.all=1m");
  keepCoinChoice(fields, "blast_curve:0xaaaaaaaaaaaa", { range: "all", interval: "1h" });
  keepCoinChoice(fields, "blast_curve:0xbbbbbbbbbbbb", { range: "1h" });
  const saved = fields.toString();
  for (const live of [true, false]) {
    const open = (coin: string, search = "") => preferredChartControls(saved, search, initial, coin, live);
    assert.deepEqual(open("blast_curve:0xaaaaaaaaaaaa"), { interval: "1h", range: "all" });
    assert.deepEqual(open("0xaaaaaaaaaaaa"), { interval: "1h", range: "all" }, "the server names the coin by its launch id");
    assert.deepEqual(open("0xbbbbbbbbbbbb"), { interval: "1m", range: "1h" });
    assert.deepEqual(open("0xcccccccccccc"), { interval: "5m", range: "24h" });
    assert.deepEqual(open("0xcccccccccccc", "?range=all"), initial, "another coin's candle size stays out of all history");
    assert.deepEqual(open("0xaaaaaaaaaaaa", "?interval=15m&range=7d"), { interval: "15m", range: "7d" });
  }
  assert.equal(choseAllInterval(saved, "", "0xaaaaaaaaaaaa"), true);
  assert.equal(choseAllInterval(saved, "", "0xbbbbbbbbbbbb"), false);
});

test("the oldest of more than 20 coins is forgotten, and a broken saved coin is ignored", () => {
  const fields = new URLSearchParams("coin.broken=9h");
  const coin = (index: number) => `0x${String(index).padStart(64, "0")}`;
  for (let index = 0; index < 20; index++) keepCoinChoice(fields, coin(index), { range: "7d" });
  keepCoinChoice(fields, coin(0), { range: "30d" });
  keepCoinChoice(fields, coin(20), { range: "6h", interval: "15m" });
  assert.equal(coinChoices(fields).length, 20);
  assert.equal(coinChoice(fields.toString(), coin(1)), undefined);
  assert.equal(coinChoice(fields.toString(), coin(0))?.range, "30d", "a new press on a coin makes it the newest");
  assert.equal(coinChoice(fields.toString(), "broken"), undefined);
});

test("a link opens Live on every chart that offers it, a listed coin's included", () => {
  const initial = { interval: "4h", range: "all" } as const;
  const open = (search: string, livePreset: boolean) => preferredChartControls("range=24h", search, initial, "cetus:0xpool", false, livePreset);
  assert.deepEqual(open("?interval=1s&range=live", true), LIVE_CHART_CONTROLS);
  assert.equal(open("?interval=1s&range=live", false).range, "24h");
  assert.equal(open("", true).range, "24h");
});

test("every chart shortcut selects the advertised candles and fits a single source page", async () => {
  const { rangeInterval, chooseCandle, parseLiveChartControls } = await import("./chart-model.ts");
  for (const [range, interval] of [["24h", "5m"], ["7d", "1h"], ["30d", "4h"], ["90d", "12h"], ["365d", "1d"]] as const) {
    assert.equal(rangeInterval(range), interval);
    const controls = { range, interval };
    assert.deepEqual(parseLiveChartControls({ range }), controls);
    assert.deepEqual(parseChartControls(Object.fromEntries(new URLSearchParams(chartSearch(controls)))), controls);
    assert.ok(rangeIntervals(range).includes(interval));
    assert.equal(chartRequest(controls, NOW).capped, false);
  }
  assert.deepEqual(chooseCandle("1s"), LIVE_CHART_CONTROLS);
  assert.deepEqual(chooseCandle("1h"), { interval: "1h", range: "all" }, "a picked size lets go of the period");
  const linked = (search: string) => preferredChartControls("range=24h", search, parseChartControls({}), "pool", false, true);
  assert.deepEqual(linked("?interval=1h"), { interval: "1h", range: "all" }, "and so does a linked one");
  assert.deepEqual(linked("?interval=1h&range=24h"), { interval: "1h", range: "24h" }, "unless the link names both");
  assert.deepEqual(preferredChartControls("range=7d", "?interval=1s", parseChartControls({}), "pool", false, true), LIVE_CHART_CONTROLS);
});

test("a coin under a day old or with 200 trades in a day opens on one-second candles; a quieter one does not", () => {
  const day = 86_400_000, now = 40 * day;
  assert.equal(opensOnSeconds(now - day + 1, 0, now), true, "new, before anyone traded it");
  assert.equal(opensOnSeconds(now - day, 199, now), false);
  assert.equal(opensOnSeconds(now - day, 200, now), true);
  assert.equal(opensOnSeconds(undefined, 0, now), false, "an unknown age is not new");
  const tape = (count: number, span: number) => Array.from({ length: count }, (_, index) => ({ timestampMs: now - span + index }));
  assert.equal(busyTape(tape(200, day - 1), now), true);
  assert.equal(busyTape(tape(200, day), now), false, "its 200th newest trade is a day old");
  assert.equal(busyTape(tape(199, 60_000), now), false);
  assert.equal(busyTape([...tape(50, 9 * day), ...tape(200, day - 1)], now), true, "only the newest 200 count");
});

test("a first visit is one with no candles named by a link or picked on any coin", () => {
  const coin = "cetus:0x1234567890abcdef";
  assert.equal(choseNothing("", "", coin), true);
  assert.equal(choseNothing("", "?activity=1", coin), true);
  for (const search of ["?interval=5m", "?range=24h", "?range=live"]) assert.equal(choseNothing("", search, coin), false, search);
  for (const saved of ["seconds=1s", "seconds=30s", "range=all", "range=24h&interval.24h=5m"]) assert.equal(choseNothing(saved, "", coin), false, saved);
  const fields = new URLSearchParams();
  keepCoinChoice(fields, coin, { range: "all", interval: "1h" });
  assert.equal(choseNothing(fields.toString(), "", coin), false);
});

test("a date asks for all history, at the size on screen or the next one up whose candles reach it", () => {
  const now = Date.UTC(2026, 11, 31), day = 86_400_000;
  // 2,000 candles of 5 minutes are just under 7 days.
  assert.deepEqual(controlsReaching(now - 6 * day, { interval: "5m", range: "24h" }, now), { interval: "5m", range: "all" });
  assert.equal(controlsReaching(now - 6 * day, { interval: "5m", range: "all" }, now), null, "it is on screen already");
  assert.deepEqual(controlsReaching(now - 8 * day, { interval: "5m", range: "all" }, now), { interval: "15m", range: "all" });
  assert.deepEqual(controlsReaching(now - 60_000, LIVE_CHART_CONTROLS, now), { interval: "15s", range: "all" }, "one-second candles are Live's alone");
  assert.deepEqual(controlsReaching(0, { interval: "1h", range: "all" }, now), { interval: "1w", range: "all" }, "the largest size when none reaches");
});
