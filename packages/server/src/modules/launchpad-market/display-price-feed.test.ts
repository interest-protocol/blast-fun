import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { MARKET_STREAM_BUDGET, displayPriceFrameSchema, type DisplayPrice, type DisplayPriceFrame } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import { DISPLAY_PRICE_MAX_BYTES, DisplayPriceFeed, committedDisplayPrices, priceEvents } from "./display-price-feed.ts";

const fingerprint = "a".repeat(64);
const now = 1_797_679_200_000;
const hops = Object.fromEntries(Array.from({ length: 8 }, (_, index) => [`${index}`.repeat(24), Number.MAX_SAFE_INTEGER]));
const provenance = {
  network: "mainnet", deployment_fingerprint: fingerprint, checkpoint: 357_639_084,
  timestamp_ms: now - 400, observed_ms: now, lag_ms: 400,
};
/** A coin type at the 320 characters the contract allows. */
const longCoin = (index: number) => `0x${index.toString(16).padStart(64, "0")}::${"c".repeat(125)}::${"C".repeat(125)}`;
/** A price with every field at its limit, including the two blast-infra is about to add. */
const longest = (index: number) => ({
  coin_type: longCoin(index), usd_price: "9".repeat(128), as_of_ms: now,
  quote_as_of_ms: now, fresh_until_ms: now, quote_coin_type: longCoin(index),
});
/** Canonical, as blast-infra writes every coin type. */
const SUI = `0x${"2".padStart(64, "0")}::sui::SUI`;
/** One SSE event exactly as the relay writes it. */
const wire = (frame: DisplayPriceFrame) => new TextEncoder().encode(`event: prices\ndata: ${JSON.stringify(frame)}\n\n`);

function reader(t: TestContext, body: string) {
  const settings = { BLAST_INFRA_ORIGIN: "http://127.0.0.1:9", BLAST_INFRA_READ_MODE: "committed-markets", BLAST_INFRA_READ_ORIGIN: "http://127.0.0.1:9" };
  const previous = process.env;
  process.env = { ...previous, ...settings };
  t.after(() => { process.env = previous; });
  t.mock.method(globalThis, "fetch", async () => new Response(body));
  return committedDisplayPrices({ network: "mainnet", deployment: fingerprint });
}
const signal = () => new AbortController().signal;

test("today's price answer is read with its checkpoint's time", async (t) => {
  const price = { coin_type: longCoin(1), usd_price: "0.05", as_of_ms: now };
  const read = reader(t, JSON.stringify({ prices: [price], provenance }));
  assert.deepEqual(await read([price.coin_type], signal()), { checkpoint: provenance.checkpoint, checkpoint_ms: now - 400, prices: [price] });
});

test("a price carries the time and coin of its oldest link, and a mistyped one is refused", async (t) => {
  const price = { coin_type: longCoin(1), usd_price: "0.05", as_of_ms: now, quote_as_of_ms: now - 3_600_000, quote_coin_type: SUI };
  const bad = { ...price, coin_type: longCoin(2), quote_coin_type: "not a coin" };
  const read = reader(t, JSON.stringify({ prices: [price, bad], provenance }));
  assert.deepEqual((await read([price.coin_type, bad.coin_type], signal())).prices, [price]);
});

test("the longest price answer fits the cap, and one byte over the cap is refused", async (t) => {
  const prices = Array.from({ length: MARKET_STREAM_BUDGET.maxPriceCoins }, (_, index) => longest(index));
  const body = JSON.stringify({ prices, provenance: { ...provenance, hops } });
  assert.equal(longCoin(1).length, 320);
  assert.ok(body.length > 72 * 1024, "the old cap refused it");
  assert.ok(body.length <= DISPLAY_PRICE_MAX_BYTES * 0.9, `${body.length} bytes leaves a tenth spare`);
  const coins = prices.map(({ coin_type }) => coin_type);
  assert.equal((await reader(t, body)(coins, signal())).prices.length, prices.length);
  t.mock.restoreAll();
  assert.equal((await reader(t, body.padEnd(DISPLAY_PRICE_MAX_BYTES))(coins, signal())).prices.length, prices.length, "the cap itself is allowed");
  t.mock.restoreAll();
  await assert.rejects(reader(t, body.padEnd(DISPLAY_PRICE_MAX_BYTES + 1))(coins, signal()));
});

test("prices split into events within the chunk limit, each whole, in order and none lost", () => {
  const prices: DisplayPrice[] = Array.from({ length: MARKET_STREAM_BUDGET.maxPriceCoinsPerClient }, (_, index) => longest(index));
  const frame = { checkpoint: Number.MAX_SAFE_INTEGER, checkpoint_ms: now };
  assert.ok(wire({ ...frame, prices }).length > MARKET_STREAM_BUDGET.maxChunkBytes, "unsplit, the relay would drop the tab");
  const events = priceEvents(prices);
  assert.ok(events.length > 1);
  for (const part of events) {
    const bytes = wire({ ...frame, prices: part });
    assert.ok(bytes.length <= MARKET_STREAM_BUDGET.maxChunkBytes, `${bytes.length} bytes`);
    assert.equal(displayPriceFrameSchema.safeParse({ ...frame, prices: part }).success, true);
  }
  assert.deepEqual(events.flat(), prices);
  assert.equal(priceEvents(prices.slice(0, 3)).length, 1, "a normal change stays one event");
  assert.deepEqual(priceEvents([]), []);
});

test("the clock follows the newest read, stands still while reads fail, and ends with the last subscriber", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now });
  const coin = longCoin(1);
  let next: (() => Promise<DisplayPriceFrame>);
  const feed = new DisplayPriceFeed(() => next());
  const step = async (read: typeof next, ms: number) => {
    next = read;
    t.mock.timers.tick(ms);
    await new Promise(setImmediate);
  };
  const price = { coin_type: coin, usd_price: "1", as_of_ms: now };
  const frames: DisplayPriceFrame[] = [];
  assert.equal(feed.clock(), undefined);
  const subscription = feed.subscribe([coin], (frame) => frames.push(frame), () => {})!;
  await step(async () => ({ checkpoint: 10, checkpoint_ms: now, prices: [price] }), 1);
  assert.deepEqual(feed.clock(), { checkpoint: 10, checkpoint_ms: now, sent_ms: now + 1 });
  await step(async () => ({ checkpoint: 11, checkpoint_ms: now + 900, prices: [price] }), 60_000);
  assert.equal(frames.length, 1, "a quiet price sends nothing more");
  assert.equal(feed.clock()!.checkpoint_ms, now + 900, "but the clock moves");
  await step(async () => { throw new Error("down"); }, 60_000);
  assert.deepEqual(feed.clock(), { checkpoint: 11, checkpoint_ms: now + 900, sent_ms: now + 120_001 }, "the gap to `sent_ms` shows we are behind");
  subscription.stop();
  assert.equal(feed.clock(), undefined);
});

test("one refused read costs a second, and an outage is asked less and less", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  // The feed counts the time between reads on the monotonic clock.
  let clock = 0;
  t.mock.method(performance, "now", () => clock);
  let down = false;
  const reads: number[] = [];
  const feed = new DisplayPriceFeed(async () => {
    reads.push(clock / 1_000);
    if (down) throw new Error("refused");
    return { checkpoint: reads.length, prices: [] };
  });
  const run = async (seconds: number) => {
    reads.length = 0;
    for (const end = clock + seconds * 1_000; clock < end;) {
      clock += 500;
      t.mock.timers.tick(500);
      await new Promise(setImmediate);
    }
    return reads;
  };
  const subscription = feed.subscribe([longCoin(1)], () => {}, () => {})!;
  t.after(() => subscription.stop());
  await run(3);
  down = true;
  const start = clock / 1_000;
  const outage = await run(60);
  const gaps = outage.slice(1).map((at, index) => at - outage[index]!);
  assert.deepEqual(gaps, [1, 2, 4, 8, 10, 10, 10, 10], `from ${start}`);
  down = false;
  await run(20);
  down = true;
  const refused = (await run(1))[0]!;
  down = false;
  assert.equal((await run(2))[0]! - refused, 1, "the next read follows after a second again");
});

test("a price is sent again when only its oldest link changes", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now });
  const coin = longCoin(1);
  let next: (() => Promise<DisplayPriceFrame>);
  const feed = new DisplayPriceFeed(() => next());
  const step = async (prices: DisplayPrice[], checkpoint: number) => {
    next = async () => ({ checkpoint, checkpoint_ms: now, prices });
    t.mock.timers.tick(60_000);
    await new Promise(setImmediate);
  };
  const price = { coin_type: coin, usd_price: "1", as_of_ms: now, quote_as_of_ms: now - 5_000, quote_coin_type: SUI };
  const frames: DisplayPriceFrame[] = [];
  const subscription = feed.subscribe([coin], (frame) => frames.push(frame), () => {})!;
  await step([price], 10);
  await step([price], 11);
  assert.equal(frames.length, 1, "an unchanged price sends nothing more");
  await step([{ ...price, quote_as_of_ms: now - 1_000 }], 12);
  await step([{ ...price, quote_as_of_ms: now - 1_000, quote_coin_type: longCoin(3) }], 13);
  assert.deepEqual(frames.map((frame) => frame.prices[0]), [
    price,
    { ...price, quote_as_of_ms: now - 1_000 },
    { ...price, quote_as_of_ms: now - 1_000, quote_coin_type: longCoin(3) },
  ]);
  subscription.stop();
});

test("the price deadline includes its last checkpoint millisecond", async (t) => {
  const price = { coin_type: longCoin(1), usd_price: "1", as_of_ms: now - 900, quote_coin_type: SUI, fresh_until_ms: provenance.timestamp_ms };
  const stale = { ...price, coin_type: longCoin(2), fresh_until_ms: price.fresh_until_ms - 1 };
  const read = reader(t, JSON.stringify({ prices: [price, stale], provenance }));
  assert.deepEqual((await read([price.coin_type, stale.coin_type], signal())).prices, [price]);
});

test("checkpoint order covers a peg renewal, Pyth recovery with an older mark, removal and identical return", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const coin = longCoin(1);
  const peg = { coin_type: coin, usd_price: "1", as_of_ms: now, quote_coin_type: coin, fresh_until_ms: now + 120_000 };
  const renewed = { ...peg, fresh_until_ms: now + 121_000 };
  const recovered = { ...peg, usd_price: "0.999", as_of_ms: now - 100, fresh_until_ms: now + 119_900 };
  let next: DisplayPriceFrame | undefined;
  const feed = new DisplayPriceFeed(async () => {
    if (!next) throw new Error("offline");
    return next;
  });
  const frames: DisplayPriceFrame[] = [];
  const subscription = feed.subscribe([coin], (frame) => frames.push(frame), () => {})!;
  t.after(() => subscription.stop());
  const step = async (frame?: DisplayPriceFrame) => {
    next = frame;
    t.mock.timers.tick(60_000);
    await new Promise(setImmediate);
  };
  await step({ checkpoint: 10, prices: [peg] });
  await step({ checkpoint: 11, prices: [renewed] });
  await step({ checkpoint: 12, prices: [recovered] });
  await step({ checkpoint: 11, prices: [] });
  await step({ checkpoint: 13, prices: [] });
  await step({ checkpoint: 14, prices: [] });
  await step({ checkpoint: 15, prices: [recovered] });
  await step();
  await step({ checkpoint: 16, prices: [recovered] });
  assert.deepEqual(frames, [
    { checkpoint: 10, prices: [peg] },
    { checkpoint: 11, prices: [renewed] },
    { checkpoint: 12, prices: [recovered] },
    { checkpoint: 13, prices: [], removed: [coin] },
    { checkpoint: 15, prices: [recovered] },
    { checkpoint: 16, prices: [recovered] },
  ]);
});

test("a confirmed removal hides the last price without clearing its source-time baseline", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const coin = longCoin(1);
  const peg = { coin_type: coin, usd_price: "1", as_of_ms: now, quote_coin_type: coin, fresh_until_ms: now + 120_000 };
  const legacy = { coin_type: coin, usd_price: "0.999", as_of_ms: now - 100, quote_coin_type: coin };
  const pyth = { ...legacy, fresh_until_ms: now + 119_900 };
  const reads = [
    { checkpoint: 10, prices: [peg] },
    { checkpoint: 11, prices: [] },
    { checkpoint: 11, prices: [pyth] },
    { checkpoint: 12, prices: [legacy] },
    undefined,
    { checkpoint: 13, prices: [] },
    { checkpoint: 14, prices: [pyth] },
  ];
  const feed = new DisplayPriceFeed(async () => {
    const next = reads.shift();
    if (!next) throw new Error("offline");
    return next;
  });
  const frames: DisplayPriceFrame[] = [];
  const ready: (readonly string[])[] = [];
  const subscription = feed.subscribe([coin], (frame) => frames.push(frame), (coins) => ready.push(coins))!;
  t.after(() => subscription.stop());
  for (let remaining = reads.length; remaining; remaining--) {
    t.mock.timers.tick(60_000);
    await new Promise(setImmediate);
  }
  assert.deepEqual(frames, [
    { checkpoint: 10, prices: [peg] },
    { checkpoint: 11, prices: [], removed: [coin] },
    { checkpoint: 14, prices: [pyth] },
  ]);
  assert.deepEqual(ready, [[], [coin]]);
});

test("retry keeps source ordering until each coin can be sent again", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const a = { coin_type: longCoin(1), usd_price: "1", as_of_ms: now };
  const b = { ...a, coin_type: longCoin(2) };
  const older = { ...a, as_of_ms: now - 1 };
  const fallback = { ...older, fresh_until_ms: now + 120_000 };
  const reads = [
    { checkpoint: 10, prices: [a, b] },
    undefined,
    { checkpoint: 10, prices: [fallback, b] },
    { checkpoint: 11, prices: [older, b] },
    { checkpoint: 12, prices: [a, b] },
    undefined,
    { checkpoint: 13, prices: [fallback, b] },
  ];
  const feed = new DisplayPriceFeed(async () => {
    const next = reads.shift();
    if (!next) throw new Error("offline");
    return next;
  });
  const frames: DisplayPriceFrame[] = [];
  const ready: (readonly string[])[] = [];
  const subscription = feed.subscribe([a.coin_type, b.coin_type], (frame) => frames.push(frame), (coins) => ready.push(coins))!;
  t.after(() => subscription.stop());
  for (let remaining = reads.length; remaining; remaining--) {
    t.mock.timers.tick(60_000);
    await new Promise(setImmediate);
  }
  assert.deepEqual(frames, [
    { checkpoint: 10, prices: [a, b] },
    { checkpoint: 10, prices: [b] },
    { checkpoint: 12, prices: [a] },
    { checkpoint: 13, prices: [fallback, b] },
  ]);
  assert.deepEqual(ready, [[], [b.coin_type], [a.coin_type, b.coin_type], [], [a.coin_type, b.coin_type]]);
});

test("adding a coin during a read waits for a complete answer before removing it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const coins = Array.from({ length: MARKET_STREAM_BUDGET.maxPriceCoinsPerClient }, (_, index) => longCoin(index));
  const pending = Promise.withResolvers<DisplayPriceFrame>();
  let first = true;
  const feed = new DisplayPriceFeed(async () => {
    if (!first) return { checkpoint: 11, prices: [] };
    first = false;
    return pending.promise;
  });
  const frames: DisplayPriceFrame[] = [];
  const subscription = feed.subscribe([SUI], (frame) => frames.push(frame), () => {})!;
  t.after(() => subscription.stop());
  t.mock.timers.tick(1);
  subscription.update(coins);
  pending.resolve({ checkpoint: 10, prices: [] });
  await new Promise(setImmediate);
  assert.deepEqual(frames, []);
  t.mock.timers.tick(2_000);
  await new Promise(setImmediate);
  const expected = { checkpoint: 11, prices: [], removed: coins };
  assert.deepEqual(frames, [expected]);
  assert.ok(wire(expected).length <= MARKET_STREAM_BUDGET.maxChunkBytes);
  assert.deepEqual(displayPriceFrameSchema.parse(expected), expected);
});
