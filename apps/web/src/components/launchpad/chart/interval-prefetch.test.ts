import assert from "node:assert/strict";
import test from "node:test";
import { ChartHistory } from "./chart-history.ts";
import { IntervalPrefetch, neighbourControls, PREFETCH_FRESH_MS } from "./interval-prefetch.ts";
import type { ChartPoolRead } from "./chart-client.ts";

const page = (pool: string) => ({ page: { poolKey: pool }, section: { state: "available" } }) as unknown as ChartPoolRead;
const refused = { page: null, section: { state: "unavailable", reason: "down" } } as unknown as ChartPoolRead;
const hour = { range: "all", interval: "1h" } as const;

test("a menu's likeliest picks are the intervals beside the shown one, over all history as a pick shows them", () => {
  assert.deepEqual(neighbourControls({ range: "all", interval: "15m" }).map((one) => one.interval), ["5m", "1h"]);
  assert.deepEqual(neighbourControls({ range: "all", interval: "1m" }).map((one) => one.interval), ["5m"]);
  assert.deepEqual(neighbourControls({ range: "24h", interval: "1h" }), [{ range: "all", interval: "15m" }, { range: "all", interval: "4h" }]);
  assert.deepEqual(neighbourControls({ range: "live", interval: "1s" }), [], "Live reads a tape, not candles");
});

test("reaching twice reads each pool once, and a press takes a read that is still on its way", async () => {
  const prefetch = new IntervalPrefetch();
  const asked: string[] = [];
  const gate = Promise.withResolvers<void>();
  const read = async (pool: string) => { asked.push(pool); await gate.promise; return page(pool); };
  prefetch.warm(hour, ["curve", "venue"], read, 1_000);
  prefetch.warm(hour, ["curve", "venue"], read, 1_500);
  assert.deepEqual(asked, ["curve", "venue"]);
  const taken = prefetch.take(hour, "curve", 2_000);
  assert.ok(taken, "the pending read is handed to the press");
  assert.equal(prefetch.take(hour, "curve", 2_000), null, "handed out once");
  assert.equal(prefetch.take({ range: "all", interval: "5m" }, "venue", 2_000), null, "another interval never takes it");
  gate.resolve();
  assert.equal((await taken)?.page?.poolKey, "curve");
});

test("an old, failed or refused early read never stands in for the press's own", async () => {
  const prefetch = new IntervalPrefetch();
  prefetch.warm(hour, ["old"], async () => page("old"), 0);
  assert.equal(prefetch.take(hour, "old", PREFETCH_FRESH_MS), null);
  prefetch.warm(hour, ["down"], async () => { throw new Error("down"); }, 0);
  prefetch.warm(hour, ["refused"], async () => refused, 0);
  assert.equal(await prefetch.take(hour, "down", 1), null);
  assert.equal(await prefetch.take(hour, "refused", 1), null);
});

test("a stream waits for a shorter page on its way, but never on Live or for a page only the stream brought up to date", async () => {
  const candle = { bucketStart: 0, open: "1", close: "1", high: "1", low: "1", volumeQuote: 1n, volumeMeme: 1n, volumeUsd: "1", buys: 1, sells: 0, trades: 1 };
  const data = { poolKey: "curve", venue: "blast_curve", source: "curve", interval: "1m", candles: [candle], migration: null } as const;
  const finest = { page: data, section: { state: "available", data, provenance: { checkpoint: 5 } } } as unknown as ChartPoolRead;
  const own = page("own");
  const minute = { range: "all", interval: "1m" } as const;
  const prefetch = new IntervalPrefetch(), history = new ChartHistory();
  const gate = Promise.withResolvers<ChartPoolRead>();
  prefetch.warm(minute, ["curve"], () => gate.promise, Date.now(), (pool, answer) => history.keep(pool, minute, answer.section, Date.now()), true);
  assert.equal(await prefetch.first({ range: "live", interval: "1s" }, "curve", null, async () => own, history), own, "Live reads its own tape at once");
  prefetch.warm({ range: "all", interval: "15m" }, ["slow"], () => new Promise(() => {}), Date.now(), () => {}, true);
  assert.equal(await prefetch.first({ range: "all", interval: "5m" }, "slow", null, async () => own, history), own, "longer candles cannot answer it");
  prefetch.warm(minute, ["targeted"], () => new Promise(() => {}), Date.now(), () => {});
  assert.equal(await prefetch.first(hour, "targeted", null, async () => own, history), own, "nor may a read that need not hold the whole history");
  assert.equal(await prefetch.first(hour, "curve", 5, async () => own, history, true), own, "nor one the stream gave up on after a reconnect");
  const waiting = prefetch.first(hour, "curve", 5, async () => own, history);
  gate.resolve(finest);
  assert.equal((await waiting).page?.interval, "1h", "joined from the shorter page");

  const touched = new ChartHistory();
  prefetch.warm({ range: "all", interval: "5m" }, ["curve"], async () => finest, Date.now(), (pool, answer) => touched.keep(pool, minute, answer.section, Date.now(), false), true);
  assert.equal(await prefetch.first(hour, "curve", 5, async () => own, touched), own, "it may lack trades: the stream reads for itself");
});
