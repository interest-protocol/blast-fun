import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

import type { Provenance } from "@blast/core/modules/launchpad-contract/read.ts";
import { parsePoolTradesPage, type MigrationMarker, type PoolCandlePage } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import type { Section } from "@blast/core/modules/launchpad-contract/section.ts";
import type { ChartPoolRead, NewestTrade } from "./chart-client.ts";
import { chartPriceRead, priceCoversHeader, subscribeChartPrice, type ChartPriceUpdate, type KnownChartPrice } from "./chart-live-price.ts";
import { subscribeChartRound, type ChartRoundUpdate } from "./chart-live-round.ts";
import { candlesFromTrades } from "./chart-live-model.ts";
import { ChartStream, lastTradeUnpriced, type ChartStreamStatus } from "./chart-stream.ts";
import { LINGER_MS, MarketStreamHub, type MarketEventSource } from "../market-stream-hub.ts";
import { chartRequest } from "./chart-model.ts";
import { PublicError } from "#web/lib/errors.ts";

const COIN = "0x123::test::TEST";
const CURVE = `blast_curve:0x${"11".repeat(32)}`;
const VENUE = `cetus:0x${"22".repeat(32)}`;
const DEPLOYMENT = "ab".repeat(32);
const NOW = 1_790_000_000_000;
const expected = { network: "mainnet" as const, deployment: DEPLOYMENT };
const wireProvenance = (checkpoint: number, timestamp = NOW + checkpoint) => ({ network: "mainnet", deployment_fingerprint: DEPLOYMENT, checkpoint, timestamp_ms: timestamp, observed_ms: timestamp + 20, lag_ms: 20 });
const provenance = (checkpoint: number): Provenance => ({ source: "blast-infra", network: "mainnet", deployment: DEPLOYMENT, checkpoint, timestampMs: NOW + checkpoint, observedAt: NOW + checkpoint + 20, lagMs: 20 });
const page = (poolKey = CURVE): PoolCandlePage => ({ poolKey, source: poolKey === CURVE ? "curve" : "venue", venue: poolKey === CURVE ? "blast_curve" : "cetus", interval: "1s", migration: null, candles: [{ bucketStart: NOW, open: "1", close: "1", high: "1", low: "1", volumeQuote: 7n, volumeMeme: 9n, volumeUsd: null, buys: 1, sells: 0, trades: 1 }] });
const answer = (checkpoint: number, poolKey = CURVE): ChartPoolRead => ({ page: page(poolKey), section: { state: "available", data: page(poolKey), provenance: provenance(checkpoint) } });

function trade(checkpoint: number, part = 2, innerPart = 0) {
  return { type: "trade", cursor: `${checkpoint}:1:0:${part}`, checkpoint, timestamp_ms: NOW + checkpoint, provenance: wireProvenance(checkpoint), trade: { cursor: `${checkpoint}:1:0:${innerPart}`, timestamp_ms: NOW + checkpoint, digest: "1".repeat(32), pool_key: CURVE, venue: "blast_curve", trader: null, side: "buy", kind: "buy", quote_amount: "5", meme_amount: "3", price: "2", volume_usd: null, venue_swap: null } };
}

class Source implements MarketEventSource {
  closed = false;
  listeners = new Map<string, ((event: { data?: string }) => void)[]>();
  addEventListener(type: string, listener: (event: { data?: string }) => void): void { this.listeners.set(type, [...this.listeners.get(type) ?? [], listener]); }
  close(): void { this.closed = true; }
  send(): boolean { return false; }
  emit(type: string, value: unknown = {}): void { for (const listener of this.listeners.get(type) ?? []) listener({ data: JSON.stringify(value) }); }
  ready(checkpoint: number, poolKey = CURVE): void { this.emit("status", { state: "live", pool_key: poolKey, checkpoint, cursor: `${checkpoint}:0:0:0`, provenance: wireProvenance(checkpoint) }); }
}
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

function setup(pools = [CURVE], requestFrom?: number, migration: MigrationMarker | null = null, livePolls?: boolean, lastPrices?: Map<string, KnownChartPrice>, shownFrom?: () => number) {
  let now = NOW;
  let uptime = NOW;
  let visible = true;
  let visibility = () => {};
  let online = true;
  let connection = () => {};
  const sources: Source[] = [];
  const urls: string[] = [];
  const loads: { pool: string; at: number | null; resolve: (answer: ChartPoolRead) => void; reject: (error: unknown) => void }[] = [];
  /** Questions about the pool's newest trade. */
  const asks: { at: number; resolve: (answer: NewestTrade) => void; reject: (error: unknown) => void }[] = [];
  const sections: { pool: string; section: Section<PoolCandlePage> }[] = [];
  const statuses: ChartStreamStatus[] = [];
  let settled: boolean | undefined;
  const timers: { run: () => void; ms: number }[] = [];
  const publications: (() => void)[] = [];
  const schedule = (run: () => void, ms: number) => { const timer = { run, ms }; timers.push(timer); return () => { const index = timers.indexOf(timer); if (index >= 0) timers.splice(index, 1); }; };
  const hub = new MarketStreamHub({
    createSource: (url) => { urls.push(url); const source = new Source(); sources.push(source); return source; },
    schedule, defer: queueMicrotask, random: () => 0, now: () => now, visible: () => visible, onVisibilityChange: listener => { visibility = listener; return () => {}; },
    connectivity: { online: () => online, subscribe: (listener) => { connection = listener; return () => {}; } },
  });
  const chart = () => new ChartStream({
    pools, coin: COIN, expected, migration: () => migration, request: () => ({ ...chartRequest({ interval: "1s", range: "all" }, NOW), ...(requestFrom === undefined ? {} : { from: requestFrom }) }),
    load: (pool, at) => new Promise<ChartPoolRead>((resolve, reject) => loads.push({ pool, at, resolve, reject })),
    newestTrade: (_, at) => new Promise<NewestTrade>((resolve, reject) => asks.push({ at, resolve, reject })),
    onSection: (pool, section, _migration, whole) => { sections.push({ pool, section }); settled = whole; }, onStatus: (status) => statuses.push(status),
    hub, visible: () => visible, schedule, now: () => now, uptime: () => uptime, ...(livePolls === undefined ? {} : { livePolls }), ...(lastPrices && { lastPrices }), ...(shownFrom && { shownFrom }),
    publish: (run) => { publications.push(run); return () => { const index = publications.indexOf(run); if (index >= 0) publications.splice(index, 1); }; }, random: () => 0,
  });
  /** The hub's linger after its last screen: the socket closes when it runs. */
  const linger = () => { const timer = timers.find(({ ms }) => ms === LINGER_MS)!; timers.splice(timers.indexOf(timer), 1); timer.run(); };
  /** `again`: the next chart on the same socket, as after a change of candle size. */
  return { client: chart(), again() { this.client.stop(); this.client = chart(); }, hub, show(value: boolean) { visible = value; visibility(); }, network(value: boolean) { online = value; connection(); }, sources, urls, loads, asks, sections, statuses, settled: () => settled, timers, publications, linger, source: () => sources.at(-1)!, now: () => now, advance: (ms: number) => { now += ms; uptime += ms; }, setClock: (ms: number) => { now += ms; }, flush: () => publications.splice(0).forEach((run) => run()) };
}

test("only fresh empty history that reaches the pool fence confirms no headline price", async (t) => {
  const s = setup();
  t.after(() => s.client.stop());
  const empty = (checkpoint: number): ChartPoolRead => ({
    page: { ...page(), candles: [] },
    section: { state: "empty", provenance: provenance(checkpoint) },
  });
  s.client.start();
  s.source().ready(10);
  s.loads.shift()!.resolve(empty(9));
  await settle();
  assert.equal(chartPriceRead(CURVE), null);

  const refresh = s.client.refresh();
  s.loads.shift()!.resolve(empty(10));
  await refresh;
  assert.deepEqual(chartPriceRead(CURVE), { price: null, provenance: provenance(10) });

  const expiry = s.timers.find(({ ms }) => ms === 30_000 - 20);
  assert.ok(expiry);
  expiry.run();
  assert.equal(chartPriceRead(CURVE), null);
});

test("a live pool keeps confirmed absence without a history poll and drops it when coverage ends", async (t) => {
  const s = setup([CURVE], undefined, null, false);
  t.after(() => s.client.stop());
  s.client.start();
  s.source().ready(10);
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(10) });
  s.loads.shift()!.resolve({
    page: { ...page(), candles: [] },
    section: { state: "empty", provenance: provenance(10) },
  });
  await settle();
  const covered = { price: null, provenance: provenance(10), coveredByLive: true };
  assert.deepEqual(chartPriceRead(CURVE), covered);
  s.advance(31_000);
  s.timers.find(({ ms }) => ms === 15_000)!.run();
  assert.equal(s.loads.length, 0);
  assert.deepEqual(chartPriceRead(CURVE), covered);

  s.source().emit("status", { state: "stale" });
  assert.equal(chartPriceRead(CURVE), null);
  s.source().emit("status", { state: "fresh" });
  assert.deepEqual(chartPriceRead(CURVE), covered, "the same fence still covers the empty history");
  assert.equal(s.loads.length, 0);
  s.source().emit("market", trade(31_000)); s.flush();
  assert.equal(chartPriceRead(CURVE)?.price, "2");
});

test("stream opens before REST, shows behind-fence history, then applies only later checkpoints once", async () => {
  const s = setup();
  const prices: (ChartPriceUpdate | null)[] = [];
  const unsubscribe = subscribeChartPrice(CURVE, expected, (price) => prices.push(price));
  s.client.start();
  assert.equal(s.sources.length, 1);
  assert.equal(s.loads.length, 1);
  assert.equal(new URL(s.urls[0], "https://blast.test").searchParams.get("activity"), "true");
  s.source().ready(10);
  s.source().emit("market", trade(11));
  s.loads.shift()!.resolve(answer(9));
  await settle();
  assert.notEqual(s.statuses.at(-1), "streaming");
  const behind = s.sections.at(-1)?.section;
  assert.equal(behind?.state === "available" && behind.data.candles[0].volumeQuote, 7n, "history behind the fence is shown; frames wait");
  assert.equal(prices.at(-1)?.provenance.checkpoint, 9, "its close is the best known price");
  const behindPrice = chartPriceRead(CURVE);
  assert.equal(behindPrice?.price != null && behindPrice.behindFence, true);
  assert.ok(s.timers.some(({ ms }) => ms === 2_000), "the next read waits past the read's own one-second retry");
  const read = s.client.refresh();
  s.source().emit("market", trade(10));
  s.source().emit("market", trade(11));
  s.loads.shift()!.resolve(answer(10));
  await read;
  s.flush();
  const latest = s.sections.at(-1)!.section;
  assert.equal(latest.state === "available" && latest.data.candles[0].volumeQuote, 12n);
  s.source().emit("market", trade(11, 3, 0)); // distinct outer frame, same actual trade
  s.source().emit("market", trade(11, 4, 1)); // next actual trade in the same checkpoint
  s.source().emit("market", trade(11, 4, 1));
  s.flush();
  const final = s.sections.at(-1)!.section;
  assert.equal(final.state === "available" && final.data.candles[0].volumeQuote, 17n);
  s.client.stop();
  unsubscribe();
  await settle();
  assert.equal(s.source().closed, false, "the socket lingers for a next screen");
  s.linger(); // the hub closes once no subscriber is left
  assert.equal(s.source().closed, true);
  assert.equal(s.timers.length, 0);
});

test("a chart shown stale while the relay's upstream lags streams again when it is fresh", async () => {
  const s = setup();
  s.client.start();
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(1) });
  s.source().ready(10);
  s.loads.shift()!.resolve(answer(10));
  await settle();
  assert.equal(s.statuses.at(-1), "streaming");
  s.source().emit("status", { state: "stale" });
  assert.equal(s.statuses.at(-1), "recovering");
  s.source().emit("status", { state: "fresh" });
  assert.equal(s.statuses.at(-1), "streaming", "no fence or read comes: the fresh upstream alone resumes streaming");
  assert.equal(s.loads.length, 0);
  s.client.stop();
});

test("the first cached close stays unpriced and becomes visibly delayed after 800ms without another read", t => {
  const s = setup();
  t.after(() => s.client.stop());
  s.advance(60_000);
  s.client.start([[CURVE, answer(10)]]);
  const seed = s.sections.at(-1)?.section;
  assert.equal(seed?.state, "stale");
  assert.equal(seed.reason, "refreshing-snapshot");
  assert.equal(chartPriceRead(CURVE), null);
  s.timers.find(timer => timer.ms === 800)!.run();
  assert.deepEqual(s.sections.at(-1)?.section, { ...seed, reason: "stream-reconnecting" });
  assert.equal(chartPriceRead(CURVE), null);
  assert.equal(s.loads.length, 1);
});

test("history from before the candles last shown names no price and says that it waits, until a trade passes them", async (t) => {
  const s = setup(undefined, undefined, null, undefined, undefined, () => 13);
  t.after(() => s.client.stop());
  const last = () => s.sections.at(-1)!.section;
  const waits = () => { const section = last(); return section.state === "stale" ? section.reason : null; };
  const older = (checkpoint: number): ChartPoolRead => {
    const read = answer(checkpoint);
    return read.section.state === "available" ? { ...read, section: { ...read.section, state: "stale", reason: "refreshing-snapshot" } } : read;
  };
  s.client.start();
  s.source().ready(10);
  s.loads.shift()!.resolve(older(10));
  await settle();
  assert.equal(waits(), "refreshing-snapshot");
  s.timers.find(timer => timer.ms === 800)!.run();
  assert.equal(waits(), "stream-reconnecting");
  s.source().emit("market", trade(12));
  s.flush();
  assert.equal(last().provenance?.checkpoint, 12, "its candle is drawn");
  assert.equal(waits(), "stream-reconnecting");
  assert.equal(chartPriceRead(CURVE), null, "a trade from before the shown ones is no current price");
  s.source().emit("market", trade(13));
  s.flush();
  assert.equal(chartPriceRead(CURVE), null, "nor is one of several in their last checkpoint");
  s.source().emit("market", trade(14));
  s.flush();
  assert.equal(last().state, "available");
  assert.notEqual(chartPriceRead(CURVE)?.price ?? null, null);
});

test("history from before the candles last shown confirms no price kept from before them", async (t) => {
  const first = setup();
  first.client.start();
  first.source().ready(12);
  first.loads.shift()!.resolve(answer(12));
  await settle();
  const kept = chartPriceRead(CURVE) as KnownChartPrice;
  assert.equal(kept.provenance.checkpoint, 12);
  first.client.stop();
  const s = setup(undefined, undefined, null, undefined, new Map([[CURVE, kept]]), () => 15);
  t.after(() => s.client.stop());
  s.client.start();
  s.source().ready(10);
  const older = answer(10);
  assert.ok(older.section.state === "available");
  s.loads.shift()!.resolve({ ...older, section: { ...older.section, state: "stale", reason: "refreshing-snapshot" } });
  await settle();
  const shown = chartPriceRead(CURVE);
  assert.equal(shown?.provenance.checkpoint, 12);
  assert.equal(shown?.price != null && shown.behindFence, true, "no order is priced with it");
});

// This fails if saved candles shown first bring back the price from before a trade without one, once the coin is left and opened again.
test("after a trade without a price, history from before the candles last shown brings no older price", async (t) => {
  const lastPrices = new Map<string, KnownChartPrice>();
  const s = setup(undefined, undefined, null, undefined, lastPrices, () => 13);
  s.client.start();
  s.source().ready(10);
  const older = answer(10);
  assert.ok(older.section.state === "available");
  const saved: ChartPoolRead = { ...older, section: { ...older.section, state: "stale", reason: "refreshing-snapshot" } };
  s.loads.shift()!.resolve(saved);
  await settle();
  for (const [checkpoint, price] of [[12, "2"], [14, null], [15, null]] as const) {
    s.source().emit("market", { ...trade(checkpoint), trade: { ...trade(checkpoint).trade, price } });
    s.flush();
    assert.equal(chartPriceRead(CURVE)?.price ?? null, null, `after ${checkpoint}`);
  }
  s.client.stop();
  const next = setup(undefined, undefined, null, undefined, s.client.leftPrices(), () => 15);
  t.after(() => next.client.stop());
  next.client.start([[CURVE, saved]]);
  next.source().ready(14);
  next.loads.shift()!.resolve(answer(14));
  await settle();
  next.flush();
  assert.equal(chartPriceRead(CURVE)?.price ?? null, null, "opened again");
  next.source().emit("market", { ...trade(16), trade: { ...trade(16).trade, price: "3" } });
  next.flush();
  assert.deepEqual([chartPriceRead(CURVE)?.price, chartPriceRead(CURVE)?.behindFence], ["3", undefined]);
});

test("a failed opening read reports the delay immediately and stopping cancels the grace period", async () => {
  const s = setup();
  s.advance(60_000);
  s.client.start([[CURVE, answer(10)]]);
  s.loads[0]!.reject(new Error("offline"));
  await settle();
  const failed = s.sections.at(-1)?.section;
  assert.equal(failed?.state, "stale");
  assert.equal(failed.reason, "stream-reconnecting");
  s.client.stop();
  assert.ok(!s.timers.some(timer => timer.ms === 800));
});

test("resolved unavailable history ends the opening refresh before the timer", async t => {
  const s = setup();
  t.after(() => s.client.stop());
  s.advance(60_000);
  s.client.start([[CURVE, answer(10)]]);
  s.loads[0]!.resolve({ page: null, section: { state: "unavailable", reason: "refused:offline" } });
  await settle();
  const section = s.sections.at(-1)?.section;
  assert.equal(section?.state, "stale");
  assert.equal(section.reason, "stream-reconnecting");
  assert.equal(chartPriceRead(CURVE), null);
});

test("a lost socket immediately ends the opening refresh", t => {
  const s = setup();
  t.after(() => s.client.stop());
  s.advance(60_000);
  s.client.start([[CURVE, answer(10)]]);
  s.source().ready(60_000);
  s.source().emit("error");
  const section = s.sections.at(-1)?.section;
  assert.equal(section?.state, "stale");
  assert.equal(section.reason, "stream-reconnecting");
});

test("explicit upstream lag gets no opening grace", t => {
  const s = setup();
  t.after(() => s.client.stop());
  const section = { state: "stale", data: page(), provenance: provenance(10), reason: "indexer-lag" } as const;
  s.client.start([[CURVE, { page: page(), section }]]);
  assert.deepEqual(s.sections.at(-1)?.section, section);
  assert.ok(!s.timers.some(timer => timer.ms === 800));
});

test("expired seed stays visible while one immediate read and a live fence catch up", async (t) => {
  const s = setup();
  t.after(() => s.client.stop());
  s.advance(1_680_000);
  s.client.start([[CURVE, answer(10)]]);
  const seed = s.sections.at(-1)?.section;
  assert.equal(seed?.state, "stale");
  assert.deepEqual(seed.data.candles, page().candles);
  assert.equal(chartPriceRead(CURVE), null);
  assert.equal(s.loads.length, 1, "do not wait for a poll");
  s.source().ready(1_680_000);
  assert.equal(s.loads.length, 1, "the fence joins the pending read");
  s.source().emit("market", trade(1_680_001));
  s.loads[0].resolve(answer(1_680_000));
  await settle();
  s.flush();
  s.timers.find(timer => timer.ms === 800)!.run();
  assert.equal(chartPriceRead(CURVE)?.price, "2", "trade received during the refresh wins");
  assert.equal(s.sections.at(-1)?.section.state, "available");
  const later = s.client.refresh();
  s.loads.at(-1)!.resolve({ page: null, section: { state: "unavailable", reason: "offline" } });
  await later;
  assert.equal(s.sections.at(-1)?.section.state, "available");
  assert.equal(chartPriceRead(CURVE)?.price, "2");
});

test("a seeded pool starts from its own fence and only a behind pool reads again", async () => {
  const s = setup([CURVE, VENUE]);
  s.client.start([[CURVE, answer(10)], [VENUE, answer(18, VENUE)]]);
  assert.equal(s.loads.length, 0);
  s.source().ready(10, CURVE);
  s.source().ready(20, VENUE);
  assert.deepEqual(s.loads.map(({ pool }) => pool), [VENUE]);
  s.source().emit("market", trade(10));
  s.source().emit("market", trade(11, 3));
  s.loads[0].resolve(answer(20, VENUE));
  await settle();
  s.flush();
  const curve = s.sections.filter(({ pool }) => pool === CURVE).at(-1)?.section;
  assert.equal(curve?.state === "available" && curve.data.candles[0].volumeQuote, 12n);
  assert.equal(s.statuses.at(-1), "streaming");
  s.client.stop();
});

test("periodic stale REST cannot erase already-applied trades or roll the header price back", async () => {
  const s = setup();
  const prices: (ChartPriceUpdate | null)[] = [];
  const unsubscribe = subscribeChartPrice(CURVE, expected, (price) => prices.push(price));
  s.client.start(); s.source().ready(10); s.loads.shift()!.resolve(answer(10)); await settle();
  assert.equal(prices.at(-1)?.cursor, null);
  s.source().emit("market", trade(12)); s.flush();
  assert.equal(prices.at(-1)?.price, "2");
  const refreshing = s.client.refresh();
  let done = false;
  const joined = s.client.refresh().then(() => { done = true; });
  await settle(); assert.equal(done, false, "manual refresh joins the actual in-flight read");
  const shown = s.sections.length;
  s.loads.shift()!.resolve(answer(11)); await refreshing; await joined;
  assert.equal(prices.at(-1)?.price, "2");
  assert.equal(s.sections.length, shown, "the older read changes nothing on screen");
  assert.equal(s.loads.length, 0, "and reads nothing more");
  s.client.stop(); unsubscribe();
});

test("a swap advances the close while the regular history read is in flight", async () => {
  const s = setup();
  const prices: (ChartPriceUpdate | null)[] = [];
  const unsubscribe = subscribeChartPrice(CURVE, expected, (price) => prices.push(price));
  s.client.start(); s.source().ready(10); s.loads.shift()!.resolve(answer(10)); await settle();

  const refresh = s.client.refresh();
  s.source().emit("market", trade(11));
  const latest = s.sections.at(-1)?.section;
  assert.equal(latest?.state === "available" && latest.data.candles.at(-1)?.close, "2");
  assert.equal(prices.at(-1)?.price, "2");

  s.loads.shift()!.resolve(answer(10)); await refresh;
  assert.equal(prices.at(-1)?.price, "2", "a periodic answer that raced the trade cannot roll it back");

  s.source().emit("error");
  assert.equal(prices.at(-1)?.price, "2", "the most recent confirmed swap stays on screen");
  const recoveryRead = s.client.refresh();
  s.loads.shift()!.resolve(answer(11)); await recoveryRead;
  assert.equal(prices.at(-1)?.provenance.checkpoint, 11, "a read as new as the shown trade is the best known price");
  const reconnect = s.timers.find((timer) => timer.ms === 500)!;
  reconnect.run();
  s.source().ready(12);
  assert.equal(prices.at(-1)?.provenance.checkpoint, 11, "a fence ahead of the read keeps its price until the next read");
  s.loads.shift()!.resolve(answer(12)); await settle();
  assert.equal(prices.at(-1)?.provenance.checkpoint, 12);
  s.client.stop(); unsubscribe();
});

test("one pool's newer snapshot never advances the other pool's independent cutoff", async () => {
  const s = setup([CURVE, VENUE]);
  s.client.start(); s.source().ready(10, CURVE); s.source().ready(20, VENUE);
  s.loads.find((load) => load.pool === CURVE)!.resolve(answer(10, CURVE));
  s.loads.find((load) => load.pool === VENUE)!.resolve(answer(20, VENUE)); await settle();
  s.source().emit("market", trade(11)); s.flush();
  const latest = s.sections.filter((item) => item.pool === CURVE).at(-1)!.section;
  assert.equal(latest.state === "available" && latest.data.candles[0].volumeQuote, 12n);
  assert.equal(new URL(s.urls[0], "https://blast.test").searchParams.getAll("pool").length, 2);
  s.client.stop();
});

test("an unpriced trade keeps both readouts blank through history reads and a reconnect", async (t) => {
  const s = setup();
  const prices: (ChartPriceUpdate | null)[] = [];
  t.after(subscribeChartPrice(CURVE, expected, (price) => prices.push(price)));
  s.client.start(); s.source().ready(10); s.loads.shift()!.resolve(answer(10)); await settle();
  t.after(() => s.client.stop());
  const unpriced = trade(11);
  s.source().emit("market", { ...unpriced, trade: { ...unpriced.trade, price: null } });
  assert.equal(prices.at(-1), null);
  s.source().emit("error");
  assert.equal(prices.at(-1), null, "a drop before paint cannot restore the preceding close");
  const read = s.client.refresh();
  s.loads.shift()!.resolve(answer(11)); await read;
  assert.equal(prices.at(-1), null, "candles alone can omit the unpriced trade");
  s.timers.find(({ ms }) => ms === 500)!.run();
  s.source().emit("status", { state: "live", pool_key: CURVE, checkpoint: 12, cursor: "12:0:0:0", provenance: wireProvenance(12), price_missing: true });
  s.loads.shift()!.resolve(answer(12)); await settle();
  assert.equal(prices.at(-1), null);
  s.source().emit("market", trade(13)); s.flush();
  assert.equal(prices.at(-1)?.price, "2");
});

test("a healthy heartbeat cannot validate a delayed frame or renew old price proof", async (t) => {
  const s = setup();
  const prices: (ChartPriceUpdate | null)[] = [];
  t.after(subscribeChartPrice(CURVE, expected, (price) => prices.push(price)));
  s.client.start();
  t.after(() => s.client.stop());
  s.source().emit("hint", { type: "hello", heartbeat: true, provenance: wireProvenance(10) });
  s.source().ready(10); s.loads.shift()!.resolve(answer(10)); await settle();
  assert.equal(prices.at(-1)?.price, "1");
  s.advance(30_000);
  s.source().emit("heartbeat");
  s.timers.find(({ ms }) => ms === 29_980)!.run();
  assert.equal(prices.at(-1), null, "proof expires while the socket remains connected");
  s.advance(1_000);
  s.source().emit("market", trade(11)); s.flush();
  assert.equal(prices.at(-1), null, "a frame delayed in transit cannot republish the old close");
  assert.equal(s.source().closed, false);
});

test("a silent market stream retains the proven close while it reconnects", async (t) => {
  const s = setup();
  const prices: (ChartPriceUpdate | null)[] = [];
  t.after(subscribeChartPrice(CURVE, expected, (price) => prices.push(price)));
  s.client.start();
  t.after(() => s.client.stop());
  s.source().emit("hint", { type: "hello", heartbeat: true, heartbeat_ms: 4_000, provenance: wireProvenance(10) });
  s.source().ready(10);
  s.loads.shift()!.resolve(answer(10));
  await settle();
  assert.equal(prices.at(-1)?.price, "1");

  const initialDeadline = s.timers.find(({ ms }) => ms === 9_000);
  assert.ok(initialDeadline, "the advertised cadence sets a nine-second deadline");
  s.advance(6_000);
  s.source().emit("heartbeat");
  assert.equal(s.timers.includes(initialDeadline), false, "the first upstream pong resets the startup deadline");
  const handshakeDeadline = s.timers.find(({ ms }) => ms === 9_000);
  assert.ok(handshakeDeadline);
  s.advance(4_000);
  s.source().emit("heartbeat");
  assert.equal(s.timers.includes(handshakeDeadline), false, "a healthy heartbeat resets the deadline");
  assert.equal(prices.at(-1)?.price, "1");

  const renewedDeadline = s.timers.find(({ ms }) => ms === 9_000);
  assert.ok(renewedDeadline);
  s.advance(9_000);
  renewedDeadline.run();
  assert.equal(s.source().closed, true);
  assert.equal(prices.at(-1)?.price, "1");
  assert.equal(chartPriceRead(CURVE)?.price, "1");
  const background = s.client.refresh();
  s.loads.shift()!.reject(new Error("offline"));
  await background;
  assert.equal(chartPriceRead(CURVE)?.price, "1", "a failed fallback read keeps the confirmed close");
  assert.equal(s.sections.at(-1)?.section.state, "available");
  const unavailable = s.client.refresh();
  s.loads.shift()!.resolve({ page: null, section: { state: "unavailable", reason: "service-unavailable" } });
  await unavailable;
  assert.equal(chartPriceRead(CURVE)?.price, "1", "a transient unavailable response keeps the confirmed close");
  assert.equal(s.sections.at(-1)?.section.state, "available");
});

// This fails if a quiet coin's price goes blank seconds into an outage, or an old price outlives 30 seconds without live data.
test("a quiet coin's price outlives its lost socket by 30 seconds, then ends with the chart marked delayed", async () => {
  for (const loss of ["refused", "offline"] as const) {
    const s = setup([CURVE], undefined, null, false);
    s.client.start();
    s.source().ready(10);
    s.source().emit("hint", { type: "hello", provenance: wireProvenance(10) });
    s.loads.shift()!.resolve(answer(10));
    await settle();
    s.timers.find(({ ms }) => ms === 30_000 - 20)!.run();
    assert.equal(chartPriceRead(CURVE)?.price, "1", "live, a price without a new trade stays the price");

    if (loss === "offline") s.network(false);
    else {
      s.source().emit("error");
      s.timers.find(({ ms }) => ms === 500)!.run();
      for (const listener of s.source().listeners.get("refused")!) listener({ data: "2500" });
    }
    const poll = s.client.refresh();
    s.loads.shift()!.reject(new Error("Failed to fetch"));
    await poll;
    const kept = chartPriceRead(CURVE);
    assert.deepEqual([kept?.price, kept && "behindFence" in kept], ["1", true], loss);

    s.timers.find(({ ms }) => ms === 30_000)!.run();
    assert.equal(chartPriceRead(CURVE), null, loss);
    assert.equal(s.sections.at(-1)?.section.state, "stale", loss);
    s.client.stop();
  }
});

test("a price waiting for paint stays quiet if the socket drops", async (t) => {
  const s = setup();
  t.after(() => s.client.stop());
  s.client.start();
  s.source().ready(10);
  s.loads.shift()!.resolve(answer(10));
  await settle();
  s.source().emit("market", trade(11));
  s.source().emit("market", trade(12));
  const beforeDrop = chartPriceRead(CURVE);
  assert.ok(beforeDrop && beforeDrop.price !== null);
  assert.equal(beforeDrop.cursor, "11:1:0:2");

  s.source().emit("error");
  s.flush();
  const price = chartPriceRead(CURVE);
  assert.ok(price && price.price !== null);
  assert.equal(price.cursor, "12:1:0:2");
  assert.equal(price.quiet, true);
  assert.equal(price.behindFence, true);
});

test("disconnect invalidates prices, settles late reads harmlessly and retries with bounded backoff", async () => {
  const s = setup();
  const prices: (ChartPriceUpdate | null)[] = [];
  const unsubscribe = subscribeChartPrice(CURVE, expected, (price) => prices.push(price));
  s.client.start(); s.source().ready(10);
  const old = s.loads.shift()!;
  s.source().emit("error");
  assert.equal(s.source().closed, true);
  assert.equal(prices.at(-1), null);
  old.resolve(answer(10)); await settle();
  assert.equal(s.sections.length, 0);
  const reconnect = s.timers.find((timer) => timer.ms === 500)!;
  s.timers.splice(s.timers.indexOf(reconnect), 1); reconnect.run();
  assert.equal(s.sources.length, 2);
  s.source().ready(12); const loading = s.loads.at(-1)!;
  s.client.stop(); loading.resolve(answer(12)); await settle();
  assert.equal(s.sections.length, 0);
  unsubscribe();
  s.linger();
  assert.equal(s.timers.length, 0);
});

// This fails if a chart whose history read lags behind a busy pool ends the tab's socket, or
// re-fences its other pool, instead of reading that one pool again through its newest frame.
test("a buffer overflow re-fences only its pool, and a foreign deployment's fence ends nothing", async () => {
  const s = setup([CURVE, VENUE]);
  s.client.start(); s.source().ready(10); s.source().ready(10, VENUE);
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(10) });
  for (let i = 0; i < 129; i++) s.source().emit("market", trade(11 + i));
  assert.equal(s.source().closed, false, "the socket stays");
  assert.equal(s.sources.length, 1);
  assert.equal(s.statuses.at(-1), "recovering");
  s.loads.find((load) => load.pool === CURVE)!.resolve(answer(10));
  s.loads.find((load) => load.pool === VENUE)!.resolve(answer(10, VENUE));
  await settle();
  const retry = s.timers.find((timer) => timer.ms === 2_000)!;
  s.timers.splice(s.timers.indexOf(retry), 1); retry.run();
  assert.deepEqual(s.loads.filter((load) => load.at !== null).map(({ pool, at }) => [pool, at]).at(-1), [CURVE, 114], "the pool reads through the frame that overflowed (the 64 KiB bound comes first)");
  assert.equal(s.loads.filter((load) => load.pool === VENUE).length, 1, "the other pool reads nothing more");
  s.client.stop();
  const foreign = setup(); foreign.client.start();
  foreign.source().emit("status", { state: "live", pool_key: CURVE, checkpoint: 10, cursor: "10:0:0:0", provenance: { ...wireProvenance(10), deployment_fingerprint: "cd".repeat(32) } });
  assert.equal(foreign.source().closed, false);
  foreign.source().emit("market", trade(11));
  assert.equal(foreign.loads.length, 1, "a frame for a pool without a fence is dropped");
  foreign.loads.shift()!.resolve(answer(10)); await settle(); foreign.client.stop();
});

test("a burst of accepted frames produces one pending chart repaint", async () => {
  const s = setup();
  s.client.start(); s.source().ready(10); s.loads.shift()!.resolve(answer(10)); await settle();
  s.source().emit("market", trade(11));
  const first = s.sections.at(-1)?.section;
  assert.equal(first?.state === "available" && first.data.candles[0].volumeQuote, 12n, "first buy reaches the chart in the receipt turn");
  const count = s.sections.length;
  s.source().emit("market", trade(12)); s.source().emit("market", trade(13));
  assert.equal(s.sections.length, count);
  assert.equal(s.publications.length, 1, "one pending repaint for a burst of accepted frames");
  s.flush();
  const final = s.sections.at(-1)?.section;
  assert.equal(final?.state === "available" && final.data.candles[0].volumeQuote, 22n);
  s.flush();
  assert.equal(s.publications.length, 0, "an idle chart stops scheduling paints");
  s.client.stop();
});

test("a fenced close stays current without trades in the selected range", async () => {
  const s = setup([CURVE], NOW);
  const prices: (ChartPriceUpdate | null)[] = [];
  const unsubscribe = subscribeChartPrice(CURVE, expected, (price) => prices.push(price));
  const prior = { ...page().candles[0], bucketStart: NOW - 86_400_000 };
  const history = { ...page(), candles: [prior] };
  s.client.start();
  s.source().ready(10);
  s.loads.shift()!.resolve({ page: history, section: { state: "available", data: history, provenance: provenance(10) } });
  await settle();
  assert.equal(prices.at(-1)?.price, "1");
  const refresh = s.client.refresh();
  s.source().emit("market", trade(11));
  assert.equal(prices.at(-1)?.price, "2");
  const latest = s.sections.at(-1)?.section;
  assert.equal(latest?.state === "available" && latest.data.candles.at(-1)?.open, prior.close);
  s.loads.shift()!.resolve(answer(10));
  await refresh;
  assert.equal(prices.at(-1)?.price, "2");
  s.client.stop();
  unsubscribe();
});

test("bounded empty history recovers the trade's previous-close anchor before publishing its price", async () => {
  const s = setup([CURVE], NOW);
  const prices: (ChartPriceUpdate | null)[] = [];
  const unsubscribe = subscribeChartPrice(CURVE, expected, (price) => prices.push(price));
  s.client.start(); s.source().ready(10);
  s.loads.shift()!.resolve({ page: { ...page(), candles: [] }, section: { state: "empty", provenance: provenance(10) } }); await settle();
  s.source().emit("market", trade(11)); s.flush();
  assert.equal(prices.at(-1), null);
  assert.equal(s.statuses.at(-1), "recovering");
  const retry = s.timers.find((timer) => timer.ms === 500)!;
  s.timers.splice(s.timers.indexOf(retry), 1); retry.run();
  const authoritative = { ...page(), candles: [{ ...page().candles[0], close: "2", high: "2", volumeQuote: 5n, volumeMeme: 3n }] };
  s.loads.shift()!.resolve({ page: authoritative, section: { state: "available", data: authoritative, provenance: provenance(11) } }); await settle();
  assert.equal(prices.at(-1)?.price, "2");
  assert.equal(prices.at(-1)?.cursor, null);
  s.client.stop(); unsubscribe();
});

test("a quiet pool with no close after the checkpoint still shows the price", async (t) => {
  const s = setup();
  const prices: (ChartPriceUpdate | null)[] = [];
  t.after(subscribeChartPrice(CURVE, expected, (price) => prices.push(price)));
  s.client.start();
  t.after(() => s.client.stop());
  // The stream never serves this pool: its history polls carry the page.
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(10) });
  s.source().emit("status", { state: "unavailable", pool_key: CURVE });
  assert.equal(s.statuses.at(-1), "unavailable");
  s.loads.shift()!.resolve(answer(10)); await settle();
  assert.equal(prices.at(-1)?.price, "1");
  assert.equal(prices.at(-1)?.cursor, null);
  // No trade since: the next poll's last close is still the one before its checkpoint.
  s.timers.find(({ ms }) => ms === 15_000)!.run();
  s.loads.shift()!.resolve(answer(14)); await settle();
  assert.equal(prices.at(-1)?.price, "1");
  assert.equal(prices.at(-1)?.provenance.checkpoint, 14);
  assert.ok(s.sections.every(({ section }) => section.state === "available"), "nothing turns stale");
  // A pool read before the stream gave up on it keeps its price too.
  const latePrices: (ChartPriceUpdate | null)[] = [];
  t.after(subscribeChartPrice(VENUE, expected, (price) => latePrices.push(price)));
  const shown = setup([VENUE]);
  t.after(() => shown.client.stop());
  shown.client.start();
  shown.loads.shift()!.resolve(answer(10, VENUE)); await settle();
  shown.source().emit("hint", { type: "hello", provenance: wireProvenance(10) });
  shown.source().emit("status", { state: "unavailable", pool_key: VENUE });
  assert.equal(latePrices.at(-1)?.price, "1");
  assert.ok(shown.sections.every(({ section }) => section.state === "available"));
});

test("the hello clears the connection deadline, a pool waiting for its fence does not end the socket, and a missing hello reconnects", async () => {
  const s = setup([CURVE, VENUE]);
  s.client.start(); s.source().ready(10, CURVE);
  assert.ok(s.timers.some((timer) => timer.ms === 10_000));
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(10) });
  assert.equal(s.timers.some((timer) => timer.ms === 10_000), false, "VENUE's fence is its own: the socket is up");
  s.source().ready(20, VENUE);
  for (const load of s.loads) load.resolve(answer(load.pool === CURVE ? 10 : 20, load.pool));
  await settle(); s.client.stop();
  const stalled = setup(); stalled.client.start();
  const deadline = stalled.timers.find((timer) => timer.ms === 10_000)!;
  stalled.timers.splice(stalled.timers.indexOf(deadline), 1); deadline.run();
  assert.equal(stalled.source().closed, true);
  assert.equal(stalled.statuses.at(-1), "reconnecting");
  stalled.loads.shift()!.resolve(answer(10)); await settle(); stalled.client.stop();
});

function round(checkpoint: number, bidders: number) {
  return { type: "opening_round", cursor: `${checkpoint}:2:0:0`, checkpoint, timestamp_ms: NOW + checkpoint, pool_key: CURVE, provenance: wireProvenance(checkpoint), opening_round: { duration_ms: "3600000", starts_at_ms: String(NOW), ends_at_ms: String(NOW + 3_600_000), total_committed_quote: "5", bidder_count: bidders, settlement: null, delivered_count: 0, undelivered_count: bidders, state: "open" } };
}

// This fails if a chart whose network was down waits out its failed reads, or a read lost in the dead network, once the stream is back.
test("a stream back after a long outage reads history at once, whatever failed or hangs from the outage", async () => {
  for (const hanging of [false, true]) {
    const s = setup();
    const run = (ms: number) => { const timer = s.timers.find((item) => item.ms === ms)!; s.timers.splice(s.timers.indexOf(timer), 1); timer.run(); };
    s.client.start();
    s.source().ready(10);
    s.loads.shift()!.resolve(answer(10));
    await settle();

    s.source().emit("error");
    run(500);
    for (const listener of s.source().listeners.get("refused")!) listener({ data: "2500" });
    const outage = s.client.refresh();
    s.loads.shift()!.reject(new Error("Failed to fetch"));
    await outage;
    for (const backoff of [500, 1_000, 2_000]) {
      run(backoff);
      s.loads.shift()!.reject(new Error("Failed to fetch"));
      await settle();
    }
    if (hanging) run(4_000);
    const lost = hanging ? s.loads.shift()! : null;

    s.advance(2_500);
    run(2_500);
    s.source().ready(40);
    assert.deepEqual(s.loads.map(({ at }) => at), [40], "one read, at the new fence, with no wait");
    s.loads.shift()!.resolve(answer(40));
    await settle();
    assert.equal(s.statuses.at(-1), "streaming");
    lost?.resolve(answer(12));
    await settle();
    s.flush();
    assert.equal(chartPriceRead(CURVE)?.provenance.checkpoint, 40, "the lost read's late answer changes nothing");
    s.client.stop();
  }
});

// This fails if a read lost while the tab was offline holds the chart once the network is back, or one sent just now is asked twice.
test("a read sent while the tab was offline does not hold up the one that live data asks for, unless it is still young", async () => {
  for (const [age, asked] of [[1_500, [40]], [500, []]] as const) {
    const s = setup();
    s.client.start();
    s.source().ready(10);
    s.loads.shift()!.resolve(answer(10));
    await settle();
    s.network(false);
    void s.client.refresh();
    const read = s.loads.shift()!;
    s.network(true);
    s.advance(age);
    fire(s, 500);
    s.source().ready(40);
    assert.deepEqual(s.loads.map(({ at }) => at), asked);
    (s.loads.shift() ?? read).resolve(answer(40));
    await settle();
    assert.equal(s.statuses.at(-1), "streaming");
    if (!asked.length) fire(s, 500); // it would be a second old now, but it answered
    assert.equal(s.loads.length, 0);
    s.client.stop();
  }
});

test("opening round frames reach the coin page without buffering, reloading history or reconnecting", async () => {
  const s = setup();
  const rounds: ChartRoundUpdate[] = [];
  const unsubscribe = subscribeChartRound(CURVE, expected, (update) => rounds.push(update));
  const foreign = subscribeChartRound(CURVE, { ...expected, deployment: "cd".repeat(32) }, () => assert.fail("foreign deployment"));
  s.client.start(); s.source().ready(10);
  // A bid placed while the stream was away comes with the fence that ends the gap.
  s.source().emit("status", { state: "live", pool_key: CURVE, checkpoint: 10, cursor: "10:0:0:0", provenance: wireProvenance(10), opening_round: round(10, 7).opening_round });
  assert.deepEqual(rounds.splice(0).map(({ openingRound, provenance }) => [openingRound.bidderCount, provenance.checkpoint]), [[7, 10]]);
  // While history loads, more rounds than the frame buffer holds still pass straight through.
  for (let i = 0; i < 200; i++) s.source().emit("market", round(11 + i, i + 1));
  assert.equal(s.source().closed, false);
  assert.equal(rounds.length, 200);
  assert.equal(rounds.at(-1)?.openingRound.bidderCount, 200);
  assert.equal(rounds.at(-1)?.provenance.checkpoint, 210);
  s.loads.shift()!.resolve(answer(10)); await settle();
  const sections = s.sections.length;
  s.source().emit("market", round(300, 201));
  s.source().emit("market", trade(301));
  s.flush();
  assert.equal(rounds.at(-1)?.openingRound.bidderCount, 201);
  assert.equal(s.sources.length, 1);
  assert.equal(s.source().closed, false);
  assert.equal(s.loads.length, 0, "no history refetch");
  const latest = s.sections.at(-1)!.section;
  assert.equal(s.sections.length, sections + 1, "only the trade repaints the chart");
  assert.equal(latest.state === "available" && latest.data.candles[0].volumeQuote, 12n);
  s.client.stop(); unsubscribe(); foreign();
});

test("history read before the stream's fence starts the stream without a second read; an older one reads again", async () => {
  const s = setup([CURVE, VENUE]);
  s.client.start();
  assert.deepEqual(s.loads.map((load) => load.pool), [CURVE, VENUE]);
  s.loads.shift()!.resolve(answer(10));
  s.loads.shift()!.resolve(answer(8, VENUE));
  await settle();
  s.source().ready(10);
  s.source().ready(9, VENUE);
  assert.deepEqual(s.loads.map((load) => load.pool), [VENUE], "only the venue read is behind its fence");
  s.loads.shift()!.resolve(answer(9, VENUE));
  await settle();
  assert.equal(s.statuses.at(-1), "streaming");
  s.source().emit("market", trade(11));
  s.flush();
  const latest = s.sections.findLast((item) => item.pool === CURVE)!.section;
  assert.equal(latest.state === "available" && latest.data.candles[0].volumeQuote, 12n, "frames after the kept read apply");
  s.client.stop();
});

test("a read behind the fence but past the pool's last event starts the stream without a second read", async () => {
  const s = setup([CURVE, VENUE]);
  // The stream fences each pool at 12; the curve last traded at 8, the venue at 11.
  const fence = (poolKey: string, last: number) =>
    s.source().emit("status", { state: "live", pool_key: poolKey, checkpoint: 12, cursor: `${last}:1:0:2`, provenance: wireProvenance(12) });
  s.client.start();
  assert.deepEqual(s.loads.map((load) => load.pool), [CURVE, VENUE]);
  fence(CURVE, 8);
  s.loads.shift()!.resolve(answer(10));
  s.loads.shift()!.resolve(answer(10, VENUE));
  await settle();
  fence(VENUE, 11);
  assert.deepEqual(s.loads.map(({ pool, at }) => [pool, at]), [[VENUE, 11]], "only the venue, which traded after its read, reads again, up to that trade");
  assert.ok(!s.timers.some(({ ms }) => ms === 2_000), "no behind-fence retry for the curve");
  s.loads.shift()!.resolve(answer(11, VENUE));
  await settle();
  assert.equal(s.loads.length, 0);
  assert.equal(s.statuses.at(-1), "streaming");
  s.source().emit("market", trade(13));
  s.flush();
  const latest = s.sections.findLast((item) => item.pool === CURVE)!.section;
  assert.equal(latest.state === "available" && latest.data.candles[0].volumeQuote, 12n, "frames after the fence apply on the kept read");
  s.client.stop();
});

test("a migrated coin's curve history is read once, then only its venue pool is polled", async () => {
  const migration = { cursor: "5:0:0:0", timestampMs: NOW + 5, curvePoolKey: CURVE, venuePoolKey: VENUE };
  const migrated = (checkpoint: number, poolKey: string): ChartPoolRead => {
    const data = { ...page(poolKey), migration };
    return { page: data, section: { state: "available", data, provenance: provenance(checkpoint) } };
  };
  const s = setup([CURVE, VENUE], undefined, migration);
  s.client.start();
  s.loads.shift()!.resolve(migrated(10, CURVE));
  s.loads.shift()!.resolve(migrated(10, VENUE));
  await settle();
  const poll = () => s.timers.find((timer) => timer.ms === 15_000)!.run();
  poll();
  assert.deepEqual(s.loads.map((load) => load.pool), [VENUE]);
  s.loads.shift()!.resolve(migrated(11, VENUE));
  await settle();
  poll();
  assert.deepEqual(s.loads.map((load) => load.pool), [VENUE]);
  s.client.stop();
});

test("the live screen reads no history on the poll while the stream is live, and polls again once it drops", async () => {
  const s = setup([CURVE], undefined, null, false);
  s.client.start();
  s.source().ready(10);
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(10) });
  s.loads.shift()!.resolve(answer(10));
  await settle();
  const poll = () => s.timers.find((timer) => timer.ms === 15_000)!.run();
  poll();
  poll();
  assert.equal(s.loads.length, 0);
  s.source().emit("error");
  await settle();
  s.loads.splice(0);
  poll();
  assert.deepEqual(s.loads.map((load) => load.pool), [CURVE]);
  s.client.stop();
});

// This fails if one pool the relay cannot serve stops the chart's other pool from streaming, or
// leaves that pool without polls.
test("the live screen polls only the pool that is not live; the other streams without reads", async () => {
  const s = setup([CURVE, VENUE], undefined, null, false);
  s.client.start();
  s.source().ready(10);
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(10) });
  s.source().emit("status", { state: "unavailable", pool_key: VENUE });
  for (const load of s.loads.splice(0)) load.resolve(answer(10, load.pool));
  await settle();
  const poll = () => s.timers.find((timer) => timer.ms === 15_000)!.run();
  poll();
  assert.deepEqual(s.loads.map((load) => load.pool), [VENUE]);
  for (const load of s.loads.splice(0)) load.resolve(answer(11, load.pool));
  await settle();
  s.source().emit("market", trade(12));
  assert.equal(s.source().closed, false);
  assert.equal(s.statuses.includes("reconnecting"), false);
  s.client.stop();
});

// This fails if the live screen reads a quiet pool's history again while its stream stays live.
test("on a live stream a quiet pool keeps its price with no reads; it ends, and reads resume, once the stream is stale", async (t) => {
  const s = setup([CURVE], undefined, null, false);
  const prices: (ChartPriceUpdate | null)[] = [];
  t.after(subscribeChartPrice(CURVE, expected, (price) => prices.push(price)));
  s.client.start();
  t.after(() => s.client.stop());
  s.source().ready(10);
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(10) });
  s.loads.shift()!.resolve(answer(10));
  await settle();
  const poll = () => s.timers.find((timer) => timer.ms === 15_000)!.run();
  s.advance(30_000);
  s.timers.find(({ ms }) => ms === 29_980)!.run();
  poll();
  s.advance(60_000);
  poll();
  assert.equal(s.loads.length, 0, "no read while the pool is live");
  assert.equal(prices.includes(null), false, "the price outlives its proof while the pool is live");
  s.source().emit("market", trade(90_000)); s.flush();
  assert.equal(prices.at(-1)?.provenance.checkpoint, 90_000, "a trade still moves it");
  s.advance(31_000);
  s.timers.filter(({ ms }) => ms === 29_980).at(-1)!.run();
  s.source().emit("status", { state: "stale" });
  assert.equal(prices.at(-1), null, "a held price ends when the stream goes stale");
  poll();
  assert.deepEqual(s.loads.map((load) => load.pool), [CURVE], "and the reads resume");
});

// This fails if a price whose proof is still running is dropped when the stream goes stale, or held once it runs out there.
test("a price within its proof stays when the stream goes stale, and ends when the proof runs out there", async (t) => {
  const s = setup([CURVE], undefined, null, false);
  const prices: (ChartPriceUpdate | null)[] = [];
  t.after(subscribeChartPrice(CURVE, expected, (price) => prices.push(price)));
  s.client.start();
  t.after(() => s.client.stop());
  s.source().ready(10);
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(10) });
  s.loads.shift()!.resolve(answer(10));
  await settle();
  s.source().emit("status", { state: "stale" });
  assert.equal(prices.includes(null), false);
  s.advance(30_000);
  s.timers.find(({ ms }) => ms === 29_980)!.run();
  assert.equal(prices.at(-1), null);
});

// This fails if a quiet pool's price, dropped during a short stale spell, stays "—" once the stream is live again.
test("a price dropped while the stream was stale is read again on the next tick once it is live, even after a failed read", async (t) => {
  const s = setup([CURVE], undefined, null, false);
  const prices: (ChartPriceUpdate | null)[] = [];
  t.after(subscribeChartPrice(CURVE, expected, (price) => prices.push(price)));
  s.client.start();
  t.after(() => s.client.stop());
  s.source().ready(10);
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(10) });
  s.loads.shift()!.resolve(answer(10));
  await settle();
  const poll = () => s.timers.find((timer) => timer.ms === 15_000)!.run();
  s.advance(30_000);
  s.timers.find(({ ms }) => ms === 29_980)!.run();
  s.source().emit("status", { state: "stale" });
  s.source().emit("status", { state: "fresh" });
  assert.equal(prices.at(-1), null);
  assert.equal(s.statuses.at(-1), "streaming");
  poll();
  assert.deepEqual(s.loads.map((load) => load.pool), [CURVE], "the missing price is read");
  s.loads.shift()!.reject(new Error("429"));
  await settle();
  assert.equal(s.statuses.at(-1), "streaming", "a failed read leaves the live chart as it is");
  s.advance(1_000);
  poll();
  s.loads.shift()!.resolve(answer(31_000));
  await settle();
  assert.equal(prices.at(-1)?.provenance.checkpoint, 31_000, "the price returns");
  poll();
  assert.equal(s.loads.length, 0, "and the reads rest again");
});

// This fails if a re-fence of a quiet pool never reads again, or blanks the price until that read lands.
test("a quiet pool fenced again after its proof ran out keeps its price until the next tick reads it", async (t) => {
  const s = setup([CURVE], undefined, null, false);
  const prices: (ChartPriceUpdate | null)[] = [];
  t.after(subscribeChartPrice(CURVE, expected, (price) => prices.push(price)));
  s.client.start();
  t.after(() => s.client.stop());
  s.source().ready(10);
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(10) });
  s.loads.shift()!.resolve(answer(10));
  await settle();
  s.advance(40_000);
  s.source().emit("status", { state: "recovering", pool_key: CURVE });
  s.source().ready(10);
  assert.equal(s.loads.length, 0, "the fence reuses the read that reaches it");
  assert.equal(prices.at(-1)?.provenance.checkpoint, 10);
  s.timers.find((timer) => timer.ms === 15_000)!.run();
  assert.deepEqual(s.loads.map((load) => load.pool), [CURVE]);
  s.loads.shift()!.resolve(answer(40_000));
  await settle();
  assert.equal(prices.at(-1)?.provenance.checkpoint, 40_000);
});

test("on a live stream a quiet pool shown stale reads again on the next tick and recovers its price", async (t) => {
  const s = setup([CURVE], undefined, null, false);
  const prices: (ChartPriceUpdate | null)[] = [];
  t.after(subscribeChartPrice(CURVE, expected, (price) => prices.push(price)));
  s.client.start();
  t.after(() => s.client.stop());
  s.source().ready(10);
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(10) });
  s.loads.shift()!.resolve(answer(10));
  await settle();
  s.advance(60_000);
  s.source().emit("market", trade(20)); s.flush();
  assert.equal(s.sections.at(-1)?.section.state, "stale");
  assert.equal(prices.at(-1), null);
  assert.equal(s.statuses.at(-1), "streaming");
  s.timers.find((timer) => timer.ms === 15_000)!.run();
  assert.deepEqual(s.loads.map((load) => load.pool), [CURVE], "stale history is read again");
  s.loads.shift()!.resolve(answer(60_000));
  await settle();
  assert.equal(prices.at(-1)?.provenance.checkpoint, 60_000, "the price returns once the indexer catches up");
});

// This fails if a refused socket (off, 4429, or failing) leaves the live
// screen without history polls until the socket comes back.
test("while the socket is refused the live screen's history polls resume, and stop again once it is live", async () => {
  const s = setup([CURVE], undefined, null, false);
  s.client.start();
  s.source().ready(10);
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(10) });
  s.loads.shift()!.resolve(answer(10));
  await settle();
  const poll = async () => {
    s.timers.find((timer) => timer.ms === 15_000)!.run();
    const read = s.loads.splice(0);
    for (const load of read) load.resolve(answer(10));
    await settle();
    return read.map((load) => load.pool);
  };
  assert.deepEqual(await poll(), [], "no read while live");
  s.source().listeners.get("refused")![0]!({ data: "600000" });
  await settle();
  assert.equal(s.statuses.at(-1), "unavailable");
  s.loads.splice(0);
  assert.deepEqual(await poll(), [CURVE]);
  assert.deepEqual(await poll(), [CURVE], "every poll reads while the hub is not live");
  const retry = s.timers.find((timer) => timer.ms === 600_000)!;
  s.timers.splice(s.timers.indexOf(retry), 1);
  retry.run();
  s.source().ready(10);
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(10) });
  await settle();
  s.loads.splice(0).forEach((load) => load.resolve(answer(10)));
  await settle();
  assert.deepEqual(await poll(), [], "the socket is back: polls stop");
  s.client.stop();
});

test("a tab shown after a long hide reads history at once, as a fresh chart did", async () => {
  let visible = true;
  let onVisibility = () => {};
  const timers: { run: () => void; ms: number }[] = [];
  const schedule = (run: () => void, ms: number) => { const timer = { run, ms }; timers.push(timer); return () => { const index = timers.indexOf(timer); if (index >= 0) timers.splice(index, 1); }; };
  const hub = new MarketStreamHub({
    createSource: () => new Source(), schedule, defer: queueMicrotask, random: () => 0, visible: () => visible,
    onVisibilityChange: (listener) => { onVisibility = listener; return () => {}; },
  });
  const loads: string[] = [];
  const client = new ChartStream({
    pools: [CURVE], expected, migration: () => null, request: () => chartRequest({ interval: "1s", range: "all" }, NOW),
    load: (pool) => { loads.push(pool); return Promise.resolve(answer(9, pool)); },
    onSection: () => {}, onStatus: () => {}, hub, visible: () => visible, schedule, publish: () => () => {}, random: () => 0,
  });
  client.start();
  assert.equal(loads.length, 1);
  await settle();
  visible = false;
  onVisibility();
  const grace = timers.at(-1)!; // the hub's hide grace, beside the chart's own 15 s poll
  assert.equal(grace.ms, 15_000);
  timers.splice(timers.indexOf(grace), 1);
  grace.run();
  visible = true;
  onVisibility();
  assert.equal(loads.length, 2);
  client.stop();
});

/** The live screen's chart on a tab the trader can hide and show again; it streams from checkpoint 10. */
async function hideable(t: import("node:test").TestContext, initial = answer(10)) {
  let visible = true;
  let onVisibility = () => {};
  let now = NOW;
  const sources: Source[] = [];
  const timers: { run: () => void; ms: number }[] = [];
  const schedule = (run: () => void, ms: number) => { const timer = { run, ms }; timers.push(timer); return () => { const index = timers.indexOf(timer); if (index >= 0) timers.splice(index, 1); }; };
  const hub = new MarketStreamHub({
    createSource: () => { const source = new Source(); sources.push(source); return source; }, schedule, defer: queueMicrotask, random: () => 0, visible: () => visible,
    onVisibilityChange: (listener) => { onVisibility = listener; return () => {}; },
  });
  const loads: { resolve: (answer: ChartPoolRead) => void; reject: (error: unknown) => void }[] = [];
  const sections: Section<PoolCandlePage>[] = [];
  const statuses: ChartStreamStatus[] = [];
  const prices: (ChartPriceUpdate | null)[] = [];
  t.after(subscribeChartPrice(CURVE, expected, (price) => prices.push(price)));
  const client = new ChartStream({
    pools: [CURVE], expected, migration: () => null, request: () => chartRequest({ interval: "1s", range: "all" }, NOW), livePolls: false,
    load: () => new Promise<ChartPoolRead>((resolve, reject) => loads.push({ resolve, reject })),
    onSection: (_pool, section) => sections.push(section), onStatus: (status) => statuses.push(status),
    hub, visible: () => visible, schedule, now: () => now, publish: () => () => {}, random: () => 0,
  });
  client.start();
  t.after(() => client.stop());
  sources.at(-1)!.ready(10);
  sources.at(-1)!.emit("hint", { type: "hello", provenance: wireProvenance(10) });
  loads.shift()!.resolve(initial);
  await settle();
  assert.equal(statuses.at(-1), "streaming");
  /** Hide the tab for `ms`: past the hub's grace its socket pauses, and every timer due meanwhile runs (the price's proof ends). */
  const hide = (ms: number) => {
    visible = false;
    onVisibility();
    now += ms;
    for (const timer of timers.splice(0)) if (timer.ms <= ms) timer.run(); else timers.push(timer);
  };
  const show = () => { visible = true; onVisibility(); };
  return { loads, sections, statuses, prices, hide, show, source: () => sources.at(-1)! };
}

test("a paused tab drops live empty coverage and confirms it again from a fresh read", async (t) => {
  const empty = (checkpoint: number): ChartPoolRead => ({
    page: { ...page(), candles: [] }, section: { state: "empty", provenance: provenance(checkpoint) },
  });
  const s = await hideable(t, empty(10));
  assert.deepEqual(chartPriceRead(CURVE), { price: null, provenance: provenance(10), coveredByLive: true });
  s.hide(45_000);
  const kept = { price: null, provenance: provenance(10), behindFence: true, retained: true };
  assert.deepEqual(chartPriceRead(CURVE), kept, "the paused stream no longer proves absence");
  s.show();
  assert.deepEqual(chartPriceRead(CURVE), kept);
  s.source().ready(45_000);
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(45_000) });
  s.loads.shift()!.resolve(empty(45_000));
  await settle();
  assert.deepEqual(chartPriceRead(CURVE), { price: null, provenance: provenance(45_000), coveredByLive: true });
});

// This fails if a tab hidden past the hub's grace drops its price to "—" or says "Trade updates delayed" while hidden,
// or shows that price again after its return without a read that proves it.
test("a tab hidden past its grace keeps its price unseen, and the read on return replaces it", async (t) => {
  const s = await hideable(t);
  s.hide(45_000);
  assert.equal(s.statuses.at(-1), "paused");
  assert.equal(s.prices.at(-1)?.provenance.checkpoint, 10, "no \"—\" while hidden");
  assert.deepEqual(s.sections.map((section) => section.state), ["available"], "nor a delayed chart");
  s.show();
  assert.equal(s.loads.length, 1, "the return reads at once");
  assert.equal(s.prices.at(-1)?.provenance.checkpoint, 10, "the screen stays until that read lands");
  s.loads.shift()!.resolve(answer(45_000));
  await settle();
  assert.equal(s.prices.at(-1)?.provenance.checkpoint, 45_000);
  assert.equal(s.sections.at(-1)?.state, "available");
});

/** Runs the newest timer of `ms`; the hub's and the chart's share one list. */
function fire(s: ReturnType<typeof setup>, ms: number) {
  const timer = s.timers.findLast((item) => item.ms === ms);
  assert.ok(timer, `a ${ms} ms timer among ${s.timers.map((item) => item.ms).join(", ")}`);
  s.timers.splice(s.timers.indexOf(timer), 1);
  timer.run();
}

/** A streamed coin whose tab was hidden for `ms` and is shown again, on or offline. */
async function returned(ms: number, online: boolean, lastPrices?: Map<string, KnownChartPrice>) {
  const s = setup([CURVE], undefined, null, false, lastPrices);
  s.client.start();
  s.source().ready(10);
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(10) });
  s.loads.shift()!.resolve(answer(10));
  await settle();
  s.source().emit("heartbeat");
  s.advance(3_000);
  s.show(false);
  fire(s, 15_000); // the hub lets the socket go
  s.advance(ms);
  if (!online) s.network(false);
  s.show(true);
  return s;
}

// This fails if a tab that comes back shows "—" for its price, however long it was away, while live data returns; if a
// read that fails or is too old blanks it; if it passes for a current price; or if it outlives 30 seconds in view.
test("a tab shown again keeps its last price, marked, for up to 30 seconds while live data returns", async () => {
  for (const online of [true, false]) for (const away of [5_000, 45_000, 150_000, 8 * 3_600_000]) {
    const s = await returned(away, online);
    const kept = chartPriceRead(CURVE);
    assert.deepEqual([kept?.price, kept?.price != null && kept.retained, kept?.price != null && kept.behindFence], ["1", true, true], `${away} ms away`);
    const failed = s.client.refresh();
    s.loads.shift()!.reject(new Error("Failed to fetch"));
    await failed;
    assert.equal(chartPriceRead(CURVE)?.price, "1", "a read that fails as the network wakes changes nothing");
    assert.equal(s.sections.at(-1)?.section.state, "available");
    if (away > 30_000) {
      const old = s.client.refresh();
      s.loads.shift()!.resolve(answer(11));
      await old;
      assert.equal(chartPriceRead(CURVE)?.price, "1", "nor does a copy of the history too old to price");
    }
    fire(s, 30_000);
    assert.equal(chartPriceRead(CURVE), null);
    assert.equal(s.sections.at(-1)?.section.state, "stale", "the history stays, marked delayed");
    s.client.stop();
  }
});

// This fails if a change of candle size right after a return blanks the kept price, passes it for a current one, or gives it more time.
test("a price kept over a return stays for the rest of its time through a change of candle size", async (t) => {
  for (const cached of [false, true]) {
    const lastPrices = new Map<string, KnownChartPrice>();
    const s = await returned(150_000, true, lastPrices);
    s.advance(10_000);
    s.client.stop();
    const next = setup([CURVE], undefined, null, undefined, lastPrices);
    t.after(() => next.client.stop());
    next.advance(s.now() - next.now());
    next.client.start(cached ? [[CURVE, answer(9)]] : undefined);
    const kept = () => { const read = chartPriceRead(CURVE); return read?.price == null ? null : [read.price, read.behindFence, read.retained]; };
    assert.deepEqual(kept(), ["1", true, true], cached ? "cached" : "not cached");
    next.loads.shift()!.resolve(answer(9));
    await settle();
    assert.deepEqual(kept(), ["1", true, true], "history too old to price changes nothing");
    fire(next, 20_000);
    assert.equal(kept(), null, "10 of its 30 seconds were over");
    next.client.stop();
  }
});

// This fails if that price ends early because the new size's first read fails, or its history is from before the price.
test("a kept price outlasts a new candle size's failed read and its older history", async (t) => {
  for (const answered of ["failed", "stream-history-unavailable", "older", "refused:unknown-pool"]) {
    const lastPrices = new Map<string, KnownChartPrice>();
    const s = await returned(answered === "older" ? 5_000 : 150_000, true, lastPrices);
    s.client.stop();
    const next = setup([CURVE], undefined, null, undefined, lastPrices);
    t.after(() => next.client.stop());
    next.advance(s.now() - next.now());
    next.client.start();
    const load = next.loads.shift()!;
    if (answered === "failed") load.reject(new Error("Failed to fetch"));
    else load.resolve(answered === "older" ? answer(9) : { page: null, section: { state: "unavailable", reason: answered } } as ChartPoolRead);
    await settle();
    const read = chartPriceRead(CURVE);
    if (answered.startsWith("refused:")) {
      assert.equal(read, null, "a pool the server refuses has no price");
      next.client.stop();
      continue;
    }
    assert.deepEqual([read?.price, read?.behindFence], ["1", true], answered);
    fire(next, 30_000);
    assert.equal(chartPriceRead(CURVE), null, "and still ends in time");
    next.client.stop();
  }
});

// This fails if a coin nobody has traded yet, whose price rests on its empty history, blanks when its tab comes back, or outlives 30 seconds.
test("an untraded pool's empty history outlasts a hidden tab, marked, until live data answers", async () => {
  const empty = (checkpoint: number): ChartPoolRead => ({ page: { ...page(), candles: [] }, section: { state: "empty", provenance: provenance(checkpoint) } });
  for (const answered of [true, false]) {
    const s = setup([CURVE], undefined, null, false);
    s.client.start();
    s.source().ready(10);
    s.source().emit("hint", { type: "hello", provenance: wireProvenance(10) });
    s.loads.shift()!.resolve(empty(10));
    await settle();
    s.show(false);
    fire(s, 15_000);
    s.advance(150_000);
    s.show(true);
    const kept = { price: null, provenance: provenance(10), behindFence: true, retained: true };
    assert.deepEqual(chartPriceRead(CURVE), kept);
    const old = s.client.refresh();
    s.loads.shift()!.resolve(empty(11));
    await old;
    assert.deepEqual(chartPriceRead(CURVE), kept, "a copy too old to prove anything changes nothing");
    if (answered) {
      s.source().ready(150_010);
      s.source().emit("hint", { type: "hello", provenance: wireProvenance(150_010) });
      assert.deepEqual(chartPriceRead(CURVE), kept, "nor does the stream's return, until a read reaches it");
      s.loads.shift()!.resolve(empty(150_010));
      await settle();
      assert.deepEqual(chartPriceRead(CURVE), { price: null, provenance: provenance(150_010), coveredByLive: true });
    } else {
      fire(s, 30_000);
      assert.equal(chartPriceRead(CURVE), null);
    }
    s.client.stop();
  }
});

// This fails if an untraded coin's price goes for good on a healthy stream because its history's own stamp is old.
test("live data confirms an untraded pool by a read with an old stamp, and its end ends that", async () => {
  for (const historyFirst of [false, true]) {
    const s = setup([CURVE], undefined, null, false);
    const empty: ChartPoolRead = { page: { ...page(), candles: [] }, section: { state: "empty", provenance: provenance(10) } };
    s.client.start();
    s.source().ready(10);
    s.source().emit("hint", { type: "hello", provenance: wireProvenance(10) });
    s.loads.shift()!.resolve(empty);
    await settle();
    s.show(false);
    fire(s, 15_000);
    s.advance(150_000);
    s.show(true);
    const confirm = () => {
      s.source().ready(10);
      s.source().emit("hint", { type: "hello", provenance: wireProvenance(150_010) });
    };
    if (!historyFirst) confirm();
    s.loads.shift()!.resolve(empty);
    await settle();
    if (historyFirst) confirm();
    for (const load of s.loads.splice(0)) load.resolve(empty);
    await settle();
    assert.deepEqual(chartPriceRead(CURVE), { price: null, provenance: provenance(10), coveredByLive: true });
    s.source().emit("status", { state: "stale" });
    assert.equal(chartPriceRead(CURVE), null, "no longer covered, no longer confirmed");
    s.client.stop();
  }
});

// This fails if a trade still waiting for a frame when the tab was hidden shows on return as current, or blanks the price.
test("a trade that a hidden tab never painted is the price it keeps", async () => {
  const s = setup([CURVE], undefined, null, false);
  s.client.start();
  s.source().ready(10);
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(10) });
  s.loads.shift()!.resolve(answer(10));
  await settle();
  s.source().emit("market", trade(11));
  const next = trade(12);
  Object.assign(next.trade, { price: "3" });
  s.show(false);
  s.source().emit("market", next);
  assert.equal(chartPriceRead(CURVE)?.price, "2", "the second waits for a frame");
  fire(s, 15_000);
  s.advance(150_000);
  s.show(true);
  s.flush();
  const kept = chartPriceRead(CURVE);
  assert.deepEqual([kept?.price, kept?.price != null && kept.retained], ["3", true]);
  s.client.stop();
});

// This fails if hiding the tab again while it reconnects lets the first return's 30 seconds end the price unseen.
test("a tab hidden again while it reconnects still has its last price on the next return", async () => {
  for (const parked of [true, false]) {
    const s = await returned(150_000, true);
    s.source().emit("hint", { type: "hello", provenance: wireProvenance(10) });
    s.show(false);
    if (parked) fire(s, 15_000);
    fire(s, 30_000);
    assert.equal(chartPriceRead(CURVE)?.price, "1");
    s.show(true);
    assert.equal(chartPriceRead(CURVE)?.price, "1");
    fire(s, parked ? 30_000 : 5_000);
    assert.equal(chartPriceRead(CURVE), null, "in view it still ends");
    s.client.stop();
  }
});

// This fails if the kept price's mark, which stops orders, stays on the price that live data brings.
test("the first proven read after a return replaces the kept price and its mark", async () => {
  const s = await returned(150_000, true);
  const now = 153_000;
  s.source().ready(now);
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(now) });
  s.loads.shift()!.resolve(answer(now));
  await settle();
  const price = chartPriceRead(CURVE);
  assert.equal(price?.provenance.checkpoint, now);
  assert.equal(price?.price != null && (price.retained ?? price.behindFence), undefined);
  s.client.stop();
});

// This fails if a read lost just before the network came back holds the chart for as long as it hangs.
test("a young read that the fence joins is asked again once it is a second old", async () => {
  const s = setup();
  s.client.start();
  s.source().ready(10);
  s.loads.shift()!.resolve(answer(10));
  await settle();
  s.network(false);
  void s.client.refresh();
  s.loads.shift(); // never settles
  s.network(true);
  s.advance(400);
  fire(s, 500);
  s.source().ready(40);
  assert.equal(s.loads.length, 0);
  s.advance(600);
  fire(s, 600);
  s.loads.shift()!.resolve(answer(40));
  await settle();
  assert.equal(s.statuses.at(-1), "streaming");
  s.client.stop();
});

// This fails if a coin that moved off its curve meanwhile keeps the curve's last price.
test("a curve that migrated while the stream was away loses its price at once", async () => {
  const s = setup([CURVE], undefined, null, false);
  s.client.start();
  s.source().ready(10);
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(10) });
  s.loads.shift()!.resolve(answer(10));
  await settle();
  s.source().emit("error");
  fire(s, 500);
  s.source().ready(40);
  assert.equal(chartPriceRead(CURVE)?.price, "1");
  const data = { ...page(), migration: { cursor: "30:0:0:0", timestampMs: NOW + 30, curvePoolKey: CURVE, venuePoolKey: VENUE } };
  s.loads.shift()!.resolve({ page: data, section: { state: "available", data, provenance: provenance(40) } });
  await settle();
  assert.equal(chartPriceRead(CURVE), null);
  s.client.stop();
});

// This fails if a loss noticed a little late renews the 30 seconds, or if a page back from a computer's sleep blanks its price.
test("a price stays 30 seconds from the last sign of life, and the whole 30 on a page back from a longer sleep", async () => {
  for (const [silent, kept] of [[9_000, 21_000], [28_000, 5_000], [60_000, 30_000], [8 * 3_600_000, 30_000]] as const) {
    const s = setup([CURVE], undefined, null, false);
    s.client.start();
    s.source().ready(10);
    s.source().emit("hint", { type: "hello", provenance: wireProvenance(10) });
    s.loads.shift()!.resolve(answer(10));
    await settle();
    s.advance(2_000);
    s.source().emit("market", trade(11)); // as good as a heartbeat
    s.flush();
    s.advance(silent);
    s.source().emit("error");
    const read = chartPriceRead(CURVE);
    assert.deepEqual([read?.price, read?.price != null && read.retained === true], ["2", silent > 30_000]);
    fire(s, kept);
    assert.equal(chartPriceRead(CURVE), null);
    s.client.stop();
  }
});

// This fails if a socket that keeps dropping renews the 30 seconds each time, or history too old to show blanks the price meanwhile.
test("a kept price has one deadline however often the socket drops, and history too old to show does not end it", async () => {
  const s = setup([CURVE], undefined, null, false);
  s.client.start();
  s.source().ready(10);
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(10) });
  s.loads.shift()!.resolve(answer(10));
  await settle();
  s.source().emit("market", trade(12));
  s.flush();
  assert.equal(chartPriceRead(CURVE)?.price, "2");
  s.advance(31_000);
  fire(s, 29_980); // live, a quiet price outlasts its own proof

  s.source().emit("heartbeat");
  s.source().emit("error");
  const deadline = s.timers.find(({ ms }) => ms === 30_000)!;
  fire(s, 500);
  s.source().ready(31_400);
  s.loads.shift()!.resolve(answer(100));
  await settle();
  assert.equal(chartPriceRead(CURVE)?.price, "2", "live data covered the price after that history was read");
  const late = answer(101);
  s.timers.findLast(({ ms }) => ms === 2_000)!.run();
  s.loads.shift()!.resolve({ ...late, section: { ...late.section, state: "stale", reason: "indexer-lag" } as ChartPoolRead["section"] });
  await settle();
  assert.equal(chartPriceRead(CURVE)?.price, "2");
  s.source().emit("error");
  assert.deepEqual(s.timers.filter(({ ms }) => ms === 30_000), [deadline]);
  deadline.run();
  assert.equal(chartPriceRead(CURVE), null);
  s.client.stop();
});

test("a missing trade hint counterpart repairs one chart, then applies the buffered sell exactly once", async (t) => {
  const s = setup();
  t.after(() => s.client.stop());
  s.client.start();
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(10) });
  s.source().ready(10);
  s.loads.shift()!.resolve(answer(10));
  await settle();
  const hint = (at: number) => s.hub.checkTradeHint(COIN, "blast_curve", trade(at).trade.cursor);
  const grace = () => s.timers.filter(timer => timer.ms === 750);
  s.hub.checkTradeHint("0xabc::other::OTHER", "blast_curve", trade(11).trade.cursor);
  s.hub.checkTradeHint(COIN, "cetus", trade(11).trade.cursor);
  hint(9);
  assert.equal(grace().length, 0);
  hint(11);
  s.source().emit("market", trade(11));
  hint(11);
  assert.equal(grace().length, 0, "a timely frame cancels recovery");
  hint(12);
  hint(12);
  assert.equal(grace().length, 1);
  assert.equal(s.loads.length, 0);
  const timer = grace()[0]!;
  s.timers.splice(s.timers.indexOf(timer), 1);
  timer.run();
  assert.deepEqual(s.loads.map(load => load.at), [12]);
  const sell = trade(13);
  Object.assign(sell.trade, { kind: "sell", side: "sell", price: "0.5" });
  s.source().emit("market", sell);
  s.source().emit("market", sell);
  s.loads.shift()!.resolve(answer(12));
  await settle();
  s.flush();
  const section = s.sections.at(-1)!.section;
  assert.equal(section.state, "available");
  assert.equal(section.data.candles[0]?.close, "0.5");
  assert.equal(section.data.candles[0]?.sells, 1);
  assert.equal(s.statuses.at(-1), "streaming");
  assert.equal(s.sources.length, 1);
});

test("a new live fence before history recovers keeps the chart inspectable and delayed, then retries", async (t) => {
  const s = setup();
  t.after(() => s.client.stop());
  s.client.start();
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(10) });
  s.source().ready(10);
  s.loads.shift()!.resolve(answer(10));
  await settle();
  s.source().emit("status", { state: "recovering", pool_key: CURVE });
  s.source().ready(12);
  s.loads.shift()!.reject(new Error("offline"));
  await settle();
  assert.equal(s.sections.at(-1)?.section.state, "stale");
  assert.equal(s.statuses.at(-1), "recovering");
  const price = chartPriceRead(CURVE);
  assert.ok(price?.price == null || price.behindFence);
  s.timers.find(timer => timer.ms === 500)!.run();
  s.loads.shift()!.resolve(answer(12));
  await settle();
  assert.equal(s.sections.at(-1)?.section.state, "available");
  assert.equal(s.statuses.at(-1), "streaming");
});

test("a short hide retains every missing hint and backoff advances to the newest trade", async t => {
  const s = setup();
  t.after(() => s.client.stop());
  s.client.start();
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(10) });
  s.source().ready(10);
  s.loads.shift()!.resolve(answer(10));
  await settle();
  const run = (ms: number) => {
    const index = s.timers.findIndex(timer => timer.ms === ms);
    assert.ok(index >= 0);
    s.timers.splice(index, 1)[0]!.run();
  };
  const hint = (at: number) => s.hub.checkTradeHint(COIN, undefined, trade(at).trade.cursor);
  hint(11);
  hint(12);
  s.show(false);
  run(750);
  assert.equal(s.loads.length, 0, "no recovery while hidden");
  s.show(true);
  assert.deepEqual(s.loads.map(load => load.at), [12]);
  s.loads.shift()!.resolve(answer(12));
  await settle();
  hint(13);
  run(750);
  hint(14);
  assert.equal(s.loads.length, 0, "repeated misses back off");
  run(5_000);
  assert.deepEqual(s.loads.map(load => load.at), [14]);
  assert.equal(s.sources.length, 1);
});

test("filling the first 64 hints cannot cancel recovery for a larger burst", async t => {
  const s = setup();
  t.after(() => s.client.stop());
  s.client.start();
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(10) });
  s.source().ready(10);
  s.loads.shift()!.resolve(answer(10));
  await settle();
  for (let at = 11; at <= 75; at++) s.hub.checkTradeHint(COIN, "blast_curve", trade(at).trade.cursor);
  for (let at = 11; at <= 74; at++) s.source().emit("market", trade(at));
  const grace = s.timers.filter(timer => timer.ms === 750);
  assert.equal(grace.length, 1);
  grace[0]!.run();
  assert.deepEqual(s.loads.map(load => load.at), [75]);
});

test("a chart drawn from a page the stream added to reads it again, so no trade of its last checkpoint is lost", async (t) => {
  const s = setup();
  t.after(() => s.client.stop());
  // The page holds the first trade of checkpoint 10; the second came while the candle size changed.
  s.client.start([[CURVE, { ...answer(10), unsettled: true }]]);
  assert.equal(s.sections.at(-1)?.section.state, "available", "drawn at once");
  const price = chartPriceRead(CURVE);
  assert.ok(price?.price && !priceCoversHeader(price, 10) && priceCoversHeader(price, 9), "its close does not stand for the whole checkpoint");
  s.source().ready(10);
  assert.equal(s.loads.length, 1);
  s.source().emit("market", trade(11));
  const both = answer(10);
  const full = { ...both.page!, candles: [{ ...both.page!.candles[0]!, volumeQuote: 14n, trades: 2 }] };
  s.loads[0]!.resolve({ page: full, section: { state: "available", data: full, provenance: provenance(10) } });
  await settle();
  s.flush();
  const shown = s.sections.at(-1)?.section;
  assert.equal(shown?.state === "available" && shown.data.candles[0]!.volumeQuote, 19n);
});

/** The stream of the next candle size, after one that ended on a trade at price 2 of checkpoint 12. */
async function afterTrade(t: test.TestContext, seed: ChartPoolRead, part = 2) {
  const lastPrices = new Map<string, KnownChartPrice>();
  const before = setup([CURVE], undefined, null, undefined, lastPrices);
  before.client.start([[CURVE, answer(10)]]);
  before.source().ready(10);
  before.source().emit("market", trade(12, part));
  before.flush();
  assert.equal(chartPriceRead(CURVE)?.price, "2");
  before.client.stop();
  assert.equal(chartPriceRead(CURVE), null);
  const next = setup([CURVE], undefined, null, undefined, lastPrices);
  t.after(() => next.client.stop());
  next.client.start([[CURVE, seed]]);
  const price = () => { const read = chartPriceRead(CURVE); return [read?.price, read?.provenance.checkpoint]; };
  return { next, price, lastPrices };
}

test("a change of candle size keeps the newest price until its history reaches that trade", async (t) => {
  const { next, price } = await afterTrade(t, answer(10));
  assert.equal(next.sections.at(-1)?.section.state, "available", "drawn at once");
  assert.deepEqual(price(), ["2", 12]);
  assert.equal("behindFence" in chartPriceRead(CURVE)!, false, "the header shows it too");
  assert.deepEqual(next.loads.map(({ at }) => at), [12], "the candles miss that trade, so they are read again without a stream");
  next.loads.shift()!.resolve(answer(11));
  await settle();
  assert.deepEqual(price(), ["2", 12], "a read from before the trade never brings the older price back");
  next.source().ready(12);
  assert.deepEqual(price(), ["2", 12]);
  next.loads.shift()!.resolve(answer(13));
  await settle();
  next.flush();
  assert.deepEqual(price(), ["1", 13]);
});

test("a failed read after a change of candle size leaves the price, and candles at its close are not read again", async (t) => {
  const failed = await afterTrade(t, answer(10));
  failed.next.loads.shift()!.reject(new Error("offline"));
  await settle();
  assert.deepEqual(failed.price(), ["2", 12]);
  failed.next.client.stop();
  const same = answer(10);
  const page = { ...same.page!, candles: [{ ...same.page!.candles[0]!, close: "2" }] };
  const level = await afterTrade(t, { page, section: { state: "available", data: page, provenance: provenance(10) } });
  assert.deepEqual(level.price(), ["2", 12], "its proof stays the later one");
  assert.equal(level.next.loads.length, 0);
});

test("candles that hold only the first trades of the known price's checkpoint do not replace it", async (t) => {
  const { price } = await afterTrade(t, { ...answer(12), unsettled: true });
  assert.deepEqual(price(), ["2", 12]);
});

// This fails if the header goes blank while a new candle size loads, or passes the last price for a confirmed one meanwhile.
test("a change of candle size with nothing cached shows the last price, marked, until its history lands", async (t) => {
  const { next: ended, lastPrices } = await afterTrade(t, answer(10));
  ended.client.stop();
  const open = () => { const s = setup([CURVE], undefined, null, undefined, lastPrices); t.after(() => s.client.stop()); s.client.start(); return s; };
  const shown = () => { const read = chartPriceRead(CURVE); return read?.price == null ? null : [read.price, read.provenance.checkpoint, read.behindFence === true]; };
  const first = open();
  assert.deepEqual(shown(), ["2", 12, true]);
  first.client.stop();
  const second = open();
  assert.deepEqual(shown(), ["2", 12, true], "through another change too");
  second.loads.shift()!.resolve(answer(11));
  await settle();
  assert.deepEqual(shown(), ["2", 12, true], "history from before that trade confirms nothing");
  second.source().ready(12);
  second.loads.shift()!.resolve(answer(12));
  await settle();
  assert.deepEqual(shown(), ["1", 12, false]);
  second.client.stop();
  const late = setup([CURVE], undefined, null, undefined, lastPrices);
  t.after(() => late.client.stop());
  late.advance(31_000);
  late.client.start();
  assert.equal(shown(), null, "nor does it outlive its own limit");
});

/** Opens the stream of the next candle size, `atMs` on the clock, after one that live data followed for `quietMs` with no trade. */
async function afterQuiet(t: test.TestContext, quietMs: number) {
  const lastPrices = new Map<string, KnownChartPrice>();
  const live = { type: "hello", provenance: wireProvenance(10) };
  const before = setup([CURVE], undefined, null, false, lastPrices);
  t.after(() => before.client.stop());
  before.client.start();
  before.source().ready(10);
  before.source().emit("hint", live);
  before.loads.shift()!.resolve(answer(10));
  await settle();
  before.advance(quietMs);
  if (quietMs > 30_000) before.timers.find(({ ms }) => ms === 29_980)!.run();
  assert.equal(chartPriceRead(CURVE)?.price, "1", "live data stands behind it");
  before.client.stop();
  const open = (atMs = quietMs, seed?: ChartPoolRead) => {
    const s = setup([CURVE], undefined, null, false, lastPrices);
    t.after(() => s.client.stop());
    s.advance(atMs);
    s.client.start(seed && [[CURVE, seed]]);
    return s;
  };
  const shown = () => { const read = chartPriceRead(CURVE); return read?.price == null ? null : [read.price, read.provenance.checkpoint, read.behindFence === true]; };
  return { open, shown, live };
}

// This fails if a quiet pool's price, still current on a live stream, goes blank while a new candle size loads because its trade is old.
test("a change of candle size keeps a quiet live pool's price, marked, until its history lands", async (t) => {
  for (const quietMs of [29_000, 90_000]) {
    const { open, shown } = await afterQuiet(t, quietMs);
    open().client.stop();
    const next = open();
    assert.deepEqual(shown(), ["1", 10, true], `after ${quietMs} ms without a trade, through a second change too`);
    next.loads.shift()!.resolve(answer(9));
    await settle();
    next.flush();
    assert.deepEqual(shown(), ["1", 10, true], "history from before it confirms nothing");
    next.advance(30_000);
    next.timers.find(({ ms }) => ms === 30_000)!.run();
    assert.equal(shown(), null, "with no live data it ends after its time");
    next.client.stop();
  }
});

// This fails if a page the last stream added to, which can lack trades of its checkpoint, lets orders use the kept price.
test("a page that may lack trades of the kept price's checkpoint does not confirm it", async (t) => {
  const { open, shown } = await afterQuiet(t, 29_000);
  open(29_000, { ...answer(10), unsettled: true });
  assert.deepEqual(shown(), ["1", 10, true]);
});

// This fails if the kept price outlives live data's word that the newest trade has none.
test("a kept price ends when the fence says the latest trade has no price", async (t) => {
  const { open, shown, live } = await afterQuiet(t, 90_000);
  const next = open();
  next.loads.shift()!.resolve(answer(10));
  await settle();
  assert.deepEqual(shown(), ["1", 10, true], "that history is too old to price");
  next.source().emit("status", { state: "live", pool_key: CURVE, checkpoint: 10, cursor: "10:0:0:0", price_missing: true, provenance: wireProvenance(10) });
  next.source().emit("hint", live);
  assert.equal(shown(), null);
  next.client.stop();
  open();
  assert.equal(shown(), null, "nor does the next candle size bring it back");
});

// This fails if each change of candle size gives a price that nothing confirmed another 30 seconds.
test("a kept price that nothing confirmed keeps its first deadline through more changes", async (t) => {
  const { open, shown, live } = await afterQuiet(t, 90_000);
  const next = open();
  next.loads.shift()!.resolve(answer(10));
  await settle();
  next.source().ready(10);
  next.source().emit("hint", live);
  assert.deepEqual(shown(), ["1", 10, true]);
  next.advance(20_000);
  next.client.stop();
  const last = open(110_000);
  assert.deepEqual(shown(), ["1", 10, true]);
  assert.ok(last.timers.some(({ ms }) => ms === 10_000), "10 seconds are left");
  assert.equal(last.timers.some(({ ms }) => ms === 30_000), false);
});

// This fails if history still behind the fence cuts the kept price's time to what is left of its old trade's.
test("history behind the fence leaves a kept price its time", async (t) => {
  const { open, shown } = await afterQuiet(t, 29_000);
  const next = open();
  next.source().ready(12);
  next.loads.shift()!.resolve(answer(10));
  await settle();
  next.flush();
  assert.deepEqual(shown(), ["1", 10, true]);
  assert.equal(next.timers.some(({ ms }) => ms < 1_000 && ms > 900), false, "its proof's last second does not end it");
  assert.ok(next.timers.some(({ ms }) => ms === 30_000));
});

// This fails if newer history with the kept price's own figure, still behind the fence, blanks it once its old trade's time runs out.
test("newer history that is still behind the fence takes over the kept price's time", async (t) => {
  const { open, shown } = await afterQuiet(t, 29_000);
  const next = open();
  next.source().ready(12);
  next.loads.shift()!.resolve(answer(11));
  await settle();
  next.flush();
  assert.deepEqual(shown(), ["1", 11, true]);
  assert.equal(next.timers.some(({ ms }) => ms < 1_000 && ms > 900), false);
  fire(next, 30_000);
  assert.equal(shown(), null);
});

// This fails if a price past its own time, which ended because the server refused the pool, comes back with the next candle size.
test("a refused pool's kept price gets no more time from the next candle size", async (t) => {
  const { open, shown } = await afterQuiet(t, 90_000);
  const next = open();
  next.loads.shift()!.resolve({ page: null, section: { state: "unavailable", reason: "refused:unknown-pool" } });
  await settle();
  assert.equal(shown(), null);
  next.client.stop();
  open();
  assert.equal(shown(), null);
});

// This fails if a tab hidden for a moment as the kept price ends hands the next candle size more time than it had.
test("a short hide does not move the kept price's deadline for the next candle size", async (t) => {
  const { open, shown } = await afterQuiet(t, 90_000);
  const next = open();
  next.show(false);
  next.advance(30_000);
  fire(next, 30_000);
  next.show(true);
  next.client.stop();
  open(120_000);
  assert.equal(shown(), null);
});

/** A stream that lost its socket after trade 11 and resumes it with a fence at 13, which says whether trade 13 has a price. */
async function resumed(t: test.TestContext, priceMissing: boolean) {
  const s = setup([CURVE], undefined, null, false);
  t.after(() => s.client.stop());
  s.client.start();
  s.source().ready(10);
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(10) });
  s.loads.shift()!.resolve(answer(10));
  await settle();
  s.source().emit("market", trade(11));
  s.flush();
  assert.equal(chartPriceRead(CURVE)?.price, "2");
  s.source().emit("error");
  fire(s, 500);
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(13) });
  s.source().emit("status", { state: "live", pool_key: CURVE, checkpoint: 13, cursor: trade(11).trade.cursor, provenance: wireProvenance(13), resumed: true, replay_through: trade(13).cursor, ...(priceMissing && { price_missing: true }) });
  s.loads.shift()?.resolve(answer(11));
  await settle();
  const send = (checkpoint: number, price: string | null, previous?: string) => {
    const frame = trade(checkpoint);
    s.source().emit("market", { ...frame, trade: { ...frame.trade, price }, ...(previous && { previous }) });
    s.flush();
  };
  return { s, send };
}

// This fails if a priced trade replayed after a reconnect passes for the price although the stream said the newest trade has none.
test("a replayed trade does not bring a price the fence says is missing", async (t) => {
  const { send } = await resumed(t, true);
  send(12, "2");
  assert.equal(chartPriceRead(CURVE), null, "trade 13 is still to come");
  send(13, null);
  assert.equal(chartPriceRead(CURVE), null);
  send(14, "2");
  assert.equal(chartPriceRead(CURVE)?.price, "2", "the next priced trade brings it back");
});

// This fails if a replayed trade with no price keeps the header blank after the newer, priced one that the fence spoke for.
test("a replayed trade with no price does not outlast the priced one replayed after it", async (t) => {
  const { send } = await resumed(t, false);
  send(12, null);
  send(13, "3");
  assert.equal(chartPriceRead(CURVE)?.price, "3");
});

// This fails if a replay makes history give a price from before an unpriced trade it already holds.
test("a replayed trade that history already holds brings no price while a newer one may have none", async (t) => {
  const { s, send } = await resumed(t, true);
  const read = s.client.refresh();
  s.loads.shift()!.resolve(answer(15));
  await read;
  send(13, null);
  send(14, "1");
  assert.equal(chartPriceRead(CURVE), null, "trade 15 has none");
  send(15, null);
  assert.equal(chartPriceRead(CURVE), null);
  send(16, "3");
  assert.equal(chartPriceRead(CURVE)?.price, "3");
});

// This fails if a trade lost from the replay lets history's older price pass for the one the fence says is missing.
test("a gap in the replay does not bring a price the fence says is missing", async (t) => {
  const { s, send } = await resumed(t, true);
  send(12, "2", "12:0:0:0");
  s.loads.shift()!.resolve(answer(13));
  await settle();
  s.flush();
  assert.equal(chartPriceRead(CURVE), null);
});

// This fails if a candle size's saved page confirms the price of a pool the server has just refused.
test("a saved page from before the pool was refused does not confirm its price", async (t) => {
  const { open, shown } = await afterQuiet(t, 2_000);
  const next = open();
  next.loads.shift()!.resolve({ page: null, section: { state: "unavailable", reason: "refused:unknown-pool" } });
  await settle();
  next.client.stop();
  const last = open(2_000, answer(10));
  assert.deepEqual(shown(), ["1", 10, true]);
  last.source().ready(10);
  assert.deepEqual(shown(), ["1", 10, false], "the live stream does");
});

// This fails if a refusal makes the chart forget its newest price, so a resumed fence confirms an older one before the trades since are replayed.
test("after a refusal, the next candle size shows no price older than the last known one", async () => {
  const lastPrices = new Map<string, KnownChartPrice>();
  const before = setup([CURVE], undefined, null, false, lastPrices);
  before.client.start();
  before.loads.shift()!.resolve(answer(12));
  await settle();
  const refresh = before.client.refresh();
  before.loads.shift()!.resolve({ page: null, section: { state: "unavailable", reason: "refused:unknown-pool" } });
  await refresh;
  before.client.stop();
  const last = setup([CURVE], undefined, null, false, lastPrices);
  last.client.start([[CURVE, answer(11)]]);
  last.source().ready(11);
  assert.equal(chartPriceRead(CURVE)?.provenance.checkpoint, 12);
  last.client.stop();
});

// This fails if a late fence, whose newest trade has no price, makes the chart forget a newer price its history confirmed.
test("a fence from before the known price does not make the chart forget it", async () => {
  const lastPrices = new Map<string, KnownChartPrice>();
  const open = () => { const s = setup([CURVE], undefined, null, false, lastPrices); s.client.start(); return s; };
  const before = open();
  before.loads.shift()!.resolve(answer(13));
  await settle();
  before.client.stop();
  const late = open();
  late.loads.shift()!.resolve(answer(13));
  await settle();
  late.source().emit("status", { state: "live", pool_key: CURVE, checkpoint: 11, cursor: "11:0:0:0", price_missing: true, provenance: wireProvenance(11) });
  assert.equal(chartPriceRead(CURVE), null);
  late.source().emit("market", trade(12));
  late.flush();
  late.client.stop();
  const last = setup([CURVE], undefined, null, false, lastPrices);
  last.client.start([[CURVE, answer(12)]]);
  last.source().ready(12);
  assert.equal(chartPriceRead(CURVE)?.provenance.checkpoint, 13);
  last.client.stop();
});

/** The next candle size, whose history and live data are still at trade 11, after one whose history held trade 15. */
async function behindKnown(t: test.TestContext) {
  const lastPrices = new Map<string, KnownChartPrice>();
  const before = setup([CURVE], undefined, null, false, lastPrices);
  before.client.start();
  before.loads.shift()!.resolve(answer(15));
  await settle();
  before.client.stop();
  const s = setup([CURVE], undefined, null, false, lastPrices);
  t.after(() => s.client.stop());
  s.client.start();
  s.loads.shift()!.resolve(answer(11));
  await settle();
  s.source().ready(11);
  const shown = () => { const read = chartPriceRead(CURVE); return read?.price == null ? null : [read.price, read.provenance.checkpoint, read.behindFence === true]; };
  assert.deepEqual(shown(), ["1", 15, false]);
  const send = (checkpoint: number, price: string | null = "2") => {
    const frame = trade(checkpoint);
    s.source().emit("market", { ...frame, trade: { ...frame.trade, price } });
    s.flush();
    return shown();
  };
  return { s, send };
}

// This fails if trades the stream sends late, from before the last known price, put their older price on screen as the current one.
test("a trade from before the known price draws its candle and leaves the price", async (t) => {
  const { s, send } = await behindKnown(t);
  for (const checkpoint of [12, 14, 15]) assert.deepEqual(send(checkpoint), ["1", 15, false]);
  const { section } = s.sections.at(-1)!;
  assert.equal(section.state === "available" && section.data.candles.at(-1)!.close, "2");
  assert.deepEqual(send(16), ["2", 16, false]);
});

// This fails if empty history from before a coin's first trade blanks its known price once live data is back, until the next trade.
test("empty history from before the first trade leaves its price", async (t) => {
  const lastPrices = new Map<string, KnownChartPrice>();
  const before = setup([CURVE], undefined, null, false, lastPrices);
  before.client.start();
  before.loads.shift()!.resolve(answer(15));
  await settle();
  before.client.stop();
  const s = setup([CURVE], undefined, null, false, lastPrices);
  t.after(() => s.client.stop());
  s.client.start();
  s.loads.shift()!.resolve({ page: { ...page(), candles: [] }, section: { state: "empty", provenance: provenance(11) } });
  await settle();
  s.source().ready(11);
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(11) });
  const shown = () => { const read = chartPriceRead(CURVE); return [read?.price, read?.provenance.checkpoint, read?.behindFence]; };
  assert.deepEqual(shown(), ["1", 15, undefined]);
  s.source().emit("market", trade(15));
  s.flush();
  assert.deepEqual(shown(), ["1", 15, undefined]);
});

// This fails if a late trade with no price makes the next late one bring its older price.
test("a late trade after one without a price brings back the known price, not its own", async (t) => {
  const { send } = await behindKnown(t);
  assert.equal(send(12, null), null);
  assert.deepEqual(send(13), ["1", 15, false]);
});

/** A chart whose candle size changes: each `open` stops the last stream and starts one that knows what it knew. */
function resized(t: test.TestContext) {
  const lastPrices = new Map<string, KnownChartPrice>();
  let s: ReturnType<typeof setup> | undefined;
  t.after(() => s?.client.stop());
  const shown = () => { const read = chartPriceRead(CURVE); return read?.price == null ? null : [read.price, read.provenance.checkpoint, read.behindFence === true]; };
  const open = (seed?: ChartPoolRead) => {
    s?.client.stop();
    s = setup([CURVE], undefined, null, false, lastPrices);
    s.client.start(seed && [[CURVE, seed]]);
    return s;
  };
  /** `open` starts over on a new socket; this keeps it, as the page does. */
  const resize = (seed?: ChartPoolRead) => { s!.again(); s!.client.start(seed && [[CURVE, seed]]); };
  const read = async (checkpoint: number) => { s!.loads.shift()!.resolve(answer(checkpoint)); await settle(); s!.flush(); return shown(); };
  const fence = (checkpoint: number) => { s!.source().ready(checkpoint); s!.source().emit("hint", { type: "hello", provenance: wireProvenance(checkpoint) }); s!.flush(); return shown(); };
  /** `event`: the trade's place in its checkpoint. */
  const send = (checkpoint: number, price: string | null = "2", event = 1, previous?: string) => {
    const frame = trade(checkpoint);
    s!.source().emit("market", { ...frame, cursor: `${checkpoint}:${event}:0:2`, trade: { ...frame.trade, cursor: `${checkpoint}:${event}:0:0`, price }, ...(previous && { previous }) });
    s!.flush();
    return shown();
  };
  const drop = () => { s!.source().emit("error"); fire(s!, 500); s!.loads.splice(0); };
  /** The next socket goes on from the trade of `from`, with those up to `through` still to come. `priceMissing`: the last of them has no price. */
  const resume = (from: number, through: number, priceMissing = false) => {
    s!.source().emit("hint", { type: "hello", provenance: wireProvenance(through) });
    s!.source().emit("status", { state: "live", pool_key: CURVE, checkpoint: through, cursor: trade(from).trade.cursor, provenance: wireProvenance(through), resumed: true, replay_through: trade(through).cursor, ...(priceMissing && { price_missing: true }) });
    return shown();
  };
  return { open, resize, read, fence, send, drop, resume, shown, current: () => s! };
}

// This fails if a trade from before the history a chart has read becomes its price at the next candle size.
for (const price of ["9", null]) test(`after history and a late trade ${price ? "with" : "without"} a price, the next candle size takes no older price`, async (t) => {
  const { open, read, fence, send } = resized(t);
  open();
  assert.deepEqual(await read(15), ["1", 15, false]);
  fence(11);
  assert.deepEqual(send(12, price), price ? ["1", 15, false] : null);
  open();
  await read(12);
  fence(12);
  assert.notDeepEqual(send(13), ["2", 13, false]);
  assert.deepEqual(send(16), ["2", 16, false]);
});

// This fails if history read while the price was missing is forgotten, so that older history or an older trade becomes the price.
test("history that brought no price still marks every price from before it", async (t) => {
  const { open, read, fence, send, current } = resized(t);
  open();
  await read(10);
  fence(10);
  assert.equal(send(12, null), null);
  current().network(false);
  void current().client.refresh();
  assert.equal(await read(17), null);
  open();
  assert.equal(await read(14), null);
  assert.deepEqual(fence(14), ["1", 14, true]);
  assert.deepEqual(send(15), ["1", 14, true]);
  // The next poll asks for history that reaches it.
  current().timers.filter(({ ms }) => ms === 15_000).at(-1)!.run();
  assert.equal(current().loads.at(-1)?.at, 17);
  assert.deepEqual(send(17), ["1", 14, true], "that history held this trade too");
  assert.deepEqual(send(18), ["2", 18, false]);
});

// This fails if a fence that has not reached the trade without a price brings back the price from before it.
test("a fence from before a trade without a price does not bring the older price back", async (t) => {
  const { open, read, fence, send } = resized(t);
  open();
  await read(10);
  fence(10);
  assert.equal(send(12, null), null);
  open();
  assert.equal(await read(12), null);
  assert.equal(fence(10), null);
  assert.equal(send(11), null, "a priced trade from before it does not either");
  assert.deepEqual(send(13), ["2", 13, false]);
});

// This fails if a chart opened again later forgets the trade without a price, so that a fence from before it brings the older price back.
test("a coin left and opened again keeps what the chart knew of its newest trade", async (t) => {
  const first = resized(t);
  first.open();
  await first.read(10);
  first.fence(10);
  assert.equal(first.send(12, null), null);
  first.current().client.stop();
  const s = setup([CURVE], undefined, null, false, first.current().client.leftPrices());
  t.after(() => s.client.stop());
  s.client.start();
  s.loads.shift()!.resolve(answer(12));
  await settle();
  s.source().ready(10);
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(10) });
  s.flush();
  assert.equal(chartPriceRead(CURVE)?.price ?? null, null);
});

// This fails if a priced trade of the same checkpoint, from before the one without a price, brings a price.
test("trades of one checkpoint keep their order around one without a price", async (t) => {
  const { open, read, fence, send } = resized(t);
  open();
  await read(11);
  fence(11);
  assert.equal(send(12, null, 2), null);
  open();
  assert.equal(await read(11), null);
  assert.equal(fence(11), null);
  assert.equal(send(12, "2", 1), null);
  assert.deepEqual(send(12, "3", 3), ["3", 12, false]);
});

// This fails if the price a chart ended on counts as current although a later trade of its checkpoint was heard.
test("a kept price stays marked behind a later trade of its own checkpoint", async (t) => {
  const { open, read, fence, send, drop } = resized(t);
  open();
  await read(11);
  fence(11);
  assert.deepEqual(send(12, "2", 1), ["2", 12, false]);
  drop();
  fence(11);
  send(12, "3", 2);
  open();
  await read(11);
  fence(11);
  assert.deepEqual(send(12, "2", 1), ["2", 12, true]);
  assert.deepEqual(send(12, "3", 2), ["3", 12, false]);
});

const minute = (checkpoint: number) => ({ type: "candle_closed", pool_key: CURVE, cursor: `${checkpoint}:9:0:2`, checkpoint, timestamp_ms: NOW + checkpoint, provenance: wireProvenance(checkpoint), interval: "1m", candle: { bucket_start: Math.floor(NOW / 60_000) * 60_000 - 60_000, interval: "1m", open: "1", high: "1", low: "1", close: "1", volume_quote: "1", volume_meme: "1", volume_usd: null, buys: 1, sells: 0, trades: 1 } });

// This fails if the point a reconnect named is forgotten at the next candle size, or if a frame that is no trade makes the older close current.
test("history from before the point a reconnect named stays marked until a trade or newer history", async (t) => {
  const { open, read, fence, send, drop, shown, current } = resized(t);
  open();
  await read(10);
  fence(10);
  drop();
  fence(14);
  open();
  assert.deepEqual(await read(12), ["1", 12, true]);
  assert.deepEqual(fence(12), ["1", 12, true]);
  current().source().emit("market", minute(15));
  current().flush();
  assert.deepEqual(shown(), ["1", 12, true]);
  assert.deepEqual(send(16), ["2", 16, false]);
});

// This fails if an earlier trade of the checkpoint a fence reached becomes the price after a fence from a server that is behind.
test("a fence that names its newest event marks the earlier trades of that checkpoint", async (t) => {
  const { open, read, fence, send, current } = resized(t);
  open();
  current().source().emit("status", { state: "live", pool_key: CURVE, checkpoint: 14, cursor: "14:3:0:2", provenance: wireProvenance(14) });
  open();
  await read(12);
  fence(12);
  assert.deepEqual(send(14, "2", 1), ["1", 12, true]);
  assert.deepEqual(send(14, "3", 4), ["3", 14, false]);
});

// This fails if a price stays the confirmed one although newer history, itself too old to show its close, ends at another.
test("history too old to price still marks a kept price that has moved since", async (t) => {
  const { open, read, fence, send, shown, current } = resized(t);
  open();
  await read(10);
  fence(10);
  assert.deepEqual(send(11), ["2", 11, false]);
  current().advance(31_000);
  current().source().emit("heartbeat");
  void current().client.refresh();
  assert.deepEqual(await read(12), ["2", 11, true]);
  assert.deepEqual(shown(), ["2", 11, true]);
});

// This fails if history the server calls late leaves a price confirmed although it ends at another.
test("late history marks a price that has moved since, and leaves one it agrees with", async (t) => {
  const { open, fence, send, shown, read, current } = resized(t);
  open();
  await read(10);
  fence(10);
  assert.deepEqual(send(11), ["2", 11, false]);
  const late = async (checkpoint: number, close: string) => {
    void current().client.refresh();
    const data = { ...page(), candles: [{ ...page().candles[0], close }] };
    current().loads.shift()!.resolve({ page: data, section: { state: "stale", data, provenance: provenance(checkpoint), reason: "source-lag" } });
    await settle();
    current().flush();
    return shown();
  };
  assert.deepEqual(await late(12, "2"), ["2", 11, false]);
  assert.deepEqual(await late(13, "1"), ["2", 11, true]);
});

// This fails if history through the whole checkpoint of a trade without a price cannot end its absence after a later trade of it was lost.
test("a lost trade in the checkpoint of one without a price does not leave the price blank", async (t) => {
  const { open, read, fence, send, current } = resized(t);
  open();
  await read(10);
  fence(10);
  assert.equal(send(12, null, 1), null);
  assert.equal(send(12, "3", 3, "12:2:0:0"), null);
  assert.equal(current().loads.at(-1)?.at, 12);
  assert.deepEqual(await read(12), ["1", 12, false]);
});

// This fails if a fence from a server that is behind discards what is known to end a missing price.
test("an older fence keeps the checkpoint whose history brings the price back", async (t) => {
  const { open, read, fence, send, drop } = resized(t);
  open();
  await read(10);
  fence(10);
  assert.equal(send(12, null), null);
  drop();
  fence(14);
  open();
  assert.equal(fence(10), null);
  assert.deepEqual(await read(14), ["1", 14, false]);
});

// This fails if the fence that follows a lost trade says the absence reaches further than the last trade without a price.
test("a replay that goes on after a lost trade still brings the price back", async (t) => {
  const { open, read, fence, send, drop, resume } = resized(t);
  open();
  await read(10);
  fence(10);
  assert.deepEqual(send(11), ["2", 11, false]);
  drop();
  resume(11, 16);
  assert.equal(send(14, null, 1, "13:1:0:0"), null);
  // The stream said that the trade the replay ends on has a price.
  assert.deepEqual(await read(16), ["1", 16, false]);
  assert.deepEqual(send(15), ["1", 16, false], "history holds it already");
});

// This fails if a trade heard before any history is forgotten when the stream drops.
test("a trade that never reached the chart still marks the prices from before it", async (t) => {
  const { open, fence, send, shown } = resized(t);
  open();
  fence(10);
  assert.equal(send(13), null);
  open(answer(11));
  fence(11);
  assert.deepEqual(shown(), ["1", 11, true]);
  assert.deepEqual(send(13), ["2", 13, false]);
});

// This fails if a replayed trade makes history give a price while a replayed one without a price is still to come.
test("a replay that ends at a trade without a price brings no price and asks for no history", async (t) => {
  const { open, read, fence, send, drop, resume, current } = resized(t);
  open();
  await read(10);
  fence(10);
  assert.equal(send(12, null), null);
  drop();
  assert.equal(resume(12, 14, true), null);
  assert.equal(await read(15), null);
  current().loads.splice(0);
  assert.equal(send(13), null);
  assert.equal(send(14, null), null);
  // The history on screen holds everything told of, so the poll has nothing to ask for.
  current().timers.filter(({ ms }) => ms === 15_000).at(-1)!.run();
  assert.equal(current().loads.length, 0);
  assert.deepEqual(send(16), ["2", 16, false]);
});

// This fails if history or a replayed trade from before the last one of a replay counts as current: the stream already named a newer one.
test("a price stays marked until its replay ends", async (t) => {
  const { open, read, fence, send, drop, resume } = resized(t);
  open();
  await read(10);
  fence(10);
  assert.deepEqual(send(11), ["2", 11, false]);
  drop();
  assert.deepEqual(resume(11, 14), ["2", 11, true]);
  assert.equal((await read(11))?.[2], true);
  assert.equal(send(12)?.[2], true);
  assert.deepEqual(send(14, "3"), ["3", 14, false]);
});

// This fails if a replay that ends in a closed candle leaves its last trade's price marked.
test("a replay's last frame confirms the price of its trades, whatever it is", async (t) => {
  const { open, read, fence, send, drop, resume, shown, current } = resized(t);
  open();
  await read(10);
  fence(10);
  assert.deepEqual(send(14), ["2", 14, false]);
  drop();
  resume(14, 16);
  await read(14);
  assert.equal(send(15, "4")?.[2], true);
  current().source().emit("market", { ...minute(16), cursor: trade(16).cursor });
  current().flush();
  assert.deepEqual(shown(), ["4", 16, false]);
});

// This fails if a server that is behind, but in the same checkpoint, brings back the price from before a trade without one.
test("a fence from before a trade without a price in its own checkpoint brings no price back", async (t) => {
  const { open, read, fence, send, drop, shown, current } = resized(t);
  open();
  await read(11);
  fence(11);
  assert.deepEqual(send(12, "2", 1), ["2", 12, false]);
  assert.equal(send(12, null, 2), null);
  drop();
  current().source().emit("status", { state: "live", pool_key: CURVE, checkpoint: 12, cursor: "12:1:0:2", provenance: wireProvenance(12) });
  assert.equal(await read(12), null);
  assert.equal(shown(), null);
  assert.equal(send(12, "3", 3), null, "that history may lack this trade");
  current().timers.filter(({ ms }) => ms === 15_000).at(-1)!.run();
  assert.deepEqual(await read(12), ["1", 12, false]);
});

// This fails if a priced trade that waits for its history lets the close from before the trade without a price back on screen.
test("history from before a trade without a price brings nothing back while newer trades wait", async (t) => {
  const { open, read, fence, send } = resized(t);
  open();
  fence(11);
  assert.equal(send(12, null), null);
  assert.equal(send(13), null);
  assert.equal(await read(10), null);
});

// This fails if empty history from a server that is behind confirms that a coin has no trade after the stream named one.
test("empty history from before the newest point seen does not confirm that a coin is untraded", async (t) => {
  const { open, fence, drop, current } = resized(t);
  const empty = async (checkpoint: number) => { current().loads.shift()!.resolve({ page: { ...page(), candles: [] }, section: { state: "empty", provenance: provenance(checkpoint) } }); await settle(); current().flush(); return chartPriceRead(CURVE); };
  open();
  fence(10);
  assert.deepEqual(await empty(10), { price: null, provenance: provenance(10), coveredByLive: true });
  drop();
  fence(14);
  open();
  fence(10);
  const read = await empty(10);
  assert.equal(read?.coveredByLive, undefined);
  assert.equal(read?.behindFence, true);
});

// This fails if a price stays gone when its replay is lost and only history comes.
for (const [first, lost] of [[null, "before"], [null, "after"], ["2", "after"]] as const) test(`history through the end of a replay brings the price back after ${first ? "a price" : "none"} when the socket is lost ${lost} its trade without a price`, async (t) => {
  const { open, read, fence, send, drop, resume, shown, current } = resized(t);
  open();
  await read(10);
  fence(10);
  assert.deepEqual(send(12, first), first && [first, 12, false]);
  drop();
  resume(12, 14);
  if (lost === "after") assert.equal(send(13, null), null);
  current().source().emit("error");
  current().loads.splice(0);
  void current().client.refresh();
  await read(13);
  assert.equal(shown(), null, "that history may end at the trade without a price");
  void current().client.refresh();
  assert.equal((await read(1_000))?.[0], "1");
});

/** Live's tape answers a chart's read: one trade per checkpoint from 11 on. */
function liveTape({ current, shown }: Pick<ReturnType<typeof resized>, "current" | "shown">) {
  return async (checkpoint: number, ...prices: (string | null)[]) => {
    const liveTrades = [...parsePoolTradesPage(CURVE, { trades: prices.map((price, index) => ({ ...trade(11 + index).trade, price })).reverse() }).trades].reverse();
    const data = { ...page(), interval: "1s" as const, liveTrades, candles: candlesFromTrades(liveTrades) };
    current().loads.shift()!.resolve({ page: data, section: { state: "available", data, provenance: provenance(checkpoint) } });
    await settle();
    current().flush();
    return shown()?.[0];
  };
}

// This fails if Live shows the price from before its newest trade, which has none, or does not take the next one's.
test("Live takes its newest trade's word for whether there is a price", async (t) => {
  const charts = resized(t);
  const { open, read, current } = charts;
  const tape = liveTape(charts);
  open();
  assert.equal(await tape(15, "2"), "2");
  void current().client.refresh();
  assert.equal(await tape(16, "2", null), undefined);
  // Candles leave that trade out, so the next candle size cannot tell.
  open();
  assert.equal(await read(17), null);
  open();
  assert.equal(await tape(18, "2", null, "3"), "3");
});

// This fails if the close of candles, which leave out a trade without a price, counts as a later price than that trade.
test("candles that reach past a trade without a price do not outweigh Live's tape", async (t) => {
  const charts = resized(t);
  const { open, read } = charts;
  open();
  assert.deepEqual(await read(13), ["1", 13, false]);
  open();
  assert.equal(await liveTape(charts)(13, "1", null), undefined);
  open();
  assert.equal(await read(13), null);
});

// This fails if a cached tape from before a newer trade takes the price off the screen, or leaves it confirmed.
test("a tape from before the history a chart has seen marks the price and does not take it away", async (t) => {
  const charts = resized(t);
  const { open, read, fence, shown } = charts;
  open();
  await read(13);
  assert.deepEqual(fence(13), ["1", 13, false]);
  open();
  fence(13);
  assert.equal(await liveTape(charts)(12, "9", null), "1");
  assert.deepEqual(shown(), ["1", 13, true]);
  // The fence said that the newest trade has a price, so candles from after it do.
  open();
  assert.deepEqual(await read(14), ["1", 14, false]);
});

// This fails if candles, which leave out a trade without a price, confirm the price from before one that Live's tape named.
test("after a tape names a trade without a price, only a newer tape or live data confirms a price", async (t) => {
  const charts = resized(t);
  const { open, read, fence, shown } = charts;
  const tape = liveTape(charts);
  open();
  assert.deepEqual(await read(13), ["1", 13, false]);
  open();
  await tape(12, "9", null);
  assert.deepEqual(shown(), ["1", 13, true]);
  // A server that is behind knows no more than the tape.
  fence(10);
  assert.deepEqual(shown(), ["1", 13, true]);
  open();
  assert.deepEqual(await read(14), ["1", 14, true]);
  open();
  await tape(15, "9", null, "1");
  assert.deepEqual(shown(), ["1", 15, false]);
});

// This fails if a tape cached before the connection was lost confirms its price, whatever an earlier tape said.
test("a tape from before a lost connection confirms no price", async (t) => {
  const charts = resized(t);
  const { open, fence, shown, current } = charts;
  const tape = liveTape(charts);
  open();
  fence(12);
  await tape(11, null);
  current().advance(1_000);
  current().source().emit("error");
  current().loads.splice(0);
  void current().client.refresh();
  await tape(12, null, "3");
  assert.notDeepEqual(shown(), ["3", 12, false]);
  void current().client.refresh();
  await tape(5_000, null, "3");
  assert.deepEqual(shown(), ["3", 5_000, false]);
});

// This fails if an old tape makes the chart forget the priced trade it has since had.
test("a tape from before a trade the chart has had leaves later candles their price", async (t) => {
  const charts = resized(t);
  const { open, read, fence, send, current } = charts;
  open();
  await read(10);
  fence(10);
  assert.deepEqual(send(13, "3"), ["3", 13, false]);
  current().source().emit("error");
  open();
  await liveTape(charts)(11, null);
  open();
  assert.deepEqual(await read(5_000), ["1", 5_000, false]);
});

// This fails if history through a time after the last trade leaves the price blank, or at an older one, once that trade arrives.
for (const [name, history, ends] of [["a saved page", "before", 14], ["history that comes after the replay", "after", 14], ["a replay that ends in a candle", "before", 15], ["history that comes within a replay that ends in a candle", "within", 15]] as const) {
  test(`the last trade of a replay brings a price back after a change of candle size: ${name}`, async (t) => {
    const { open, resize, read, fence, send, drop, shown, current } = resized(t);
    open();
    await read(9);
    fence(9);
    assert.equal(send(10, null), null);
    drop();
    void current().client.refresh();
    assert.equal(await read(16), null, "candles cannot tell whether a later trade has a price");
    const s = current();
    s.loads.splice(0);
    resize(history === "before" ? answer(11) : undefined);
    await settle();
    const closed = minute(15);
    let through: string | undefined;
    t.after(s.hub.subscribe({ pools: [CURVE], expected, listener: { state() {}, fence: (_key, _checkpoint, detail) => { through = detail.through; } } }).stop);
    s.source().emit("hint", { type: "hello", provenance: wireProvenance(ends) });
    s.source().emit("status", { state: "live", pool_key: CURVE, checkpoint: ends, cursor: "10:1:0:0", provenance: wireProvenance(ends), resumed: true, replay_through: ends === 15 ? closed.cursor : trade(14).cursor });
    assert.ok(through, "the stream goes on from the trade before it dropped");
    send(14, "3");
    if (history === "within") await read(11);
    if (ends === 15) {
      assert.notEqual(shown()?.[0], "3", "the replay has not ended");
      s.source().emit("market", closed);
      s.flush();
    }
    if (history === "after") await read(11);
    assert.deepEqual(shown(), ["3", ends, true], "history reached a time after it");
    s.timers.filter(({ ms }) => ms === 15_000).at(-1)!.run();
    assert.equal(s.loads.at(-1)?.at, 16);
  });
}

// This fails if a chart waits on, and reads history, after a replay whose last event is an opening round's state.
test("a replay that ends in an opening round's state is over for the chart", async (t) => {
  const { open, resize, read, fence, send, drop, shown, current } = resized(t);
  open();
  await read(9);
  fence(9);
  assert.deepEqual(send(10, "2"), ["2", 10, false]);
  drop();
  const s = current();
  resumeToRound(s);
  await read(10);
  assert.equal(shown()?.[2], true, "the replay has not ended");
  s.source().emit("market", round(12, 3));
  s.flush();
  assert.deepEqual(shown(), ["1", 12, false]);
  s.timers.filter(({ ms }) => ms === 15_000).at(-1)!.run();
  assert.equal(s.loads.length, 0);
  // It changed no candle, so the page is saved as whole and answers for the next candle size.
  assert.equal(s.settled(), true);
  resize(answer(11));
  await settle();
  s.flush();
  assert.deepEqual(shown(), ["1", 12, false]);
  assert.equal(s.loads.length, 0);
});

/** The next socket goes on from the trade of 10, up to an opening round's state at 12. */
const resumeToRound = (s: ReturnType<typeof setup>) => {
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(12) });
  s.source().emit("status", { state: "live", pool_key: CURVE, checkpoint: 12, cursor: "10:1:0:0", provenance: wireProvenance(12), resumed: true, replay_through: round(12, 3).cursor });
};

// This fails if a replay's last trade brings no price because an opening round's state, and not that trade, ends the replay.
for (const kept of [true, false]) test(`a trade replayed before an opening round's state is the price ${kept ? "after an older one" : "where none was left"}`, async (t) => {
  const { open, read, fence, send, drop, shown, current } = resized(t);
  open();
  await read(9);
  fence(9);
  assert.deepEqual(send(10, kept ? "2" : null), kept ? ["2", 10, false] : null);
  drop();
  const s = current();
  resumeToRound(s);
  await read(10);
  send(11, "3");
  s.source().emit("market", round(12, 3));
  s.flush();
  assert.deepEqual(shown(), ["3", 12, false]);
  s.timers.filter(({ ms }) => ms === 15_000).at(-1)!.run();
  assert.equal(s.loads.length, 0);
});

// This fails if an opening round's state from before the history a chart has read since takes its price back to that time.
test("a replayed opening round's state leaves a price that later history confirmed", async (t) => {
  const { open, resize, read, fence, send, drop, shown, current } = resized(t);
  open();
  await read(9);
  fence(9);
  send(10, "1");
  void current().client.refresh();
  await read(16);
  assert.deepEqual(shown(), ["1", 16, false]);
  drop();
  const s = current();
  resize(answer(11));
  await settle();
  resumeToRound(s);
  s.flush();
  const before = shown();
  s.source().emit("market", round(12, 3));
  s.flush();
  assert.deepEqual(before, ["1", 16, false]);
  assert.deepEqual(shown(), before);
});

// This fails if an old round state, replayed, makes history too late to show and takes a kept price off the screen.
test("an opening round's state replayed late leaves the price kept on screen", async (t) => {
  const { open, read, fence, send, drop, shown, current } = resized(t);
  open();
  await read(9);
  fence(9);
  assert.deepEqual(send(10, "2"), ["2", 10, false]);
  const s = current();
  s.advance(20_000);
  drop();
  assert.equal(shown()?.[0], "2");
  resumeToRound(s);
  await read(10);
  const kept = shown()?.[0];
  const candles = s.sections.at(-1)?.section;
  assert.equal(candles?.state, "available");
  s.advance(11_000);
  s.source().emit("market", round(12, 3));
  s.flush();
  assert.deepEqual(s.sections.at(-1)?.section, candles, "and the candles as they are");
  assert.ok(kept);
  assert.equal(shown()?.[0], kept);
});

/** A chart that read history through trade 11, which was announced and never delivered. */
async function announced(t: test.TestContext) {
  const charts = resized(t);
  charts.open();
  await charts.read(10);
  charts.fence(10);
  const s = charts.current();
  const announce = (checkpoint: number) => { s.hub.checkTradeHint(COIN, "blast_curve", trade(checkpoint).trade.cursor); fire(s, 750); };
  /** The pool's own list: its newest trade as of `checkpoint`, where it has one. */
  const list = async (checkpoint: number, newest?: { at: number; price: string | null }) => {
    s.asks.shift()!.resolve({ checkpoint, trade: newest ? { cursor: trade(newest.at).trade.cursor, price: newest.price } : null });
    await settle();
    s.flush();
    return charts.shown();
  };
  /** The list is asked again 6 s after the last time, and not before. */
  const asksAgain = (at = charts.current()) => { assert.equal(at.asks.length, 0); at.advance(6_000); fire(at, 6_000); return at.asks.map((ask) => ask.at); };
  announce(11);
  assert.deepEqual(await charts.read(11), ["1", 11, true], "candles leave out a trade without a price, so their close may be from before it");
  assert.deepEqual(s.asks.map(({ at }) => at), [11]);
  return { ...charts, s, announce, list, asksAgain };
}

// This fails if the announcement of a trade, or history that reaches it, counts as word that it has a price.
test("a trade announced first and delivered late without a price takes the older price away", async (t) => {
  const { send } = await announced(t);
  assert.equal(send(11, null), null);
  assert.deepEqual(send(12, "4"), ["4", 12, false]);
});

// This fails if the price of a coin whose announced trade never came stays held until the coin trades again.
test("the pool's own list says whether an announced trade has a price", async (t) => {
  await t.test("a price: the close is current at once, with no other history read", async (t) => {
    const { list, s } = await announced(t);
    assert.deepEqual(await list(11, { at: 11, price: "1" }), ["1", 11, false]);
    assert.equal(s.loads.length, 0);
  });
  await t.test("no price: the older one is gone", async (t) => {
    const { list, send } = await announced(t);
    assert.equal(await list(11, { at: 11, price: null }), null);
    assert.deepEqual(send(12, "4"), ["4", 12, false]);
  });
  await t.test("another pool's trade changes nothing", async (t) => {
    const { list } = await announced(t);
    assert.deepEqual(await list(11, { at: 10, price: "1" }), ["1", 11, false]);
  });
  await t.test("a trade the stream has not brought yet holds the close until it does", async (t) => {
    const { list, send } = await announced(t);
    assert.deepEqual(await list(12, { at: 12, price: "4" }), ["1", 11, true]);
    assert.deepEqual(send(12, "4"), ["4", 12, false]);
  });
  await t.test("the frame itself, or a later one, needs no answer", async (t) => {
    const late = await announced(t);
    assert.deepEqual(late.send(11, "1"), ["1", 11, false]);
    const next = await announced(t);
    assert.deepEqual(next.send(12, "4"), ["4", 12, false]);
  });
  await t.test("the question ends the absence an earlier trade left", async (t) => {
    const { list, send, announce, read, s, asksAgain } = await announced(t);
    assert.equal(send(12, null), null);
    announce(13);
    fire(s, 5_000); // the second re-fence waits
    await list(11);
    assert.equal(await read(13), null);
    assert.deepEqual(asksAgain(), [13]);
    assert.deepEqual(await list(13, { at: 13, price: "1" }), ["1", 13, false]);
  });
});

// This fails if a failed or late answer confirms the close, or if nothing asks again.
test("until the pool's list answers through an announced trade the close waits, and it is asked again", async (t) => {
  const { list, s, shown, read } = await announced(t);
  s.asks.shift()!.reject(new Error("busy"));
  await settle();
  assert.deepEqual(shown(), ["1", 11, true]);
  s.advance(15_000);
  fire(s, 15_000);
  assert.deepEqual(s.asks.map(({ at }) => at), [11]);
  assert.deepEqual(await list(10, { at: 10, price: "1" }), ["1", 11, true], "a server behind the trade");
  void s.client.refresh();
  assert.deepEqual(await read(12), ["1", 12, true]);
  s.advance(15_000);
  fire(s, 15_000);
  assert.deepEqual(s.asks.map(({ at }) => at), [12]);
  assert.deepEqual(await list(12, { at: 11, price: "1" }), ["1", 12, false]);
});

// This fails if what was announced is forgotten at the next candle size, by a candle's frame or by a new socket.
test("an announced trade still holds the close at the next candle size and after a reconnect", async (t) => {
  const { s, resize, read, shown, drop, open, fence, current, asksAgain } = await announced(t);
  s.source().emit("market", minute(12));
  s.flush();
  assert.deepEqual(shown(), ["1", 12, true]);
  resize();
  assert.deepEqual(await read(12), ["1", 12, true]);
  drop();
  open();
  assert.deepEqual(await read(12), ["1", 12, true]);
  assert.deepEqual(asksAgain(current()), [12]);
  assert.deepEqual(fence(12), ["1", 12, false], "the new socket names its newest priced event");
});

// This fails if only history read after the announcement is marked, and not a price already on screen that reaches the trade.
for (const [name, age] of [["that reaches an announced trade", 0], ["too old to show again", 31_000]] as const) test(`a price from history ${name} waits for word of the trade`, async (t) => {
  const { open, resize, read, fence, shown, current } = resized(t);
  open();
  fence(10);
  await read(11);
  if (!age) {
    resize();
    await read(10);
  }
  assert.deepEqual(shown(), ["1", 11, false]);
  const s = current();
  if (age) {
    s.advance(age);
    s.source().emit("heartbeat");
    fire(s, 30_000 - 20);
  }
  s.hub.checkTradeHint(COIN, "blast_curve", trade(11).trade.cursor);
  fire(s, 750);
  assert.deepEqual(shown(), ["1", 11, true]);
});

// This fails if a second trade announced while the first is asked about waits for the next poll, or if trades announced one after another are each asked about at once.
test("a trade announced while another is asked about is asked about next", async (t) => {
  const { announce, read, list, shown, s, asksAgain } = await announced(t);
  announce(12);
  fire(s, 5_000);
  await read(12);
  assert.deepEqual(await list(11, { at: 11, price: "1" }), ["1", 12, true]);
  assert.deepEqual(asksAgain(), [12]);
  await list(12, { at: 12, price: "1" });
  assert.deepEqual(shown(), ["1", 12, false]);
});

// This fails if the list's answer counts only where a marked price waits for it: the price confirmed meanwhile is from before the trade it names.
test("the pool's own list naming a newer trade marks a price that was confirmed meanwhile", async (t) => {
  const { s, send, list, read } = await announced(t);
  assert.deepEqual(send(11, "1"), ["1", 11, false]);
  assert.equal(s.loads.length, 0);
  assert.deepEqual(await list(12, { at: 12, price: "4" }), ["1", 11, true]);
  assert.deepEqual(await read(12), ["1", 12, false], "history through that trade is read at once");
});

// This fails if a list from before the candles on screen ends the question: the price then stays held with nothing left to ask.
for (const [name, newest, then] of [["without a price", { at: 11, price: null }, null], ["with a price", { at: 12, price: "1" }, ["1", 12, false]]] as const) test(`a list older than the candles on screen is asked for again: the newest trade is one ${name}`, async (t) => {
  const { s, list, read, asksAgain } = await announced(t);
  void s.client.refresh();
  assert.deepEqual(await read(12), ["1", 12, true]);
  assert.deepEqual(await list(11, { at: 11, price: null }), ["1", 12, true]);
  assert.deepEqual(asksAgain(), [12]);
  assert.deepEqual(await list(12, newest), then);
  assert.equal(s.asks.length, 0);
});

// This fails if a priced trade that the candles on screen already hold leaves the price held until the next poll.
test("a priced trade ends the wait although the candles on screen hold it already", async (t) => {
  await t.test("after one only announced: at once", async (t) => {
    const { s, send, read } = await announced(t);
    void s.client.refresh();
    assert.deepEqual(await read(12), ["1", 12, true]);
    assert.deepEqual(send(12, "1"), ["1", 12, false]);
  });
  await t.test("after one without a price: with a read of its own", async (t) => {
    const { s, send, list, read } = await announced(t);
    assert.equal(await list(11, { at: 11, price: null }), null);
    void s.client.refresh();
    assert.equal(await read(12), null);
    send(12, "1");
    assert.equal(s.loads.length, 1);
    assert.deepEqual(await read(12), ["1", 12, false]);
  });
});

// This fails if a chart on screen hears of a trade announced in a re-fence's wait only when that wait is over: a poll meanwhile confirms the older price.
for (const lost of [false, true]) test(`a trade announced while the pool waits for its next fence holds the price at once${lost ? ", and after its connection is lost" : ""}`, async (t) => {
  const { s, announce, list, read, shown, asksAgain } = await announced(t);
  assert.deepEqual(await list(11, { at: 11, price: "1" }), ["1", 11, false]);
  announce(12);
  assert.deepEqual(shown(), ["1", 11, true], "the second re-fence waits 5 s, and the chart knows already");
  assert.deepEqual(asksAgain(), [12]);
  await list(12, { at: 12, price: "1" });
  s.hub.checkTradeHint(COIN, "blast_curve", trade(15).trade.cursor);
  if (lost) s.source().emit("error");
  void s.client.refresh();
  s.loads.splice(0, s.loads.length - 1);
  assert.equal((await read(16))?.[2], true, "history leaves out a trade without a price");
  assert.deepEqual(asksAgain(), [16]);
  assert.equal(await list(16, { at: 15, price: null }), null);
});

// This fails if a trade that still waits for the next paint comes on screen as the current price after the list named a newer one.
test("a trade queued for the next paint is no current price once the list names a newer one", async (t) => {
  const { s, send, list } = await announced(t);
  assert.deepEqual(send(12, "3"), ["3", 12, false]);
  s.source().emit("market", trade(13));
  const frame = trade(14);
  s.source().emit("market", { ...frame, trade: { ...frame.trade, price: "4" } });
  assert.deepEqual(await list(15, { at: 15, price: "5" }), ["4", 14, true]);
  assert.equal(s.loads.length, 1, "and history through it is read at once");
});

// This fails if a trade that comes in a re-fence's wait without its price, or with one that cannot be read, counts as a priced one.
for (const [name, price] of [["without its price", undefined], ["with a price that cannot be read", "x"]] as const) test(`a trade that comes in a re-fence's wait ${name} confirms no older price`, async (t) => {
  const { s, announce, list, read, shown } = await announced(t);
  assert.deepEqual(await list(11, { at: 11, price: "1" }), ["1", 11, false]);
  announce(12);
  assert.deepEqual(shown(), ["1", 11, true]);
  const frame = trade(12);
  s.source().emit("market", { ...frame, trade: { ...frame.trade, price } });
  fire(s, 5_000);
  const read12 = await read(12);
  assert.deepEqual(read12, price ? ["1", 12, true] : null);
});

// This fails if a trade without a price that only the list told of blanks the price for as long as the connection is lost.
test("with its connection lost, history past a trade without a price asks whether a later one has it", async (t) => {
  const { s, list, read, asksAgain } = await announced(t);
  assert.equal(await list(11, { at: 11, price: null }), null);
  s.source().emit("error");
  void s.client.refresh();
  s.loads.splice(0, s.loads.length - 1);
  assert.equal(await read(12), null);
  assert.deepEqual(asksAgain(), [12]);
  assert.equal(await list(12, { at: 11, price: null }), null);
  assert.ok(!s.timers.some(({ ms }) => ms === 6_000), "nothing is asked before history that is newer");
  void s.client.refresh();
  assert.equal(await read(50), null);
  assert.deepEqual(asksAgain(), [50]);
  assert.deepEqual(await list(50, { at: 13, price: "1" }), ["1", 50, false], "it holds everything since the connection was lost");
});

// This fails if a list from before the candles on screen is passed over whole: the late frame of the trade before then confirms a price that the list said has gone.
test("a trade without a price that an older list names still holds the close once the announced one comes", async (t) => {
  const { s, list, read, send, asksAgain } = await announced(t);
  void s.client.refresh();
  assert.deepEqual(await read(13), ["1", 13, true]);
  assert.deepEqual(await list(12, { at: 12, price: null }), ["1", 13, true]);
  assert.deepEqual(send(11, "1"), ["1", 13, true]);
  assert.deepEqual(asksAgain(), [13]);
  assert.equal(await list(13, { at: 12, price: null }), null);
});

// This fails if screens hear only of trades announced ahead while the pool waits for its next fence: history read meanwhile leaves out one without a price.
for (const lost of [false, true]) test(`a trade without a price that comes in a re-fence's wait holds the price${lost ? " after its connection is lost" : ""}`, async (t) => {
  const { s, announce, list, read, asksAgain } = await announced(t);
  assert.deepEqual(await list(11, { at: 11, price: "1" }), ["1", 11, false]);
  announce(12);
  assert.deepEqual(asksAgain(), [12]);
  await list(12, { at: 12, price: "1" });
  const unpriced = trade(13);
  s.source().emit("market", { ...unpriced, trade: { ...unpriced.trade, price: null } });
  if (lost) s.source().emit("error");
  void s.client.refresh();
  s.loads.splice(0, s.loads.length - 1);
  assert.deepEqual(await read(50), ["1", 50, true]);
});

// This fails if the chart of the next candle size asks again about a trade that the list has answered for: the same socket still names it.
test("what the list has answered for stays answered at the next candle size", async (t) => {
  const { s, list, resize, read, current } = await announced(t);
  assert.deepEqual(await list(12, { at: 10, price: "1" }), ["1", 11, false]);
  resize();
  assert.deepEqual(await read(12), ["1", 12, false]);
  assert.equal(current().asks.length, 0);
  assert.ok(!s.timers.some(({ ms }) => ms === 6_000));
});

// This fails if a fence from before a trade without a price counts as word of what came after that trade, though its stream stands still.
test("with its stream standing still, history past a trade without a price asks whether a later one has it", async (t) => {
  const { s, list, read, asksAgain } = await announced(t);
  assert.equal(await list(11, { at: 11, price: null }), null);
  s.source().emit("status", { state: "stale" });
  void s.client.refresh();
  assert.equal(await read(14), null);
  assert.deepEqual(asksAgain(), [14]);
  assert.deepEqual(await list(14, { at: 13, price: "1" }), ["1", 14, false]);
});

// This fails if a coin left before its list has answered for good is remembered as one whose last price is known.
test("a trade without a price that an older list named is remembered when the coin is left", async (t) => {
  const { s, list, read } = await announced(t);
  void s.client.refresh();
  assert.deepEqual(await read(13), ["1", 13, true]);
  assert.deepEqual(await list(12, { at: 12, price: null }), ["1", 13, true]);
  s.client.stop();
  assert.equal(lastTradeUnpriced(s.client.leftPrices(), CURVE), true);
});

// This fails if a trade announced again after the list has answered holds the price, and asks, once more.
test("a trade that the list has answered for is not asked about again", async (t) => {
  const { s, list, shown } = await announced(t);
  assert.deepEqual(await list(12, { at: 10, price: "1" }), ["1", 11, false]);
  s.hub.checkTradeHint(COIN, "blast_curve", trade(11).trade.cursor);
  s.source().emit("error");
  assert.ok(!s.timers.some(({ ms }) => ms === 6_000));
  assert.equal(shown()?.[0], "1");
});

// This fails if a price that waits for the next paint is given out as current before the mark that a newer trade puts on it.
test("a trade queued for the next paint is never given out as current once a newer one is known", async (t) => {
  const { s, send, list } = await announced(t);
  assert.deepEqual(send(12, "3"), ["3", 12, false]);
  s.source().emit("market", trade(13));
  const frame = trade(14);
  s.source().emit("market", { ...frame, trade: { ...frame.trade, price: "4" } });
  const seen: (boolean | undefined)[] = [];
  t.after(subscribeChartPrice(CURVE, expected, (update) => { const read = chartPriceRead(CURVE); if (update?.price === "4" && read) seen.push(read.behindFence); }));
  await list(15, { at: 15, price: "5" });
  assert.ok(seen.length > 0 && seen.every((marked) => marked === true), JSON.stringify(seen));
});

// This fails if an untraded coin's opening price stays held after the list says that the announced trade was another pool's.
test("an untraded coin gets its opening price back once the list knows of no trade", async (t) => {
  const { open, fence, current } = resized(t);
  const empty = (checkpoint: number): ChartPoolRead => ({ page: { ...page(), candles: [] }, section: { state: "empty", provenance: provenance(checkpoint) } });
  const s = open();
  fence(10);
  s.loads.shift()!.resolve(empty(10));
  await settle();
  assert.equal(chartPriceRead(CURVE)?.behindFence, undefined);
  s.hub.checkTradeHint(COIN, "blast_curve", trade(11).trade.cursor);
  fire(s, 750);
  s.loads.shift()!.resolve(empty(11));
  await settle();
  current().asks.shift()!.resolve({ checkpoint: 11, trade: null });
  await settle();
  s.flush();
  const read = chartPriceRead(CURVE);
  assert.ok(read && read.price === null && !read.behindFence, JSON.stringify(read));
});

// This fails if an older tape's word that its newest trade has no price holds every later candle's price until the stream is back.
test("after an older tape without a price, candles with no connection ask the list for the trades since", async (t) => {
  const charts = resized(t);
  const { open, read, resize, current, shown } = charts;
  open();
  await read(13);
  resize();
  await liveTape(charts)(12, "1", null);
  current().network(false);
  resize();
  await read(50);
  assert.deepEqual(shown(), ["1", 50, true]);
  current().advance(6_000);
  fire(current(), 6_000);
  current().asks.pop()!.resolve({ checkpoint: 50, trade: { cursor: trade(50).trade.cursor, price: "1" } });
  await settle();
  current().flush();
  assert.deepEqual(shown(), ["1", 50, false]);
});

// This fails if a hint that still waits for its frame is forgotten with the connection.
test("a trade announced just before the connection is lost is asked about", async (t) => {
  const { s, list, asksAgain } = await announced(t);
  assert.deepEqual(await list(11, { at: 11, price: "1" }), ["1", 11, false]);
  s.hub.checkTradeHint(COIN, "blast_curve", trade(12).trade.cursor);
  assert.ok(!s.timers.some(({ ms }) => ms === 6_000), "its frame can still come");
  s.source().emit("error");
  assert.deepEqual(asksAgain(), [12]);
});

// This fails if a busy server is asked for the list again before the time it named.
test("a refused list is asked for again after the server's own wait", async (t) => {
  const { s, read } = await announced(t);
  s.asks.shift()!.reject(new PublicError("Busy.", { httpStatus: 429, retryAfterSeconds: 60 }));
  await settle();
  s.advance(30_000);
  void s.client.refresh();
  await read(12);
  assert.equal(s.asks.length, 0);
  s.advance(30_000);
  fire(s, 60_000);
  assert.equal(s.asks.length, 1);
});

// This fails if a new trade or another candle size asks a busy server again before the time it named.
test("neither another trade nor another candle size cuts a refused list's wait short", async (t) => {
  const { s, announce, resize, read, current } = await announced(t);
  announce(12);
  resize();
  s.asks.shift()!.reject(new PublicError("Busy.", { httpStatus: 429, retryAfterSeconds: 60 }));
  await settle();
  assert.equal((await read(12))?.[2], true);
  current().advance(6_000);
  fire(current(), 6_000);
  assert.equal(current().asks.length, 0, "the last chart was refused after this one began");
  current().advance(54_000);
  fire(current(), 54_000);
  assert.equal(current().asks.length, 1);
});

// This fails if a trade that Live's tape already held takes away the price of the one after it.
test("trades that Live's tape already holds leave its price", async (t) => {
  const charts = resized(t);
  const { open, fence, send } = charts;
  open();
  fence(10);
  assert.equal(await liveTape(charts)(12, null, "3"), "3");
  assert.deepEqual(send(11, null), ["3", 12, false]);
  assert.deepEqual(send(12, "3"), ["3", 12, false]);
});

// This fails if a replay cut short before its last trade forgets that this trade has a price.
test("history through a replay's priced end brings a price although the replay never came to it", async (t) => {
  const { open, read, fence, send, drop, resume, current } = resized(t);
  open();
  await read(9);
  fence(9);
  assert.equal(send(10, null), null);
  drop();
  void current().client.refresh();
  await read(12);
  // By the time the stream is back, that history is too old to bring a price.
  current().advance(60_000);
  assert.equal(resume(10, 12), null);
  assert.equal(send(11, null), null);
  current().source().emit("error");
  current().loads.splice(0);
  void current().client.refresh();
  assert.equal((await read(100_000))?.[0], "1");
});

// This fails if a replay takes a price off the screen that history through its end already shows.
for (const early of [true, false]) test(`a replay up to a priced trade leaves the price of history through it, read ${early ? "before" : "after"} the fence`, async (t) => {
  const { open, read, fence, send, drop, resume, shown, current } = resized(t);
  open();
  await read(10);
  fence(10);
  send(11, "5");
  drop();
  if (early) { void current().client.refresh(); await read(13); }
  resume(11, 13);
  if (!early) await read(13);
  assert.deepEqual(shown(), ["1", 13, false]);
  assert.deepEqual(send(12, null), ["1", 13, false]);
  assert.deepEqual(send(13, "1"), ["1", 13, false]);
  // The next one is news again.
  assert.equal(send(14, null), null);
});

// This fails if Live waits for good, without its trades, when the first tape ends at a trade without a price.
test("Live draws a tape that ends at a trade without a price", async (t) => {
  const charts = resized(t);
  const { sections } = charts.open();
  assert.equal(await liveTape(charts)(13, "1", null), undefined);
  assert.equal(sections.at(-1)?.section.state, "available");
});

// This fails if a tape from before a newer trade takes back the price that trade brought.
for (const told of [true, false]) test(`a tape that ends at a trade without a price ${told ? "the fence named" : "no fence named"} leaves a later trade its price`, async (t) => {
  const charts = resized(t);
  const { open, send, shown, current } = charts;
  open();
  current().source().emit("status", { state: "live", pool_key: CURVE, checkpoint: 12, cursor: trade(12).trade.cursor, provenance: wireProvenance(12), ...(told && { price_missing: true }) });
  send(13, "3");
  await liveTape(charts)(12, "1", null);
  assert.deepEqual(shown(), ["3", 13, false]);
});

// This fails if a price stays the confirmed one while a newer trade waits for the history read it goes on top of.
test("a trade that waits for history marks the price from before it", async (t) => {
  const s = setup();
  t.after(() => s.client.stop());
  s.client.start([[CURVE, answer(10)]]);
  void s.client.refresh();
  s.source().ready(10);
  assert.equal(chartPriceRead(CURVE)?.behindFence, undefined);
  s.source().emit("market", trade(11));
  assert.deepEqual([chartPriceRead(CURVE)?.price, chartPriceRead(CURVE)?.behindFence], ["1", true]);
  s.loads.shift()!.resolve(answer(10));
  await settle();
  s.flush();
  assert.deepEqual([chartPriceRead(CURVE)?.price, chartPriceRead(CURVE)?.behindFence], ["2", undefined]);
});

// This fails if a refusal goes unheard while the chart shows a saved page, so the kept price stays and moves on to the next candle size.
test("a pool refused behind its saved page loses its kept price", async (t) => {
  const { open, shown } = await afterQuiet(t, 90_000);
  const next = open(90_000, answer(10));
  assert.deepEqual(shown(), ["1", 10, true]);
  next.loads.shift()!.resolve({ page: null, section: { state: "unavailable", reason: "refused:unknown-pool" } });
  await settle();
  assert.equal(shown(), null);
  next.client.stop();
  open();
  assert.equal(shown(), null);
});

// This fails if the first trade of a checkpoint stays the confirmed price after a later one in it was missed.
test("a gap within the price's own checkpoint marks it until history holds the whole checkpoint", async (t) => {
  const s = setup([CURVE], undefined, null, false);
  t.after(() => s.client.stop());
  s.client.start();
  s.source().ready(10);
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(10) });
  s.loads.shift()!.resolve(answer(10));
  await settle();
  s.source().emit("market", trade(12));
  s.flush();
  const marked = () => { const read = chartPriceRead(CURVE); return read?.price == null ? null : [read.price, read.behindFence === true]; };
  assert.deepEqual(marked(), ["2", false]);
  s.source().emit("market", { ...trade(12, 9, 7), previous: "12:1:0:4" });
  assert.deepEqual(marked(), ["2", true]);
  s.loads.shift()!.resolve(answer(12));
  await settle();
  s.flush();
  assert.deepEqual(marked(), ["1", false]);
});

// This fails if older history, landing after a single change, passes the last price for a confirmed one.
test("the last price stays marked when a new candle size's history is from before it", async (t) => {
  const { next: ended, lastPrices } = await afterTrade(t, answer(10));
  assert.equal(chartPriceRead(CURVE)?.behindFence, undefined);
  ended.client.stop();
  const s = setup([CURVE], undefined, null, undefined, lastPrices);
  t.after(() => s.client.stop());
  s.client.start();
  s.loads.shift()!.resolve(answer(11));
  await settle();
  const read = chartPriceRead(CURVE);
  assert.deepEqual([read?.price, read?.provenance.checkpoint, read?.behindFence], ["2", 12, true]);
});

// This fails if a price from before a trade without one comes back once a priced trade, still waiting for history, has followed.
test("a price that a trade without one ended does not return with the next candle size", async (t) => {
  for (const heard of ["trade", "fence"]) {
    const { next: ended, lastPrices } = await afterTrade(t, answer(10));
    ended.client.stop();
    const open = () => { const s = setup([CURVE], undefined, null, undefined, lastPrices); t.after(() => s.client.stop()); s.client.start(); return s; };
    const loading = open();
    if (heard === "trade") {
      loading.source().ready(13);
      loading.source().emit("market", { ...trade(14), trade: { ...trade(14).trade, price: null } });
    } else loading.source().emit("status", { state: "live", pool_key: CURVE, checkpoint: 14, cursor: "14:0:0:0", price_missing: true, provenance: wireProvenance(14) });
    loading.source().emit("market", trade(15));
    loading.client.stop();
    const next = open();
    assert.equal(chartPriceRead(CURVE), null, heard);
    next.loads.shift()!.resolve(answer(11));
    await settle();
    assert.equal(chartPriceRead(CURVE), null, "nor does history from before it pass for the price");
    next.source().ready(15);
    next.loads.shift()!.resolve(answer(15));
    await settle();
    assert.deepEqual([chartPriceRead(CURVE)?.provenance.checkpoint, chartPriceRead(CURVE)?.behindFence], [15, undefined], "live data brings the price back");
    next.client.stop();
  }
});

// This fails if the candles of a new size, which cannot show a trade without a price, bring back the price from before it.
test("a trade without a price keeps the next candle size blank until the stream has a price", async (t) => {
  const { next, lastPrices } = await afterTrade(t, answer(12));
  next.source().ready(12);
  next.source().emit("market", { ...trade(14), trade: { ...trade(14).trade, price: null } });
  next.client.stop();
  for (const seeded of [true, false]) {
    const s = setup([CURVE], undefined, null, undefined, lastPrices);
    s.client.start(seeded ? [[CURVE, answer(14)]] : undefined);
    for (const load of s.loads.splice(0)) load.resolve(answer(14));
    await settle();
    assert.equal(chartPriceRead(CURVE), null, "no answer from the stream yet");
    s.client.stop();
  }
  const s = setup([CURVE], undefined, null, undefined, lastPrices);
  t.after(() => s.client.stop());
  s.client.start([[CURVE, answer(14)]]);
  s.source().ready(14);
  s.source().emit("market", trade(15));
  s.flush();
  assert.equal(chartPriceRead(CURVE)?.price, "2");
});

test("a price from before a trade without one does not come back with the next candle size", async (t) => {
  for (const painted of [true, false]) {
    const { next, lastPrices } = await afterTrade(t, answer(12));
    assert.equal(lastPrices.has(CURVE), true);
    next.source().ready(12);
    // The second trade waits for the next paint.
    next.source().emit("market", trade(13));
    next.source().emit("market", { ...trade(14), trade: { ...trade(14).trade, price: null } });
    if (painted) next.flush();
    assert.equal(chartPriceRead(CURVE), null);
    next.client.stop();
    assert.equal(lastPrices.has(CURVE), false, painted ? "painted" : "before the next paint");
  }
});

// This fails if Limit and DCA, which wait while the price is behind the live line, stay shut when that line is gone for good but plain reads work.
test("with the live line lost, a plain read that reaches its last fence is a current price again", async (t) => {
  const s = setup([CURVE], undefined, null, false);
  t.after(() => s.client.stop());
  s.client.start();
  s.source().ready(10);
  s.loads.shift()!.resolve(answer(10));
  await settle();
  const behind = () => { const read = chartPriceRead(CURVE); return read?.price != null && read.behindFence === true; };
  assert.equal(behind(), false);
  s.source().emit("error");
  assert.equal(behind(), true, "orders wait");
  const failed = s.client.refresh();
  s.loads.shift()!.reject(new Error("Failed to fetch"));
  await failed;
  assert.equal(behind(), true);
  s.advance(5_000);
  const read = s.client.refresh();
  s.loads.shift()!.resolve(answer(5_000));
  await read;
  s.flush();
  assert.equal(chartPriceRead(CURVE)?.price, "1");
  assert.equal(behind(), false, "and need no live line to go on");
});

// This fails if a candle size picked while the live line is gone keeps orders waiting although plain reads have caught up.
test("with the live line lost, another candle size is a current price again once its own read has caught up", async (t) => {
  const { next, lastPrices } = await afterTrade(t, answer(10));
  next.source().ready(12);
  for (const load of next.loads.splice(0)) load.resolve(answer(12));
  await settle();
  next.source().emit("error");
  assert.equal(chartPriceRead(CURVE)?.behindFence, true);
  next.client.stop();
  const s = setup([CURVE], undefined, null, false, lastPrices);
  t.after(() => s.client.stop());
  s.client.start();
  assert.equal(chartPriceRead(CURVE)?.behindFence, true, "the last price, marked");
  s.loads.shift()!.resolve(answer(5_000));
  await settle();
  s.flush();
  assert.deepEqual([chartPriceRead(CURVE)?.price, chartPriceRead(CURVE)?.behindFence], ["1", undefined]);
});

// The coin page and the trade page draw this row, and Limit and DCA work out their order from it.
// This fails if an order uses a price from before a trade without one, once the candle size changes.
test("after a trade without a price and other candle sizes, an order waits for the price of a newer trade", async (t) => {
  installTestDom();
  const [{ act, createElement: h }, { createRoot }, { CurrencyContext }, { CoinPositionProvider }, { ChartMarketCapSupply }, { useTicketMarket }, { MarketPrice }, { useChartPriceRead }] = await Promise.all([
    import("react"), import("react-dom/client"), import("#web/components/blast-ui/blocks/coin/price-currency.ts"), import("#web/components/blast-ui/blocks/coin/CoinPosition.tsx"),
    import("./chart-market-cap.ts"), import("#web/components/launchpad/trade/orders/order-store.ts"), import("#web/components/social/bonding/coin-market.tsx"), import("./chart-live-price.ts"),
  ]);
  const SUI = "0x2::sui::SUI", units = { coinType: COIN, symbol: "COIN", memeDecimals: 6, quoteDecimals: 6, quoteSymbol: "SUI", quoteMark: null };
  const currency = { currency: "usd", rate: "3", quoteUsd: "3", quoteType: SUI, quoteSymbol: "SUI", unit: "USD", pending: false, reading: false, late: false, setCurrency() {} } as const;
  let order: ReturnType<typeof useTicketMarket> = null;
  const Ticket = () => { const market = useTicketMarket(COIN); return h("output", { ref: () => { order = market; } }); };
  const Row = () => h(MarketPrice, { coinType: COIN, quoteType: SUI, units, read: useChartPriceRead(CURVE), showCurrency: false });
  const root = createRoot(document.createElement("div"));
  t.after(() => act(async () => root.unmount()));
  const uses = async () => { await act(async () => settle()); return order === null || order.late ? null : order.quotePerToken; };

  for (const ready of [true, false]) {
    const { next, lastPrices } = await afterTrade(t, answer(12));
    await act(async () => root.render(h(CurrencyContext, { value: currency }, h(ChartMarketCapSupply, { value: { atoms: "1000000000000000", decimals: 6 } }, h(CoinPositionProvider, null, h(Row), h(Ticket))))));
    assert.ok(Number(await uses()) > 0, "an order has a price before");
    await act(async () => {
      next.source().ready(12);
      next.source().emit("market", { ...trade(14), trade: { ...trade(14).trade, price: null } });
    });
    assert.equal(await uses(), null, "the trade without one ends it");
    await act(async () => next.client.stop());
    // The first new size hears of a priced trade and is left before its history is in, or hears nothing.
    for (const [index, at] of [12, 14, 14].entries()) {
      const s = setup([CURVE], undefined, null, undefined, lastPrices);
      await act(async () => {
        s.client.start(index === 1 ? [[CURVE, answer(at)]] : undefined);
        if (index === 0 && ready) { s.source().ready(14); s.source().emit("market", trade(15)); }
        else for (const load of s.loads.splice(0)) load.resolve(answer(at));
        await settle();
        s.flush();
      });
      assert.equal(await uses(), null, `candle size ${index + 1}`);
      await act(async () => s.client.stop());
    }
    const s = setup([CURVE], undefined, null, undefined, lastPrices);
    t.after(() => s.client.stop());
    await act(async () => {
      s.client.start([[CURVE, answer(14)]]);
      s.source().ready(14);
      s.source().emit("market", { ...trade(16), trade: { ...trade(16).trade, price: "3" } });
      s.flush();
      await settle();
    });
    assert.equal(await uses(), 3, "the newer trade's own price");
    await act(async () => { s.client.stop(); root.render(null); });
  }
});

// Fails if orders and share cards take a price with no live data behind it as the current one.
test("cached history at the kept price's own checkpoint does not confirm it", async (t) => {
  const lastPrices = new Map<string, KnownChartPrice>();
  const s = await returned(5_000, true, lastPrices);
  s.client.stop();
  const next = setup([CURVE], undefined, null, undefined, lastPrices);
  t.after(() => next.client.stop());
  next.advance(s.now() - next.now());
  next.client.start([[CURVE, answer(10)]]);
  assert.equal(chartPriceRead(CURVE)?.behindFence, true);
});

test("an older read after a missed trade and a hide does not confirm the last price", async (t) => {
  const { next: s } = await afterTrade(t, answer(10));
  s.source().ready(13);
  s.loads.splice(0);
  s.show(false);
  fire(s, 15_000);
  s.show(true);
  s.loads.at(-1)!.resolve(answer(11));
  await settle();
  assert.equal(chartPriceRead(CURVE)?.behindFence, true);
});

test("an older read after the tab was hidden does not confirm the last price", async (t) => {
  const { next: s } = await afterTrade(t, answer(10));
  s.show(false);
  fire(s, 15_000);
  s.loads.splice(0);
  s.show(true);
  s.loads.at(-1)!.resolve(answer(11));
  await settle();
  assert.equal(chartPriceRead(CURVE)?.behindFence, true);
});

// Fails if history that stops short of a trade the stream told of, read once the tab is back, passes the price before it for the current one.
test("a missed trade is remembered while the tab is hidden, and by the next candle size", async (t) => {
  const { next: s, lastPrices } = await afterTrade(t, answer(10));
  s.source().ready(15);
  s.show(false);
  fire(s, 15_000);
  s.loads.splice(0);
  s.show(true);
  s.loads.at(-1)!.resolve(answer(14));
  await settle();
  assert.equal(chartPriceRead(CURVE)?.behindFence, true);
  s.client.stop();
  const next = setup([CURVE], undefined, null, undefined, lastPrices);
  t.after(() => next.client.stop());
  next.client.start();
  next.loads.at(-1)!.resolve(answer(14));
  await settle();
  assert.equal(chartPriceRead(CURVE)?.behindFence, true, "the next candle size waits for it too");
  void next.client.refresh();
  next.loads.at(-1)!.resolve(answer(60));
  await settle();
  assert.equal(chartPriceRead(CURVE)?.behindFence, undefined, "history from after the return, which holds the trade, confirms the price with no stream");
});

// Fails if a cached copy of the history on screen confirms its price after the connection dropped, or if no read ever can on a quiet coin.
test("after a drop only newer history confirms the price, and polls alone bring it", async (t) => {
  const s = setup();
  t.after(() => s.client.stop());
  s.client.start([[CURVE, answer(10)]]);
  s.source().ready(10);
  assert.equal(chartPriceRead(CURVE)?.behindFence, undefined);
  s.network(false);
  assert.equal(chartPriceRead(CURVE)?.behindFence, true);
  const read = async (checkpoint: number) => { s.loads.splice(0); void s.client.refresh(); s.loads.at(-1)!.resolve(answer(checkpoint)); await settle(); return chartPriceRead(CURVE)?.behindFence; };
  assert.equal(await read(10), true, "the cached copy");
  assert.equal(await read(10), true);
  assert.equal(await read(11), true, "newer, and still from before the drop: the server's clock is 30 ms ahead");
  assert.equal(await read(30), undefined);
});

// Fails if a candle size loaded just before the connection dropped, newer than the one on screen, confirms its old price.
test("after a drop only history from after it confirms the price or its absence", async (t) => {
  for (const empty of [false, true]) {
    const read = (checkpoint: number): ChartPoolRead => empty ? { page: { ...page(), candles: [] }, section: { state: "empty", provenance: provenance(checkpoint) } } : answer(checkpoint);
    const lastPrices = new Map<string, KnownChartPrice>();
    const s = setup([CURVE], undefined, null, undefined, lastPrices);
    s.client.start([[CURVE, read(10)]]);
    s.source().ready(10);
    s.advance(12);
    s.network(false);
    s.client.stop();
    const next = setup([CURVE], undefined, null, undefined, lastPrices);
    t.after(() => next.client.stop());
    next.client.start([[CURVE, read(11)]]);
    assert.equal(chartPriceRead(CURVE)?.behindFence, true, "loaded before the drop");
    void next.client.refresh();
    next.loads.at(-1)!.resolve(read(42));
    await settle();
    assert.equal(chartPriceRead(CURVE)?.behindFence, undefined, "history from after it, with no stream");
    next.client.stop();
  }
});

// Fails if a trade that waits for the next paint shows as current after the stream said more trades are missing.
test("a trade still waiting for a frame does not clear the mark of a newer fence", async (t) => {
  const s = setup();
  t.after(() => s.client.stop());
  s.client.start([[CURVE, answer(10)]]);
  s.source().ready(10);
  s.source().emit("market", trade(11));
  s.source().emit("market", trade(12));
  s.source().ready(14);
  s.flush();
  assert.deepEqual([chartPriceRead(CURVE)?.provenance.checkpoint, chartPriceRead(CURVE)?.behindFence], [12, true]);
});

// Fails if a price ended by a trade without one never returns on polls alone, though a priced trade has followed.
test("history that holds the priced trade after one without a price brings the price back with no stream", async (t) => {
  const { next: ended, lastPrices } = await afterTrade(t, answer(10));
  ended.client.stop();
  const loading = setup([CURVE], undefined, null, undefined, lastPrices);
  loading.client.start();
  loading.source().ready(13);
  loading.source().emit("market", { ...trade(14), trade: { ...trade(14).trade, price: null } });
  loading.source().emit("market", trade(15));
  loading.client.stop();
  const next = setup([CURVE], undefined, null, undefined, lastPrices);
  t.after(() => next.client.stop());
  next.client.start();
  const read = async (checkpoint: number) => { void next.client.refresh(); next.loads.splice(0).at(-1)!.resolve(answer(checkpoint)); await settle(); return chartPriceRead(CURVE); };
  assert.equal(await read(14), null);
  assert.deepEqual([(await read(15))?.provenance.checkpoint, chartPriceRead(CURVE)?.behindFence], [15, undefined]);
});

// Fails if a price stays confirmed while the relay, with its socket open, no longer follows the pool.
test("a pool the relay lost marks its price until live data or newer history is back", async (t) => {
  const s = setup();
  t.after(() => s.client.stop());
  s.client.start([[CURVE, answer(10)]]);
  s.source().ready(10);
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(10) });
  assert.equal(chartPriceRead(CURVE)?.behindFence, undefined);
  s.source().emit("status", { state: "recovering", pool_key: CURVE });
  await settle();
  assert.deepEqual([chartPriceRead(CURVE)?.price, chartPriceRead(CURVE)?.behindFence], ["1", true]);
  s.source().ready(12);
  s.loads.at(-1)!.resolve(answer(12));
  await settle();
  assert.equal(chartPriceRead(CURVE)?.behindFence, undefined);
});

// Fails if a computer that corrects its slow clock keeps a price marked for as long as the clock was behind.
test("a corrected browser clock does not hold a price's mark", async (t) => {
  const s = setup();
  t.after(() => s.client.stop());
  s.setClock(-600_000);
  s.client.start([[CURVE, answer(10)]]);
  s.source().ready(10);
  s.setClock(600_000);
  s.network(false);
  assert.equal(chartPriceRead(CURVE)?.behindFence, true);
  void s.client.refresh();
  s.loads.at(-1)!.resolve(answer(40));
  await settle();
  assert.equal(chartPriceRead(CURVE)?.behindFence, undefined);
});

test("a live stream whose first history was refused polls for it, though the screen asked for no polls", async (t) => {
  const s = setup([CURVE], undefined, null, false);
  t.after(() => s.client.stop());
  s.client.start();
  s.source().ready(10);
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(10) });
  for (const load of s.loads.splice(0)) load.reject(new Error("refused"));
  await settle();
  const poll = s.timers.filter(({ ms }) => ms === 15_000).at(-1);
  assert.ok(poll);
  poll.run();
  assert.equal(s.loads.length, 1);
});

test("a live pool whose empty page stops short of its fence is polled until its first trade is read", async (t) => {
  const s = setup([CURVE], undefined, null, false);
  t.after(() => s.client.stop());
  s.client.start([[CURVE, { page: { ...page(), candles: [] }, section: { state: "empty", provenance: provenance(10) } }]]);
  s.source().ready(11);
  s.source().emit("hint", { type: "hello", provenance: wireProvenance(11) });
  for (const load of s.loads.splice(0)) load.reject(new Error("refused"));
  await settle();
  const poll = s.timers.filter(({ ms }) => ms === 15_000).at(-1);
  assert.ok(poll);
  poll.run();
  assert.equal(s.loads.length, 1);
});
