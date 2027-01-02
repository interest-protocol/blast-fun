import assert from "node:assert/strict";
import test from "node:test";
import { candleBucketStart, type Candle } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { Section } from "@blast/core/modules/launchpad-contract/section.ts";
import type { StreamChartPage } from "./chart-client.ts";
import { ChartHistory } from "./chart-history.ts";
import { joinInterval } from "./join-candles.ts";
import { CHART_INTERVALS, type ChartInterval } from "./chart-model.ts";

const MINUTE = 60_000;
// A Friday, so a week's candle starts four days before it.
const start = Date.UTC(2026, 11, 18, 21, 58);
const now = start + 9 * 24 * 60 * MINUTE;

type Trade = Readonly<{ at: number; price: number; usd: string | null; side: "buy" | "sell" }>;
const trades: Trade[] = Array.from({ length: 400 }, (_, index) => ({
  at: start + index * 31 * MINUTE + (index % 7) * 11_000,
  price: 100 + ((index * 37) % 61) - 30,
  usd: index % 5 ? `${index % 9}.25` : null,
  side: index % 3 ? "buy" : "sell",
}));

/** Candles straight from the trades, as blast-infra builds them: each opens at the close before it. Dollars only when every trade has them. */
function built(interval: ChartInterval): Candle[] {
  const candles: Candle[] = [];
  for (const { at, price, usd, side } of trades) {
    const bucketStart = candleBucketStart(interval, at);
    const last = candles.at(-1);
    const open = last?.bucketStart === bucketStart ? last.open : last?.close ?? String(price);
    const base = last?.bucketStart === bucketStart ? last : { high: open, low: open, volumeQuote: 0n, volumeMeme: 0n, volumeUsd: "0", buys: 0, sells: 0, trades: 0 };
    const candle: Candle = {
      bucketStart, open, close: String(price),
      high: String(Math.max(Number(base.high), price)), low: String(Math.min(Number(base.low), price)),
      volumeQuote: base.volumeQuote + 7n, volumeMeme: base.volumeMeme + 3n,
      volumeUsd: usd === null || base.volumeUsd === null ? null : String(Number(base.volumeUsd) + Number(usd)),
      buys: base.buys + Number(side === "buy"), sells: base.sells + Number(side === "sell"), trades: base.trades + 1,
    };
    if (last?.bucketStart === bucketStart) candles[candles.length - 1] = candle;
    else candles.push(candle);
  }
  return candles;
}

function section(interval: ChartInterval, checkpoint: number, candles = built(interval)): Section<StreamChartPage> {
  return {
    state: "available",
    data: { poolKey: "curve", venue: "blast_curve", source: "curve", interval, candles, migration: null },
    provenance: { source: "blast-infra", network: null, deployment: null, checkpoint, timestampMs: now, observedAt: now, lagMs: 0, reason: null } as never,
  };
}
const all = (interval: ChartInterval) => ({ range: "all", interval }) as const;
const drawn = (history: ChartHistory, interval: ChartInterval) => history.snapshot(all(interval), ["curve"], now)?.pools[0]![1].page;

/** Candles without what their trades reached, which only the parts of one can say. */
const untold = (candles: readonly Candle[]) => candles.map((candle) => ({ ...candle, traded: undefined }));

test("every longer candle joined from shorter ones is the one the trades make", () => {
  for (const [index, finer] of CHART_INTERVALS.entries()) for (const interval of CHART_INTERVALS.slice(index)) {
    assert.deepEqual(untold(joinInterval(built(finer), interval)), untold(built(interval)), `${finer} to ${interval}`);
  }
});

test("a whole page answers every longer candle, and none shorter", () => {
  const history = new ChartHistory();
  history.keep("curve", all("15m"), section("15m", 5), now);
  assert.deepEqual(untold(drawn(history, "4h")!.candles), untold(built("4h")));
  assert.equal(drawn(history, "4h")?.interval, "4h");
  assert.equal(drawn(history, "5m"), undefined);
  assert.equal(history.snapshot(all("4h"), ["curve", "venue"], now), null, "both pools or none");
});

test("a few larger candles from a truncated source do not stand for the full history", () => {
  const history = new ChartHistory();
  const sample = section("15s", 19, built("15s").slice(-3));
  assert.equal(sample.state, "available");
  history.keep("curve", all("15s"), { ...sample, data: { ...sample.data, truncated: true } }, now);
  assert.equal(drawn(history, "15s")?.truncated, true);
  assert.equal(drawn(history, "30s"), undefined);
  assert.equal(drawn(history, "1h"), undefined);
  assert.equal(history.finest(["curve"], now), null);
});

test("a page that may miss older candles answers only the choice it was read for", () => {
  const history = new ChartHistory();
  const full = Array.from({ length: 2_000 }, (_, index) => ({ ...built("1m")[0]!, bucketStart: start + index * MINUTE }));
  history.keep("curve", all("1m"), section("1m", 5, full), now);
  assert.equal(drawn(history, "1m")?.candles.length, 2_000);
  assert.equal(drawn(history, "1h"), undefined);
  // The range's page size moves by one with the clock, so a day of 5m candles at its limit is no whole history.
  const day = { range: "24h", interval: "5m" } as const;
  const bounded = new ChartHistory();
  bounded.keep("curve", day, section("5m", 5, full.slice(0, 288).map((candle, index) => ({ ...candle, bucketStart: start + index * 5 * MINUTE }))), now);
  assert.equal(drawn(bounded, "1h"), undefined);
});

test("the newest page wins, and an older or delayed answer never replaces it", () => {
  const history = new ChartHistory();
  const traded = built("1h").with(-1, { ...built("1h").at(-1)!, close: "999", high: "999" });
  history.keep("curve", all("1m"), section("1m", 5), now);
  history.keep("curve", all("1h"), section("1h", 9, traded), now);
  assert.equal(drawn(history, "1d")?.candles.at(-1)?.close, "999", "the live page, not the older shorter one");
  history.keep("curve", all("1h"), section("1h", 7), now);
  const late = section("1h", 12);
  if (late.state === "available") history.keep("curve", all("1h"), { ...late, state: "stale", reason: "delayed" }, now);
  assert.equal(drawn(history, "1h")?.candles.at(-1)?.close, "999");
});

test("one read of the shortest candles that surely fit a page is worth making, once", () => {
  const history = new ChartHistory();
  assert.equal(history.finest(["curve"], now), null, "nothing is known of the coin yet");
  history.keep("curve", all("4h"), section("4h", 5), now);
  assert.deepEqual(history.finest(["curve"], now), all("1m"));
  history.keep("curve", all("1m"), section("1m", 5), now);
  assert.equal(history.finest(["curve"], now), null);

  // 90,000 trades over nine days: a page holds them all as 15-minute candles, not as shorter ones.
  const busy = new ChartHistory();
  busy.keep("curve", all("4h"), section("4h", 5, built("4h").map((candle) => ({ ...candle, trades: candle.trades * 225 }))), now);
  assert.deepEqual(busy.finest(["curve"], now), all("15m"));
});

test("a longer candle has dollars only when all its parts do", () => {
  const [first, ...rest] = built("1m").filter(({ bucketStart }) => bucketStart < candleBucketStart("1d", start) + 24 * 60 * MINUTE);
  const priced = [first!, ...rest].map((candle): Candle => ({ ...candle, volumeUsd: "2" }));
  assert.equal(joinInterval(priced, "1d")[0]!.volumeUsd, String(2 * priced.length));
  assert.equal(joinInterval(priced.with(0, { ...priced[0]!, volumeUsd: null }), "1d")[0]!.volumeUsd, null);
  const quiet = { ...priced[0]!, volumeUsd: null, volumeQuote: 0n };
  assert.equal(joinInterval(priced.with(0, quiet), "1d")[0]!.volumeUsd, String(2 * (priced.length - 1)), "a candle nobody paid into has none to miss");
});

test("a page the stream added to is drawn as one a read must confirm; a read as new as it wins", () => {
  const history = new ChartHistory();
  const read = () => history.snapshot(all("1h"), ["curve"], now)?.pools[0]![1].unsettled;
  history.keep("curve", all("15m"), section("15m", 5), now);
  assert.equal(read(), undefined);
  history.keep("curve", all("15m"), section("15m", 6), now, false);
  assert.equal(read(), true);
  history.keep("curve", all("5m"), section("5m", 6), now);
  assert.equal(read(), undefined);
});

test("a candle joined from single trades says how far they went, not how far the open it took from before did", () => {
  const second = (at: number, open: string, close: string): Candle => ({
    bucketStart: start + at * 1_000, open, close, high: Number(open) > Number(close) ? open : close, low: Number(open) < Number(close) ? open : close,
    volumeQuote: 1n, volumeMeme: 1n, volumeUsd: "1", buys: 1, sells: 0, trades: 1,
  });
  const [joined] = joinInterval([second(0, "10", "7"), second(1, "7", "8")], "15s");
  assert.deepEqual([joined!.open, joined!.high, joined!.low, joined!.close, joined!.traded], ["10", "10", "7", "8", { high: "8", low: "7" }]);
  assert.deepEqual(joinInterval([second(0, "7", "7"), second(1, "7", "8")], "15s")[0]!.traded, { high: "8", low: "7" }, "the first trade paid the open's price");
  const several = { ...second(0, "10", "7"), trades: 2 };
  assert.equal(joinInterval([several, second(1, "7", "6")], "15s")[0]!.traded, undefined, "nobody knows whether a stored candle's open was traded");
});
