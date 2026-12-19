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
  quote_as_of_ms: now, quote_coin_type: longCoin(index),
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
