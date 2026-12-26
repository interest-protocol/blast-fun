import assert from "node:assert/strict";
import test from "node:test";

import type { ClientWithCoreApi } from "@mysten/sui/client";
import { GrpcCoreClient } from "@mysten/sui/grpc";

import type { OrderMarket } from "./order-math.ts";
import { checkOrderPrice, readPoolPrice } from "./order-price.ts";

const JOEY = "0xabc::joey::JOEY";
const SUI = "0x2::sui::SUI";
const Q64 = 2n ** 64n;
/** $10,000 at 0.001 SUI a coin: one atom of SUI per atom of the coin. */
const market: OrderMarket = {
  coinType: JOEY, symbol: "JOEY", decimals: 6, quoteType: SUI, quoteSymbol: "SUI", quoteDecimals: 9,
  poolKey: "cetus:0x9", cap: 10_000, quotePerToken: 0.001, quoteUsd: 2,
};
const pool = (first: string, second: string, sqrt: bigint, state: object = {}) => ({ type: `0x1::pool::Pool<${first}, ${second}>`, json: { current_sqrt_price: String(sqrt), liquidity: "5", is_pause: false, ...state } });
const curve = (meme_reserve: unknown) => ({ type: `0x1::launch::Launch<${JOEY}, ${SUI}>`, json: { virtual_quote: "3000", real_quote_reserve: "1000", meme_reserve, lifecycle: { "@variant": "Live" } } });
const read = (object: object, behind = 0) => ({ objects: [object, { type: "0x2::clock::Clock", json: { timestamp_ms: String(Date.now() - behind) } }] });
const node = (object: object, behind = 0) => ({ core: { getObjects: async () => read(object, behind) } }) as unknown as ClientWithCoreApi;

for (const [what, poolKey, object, price] of [
  ["a pool that lists the coin first", "cetus:0x9", pool(JOEY, SUI, 2n * Q64), 0.004],
  ["a pool that lists it second", "bluefin:0x9", pool(SUI, JOEY, 2n * Q64), 0.00025],
  ["a curve", "blast_curve:0x9", curve("1000"), 0.004],
  ["a curve whose node wraps a balance", "blast_curve:0x9", curve({ value: "1000" }), 0.004],
] as const) test(`the price now is read from ${what}`, async () => {
  assert.ok(Math.abs(await readPoolPrice(node(object), { ...market, poolKey }) / price - 1) < 1e-9);
});

test("a curve that takes another coin is priced in that coin", async () => {
  const PUMP = "0xdef::suipump::SUIPUMP";
  const object = { ...curve("1000"), type: `0x1::launch::Launch<${JOEY}, ${PUMP}>` };
  const paired = { ...market, poolKey: "blast_curve:0x9", decimals: 9, quoteType: PUMP, quoteDecimals: 6 };
  assert.ok(Math.abs(await readPoolPrice(node(object), paired) / 4_000 - 1) < 1e-9);
  await assert.rejects(readPoolPrice(node(object), { ...paired, quoteType: SUI }));
});

for (const [what, poolKey, object] of [
  ["another pair's pool", "cetus:0x9", pool(JOEY, "0x5::usdc::USDC", Q64)],
  ["a curve its coins have left", "blast_curve:0x9", curve("0")],
  ["a curve that waits for its pool", "blast_curve:0x9", { ...curve("1000"), json: { ...curve("1000").json, lifecycle: { "@variant": "MigrationReady" } } }],
  ["a paused pool", "cetus:0x9", pool(JOEY, SUI, Q64, { is_pause: true })],
  ["a pool nobody has coins in", "bluefin:0x9", pool(JOEY, SUI, Q64, { liquidity: "0" })],
  ["a pool that is gone", "cetus:0x9", new Error("not found")],
  ["a graduated curve", "blast_curve:0x9", { ...curve("1000"), json: { ...curve("1000").json, lifecycle: { "@variant": "Migrated" } } }],
  ["an object without the field", "cetus:0x9", { ...pool(JOEY, SUI, Q64), json: null }],
] as const) test(`${what} gives no price`, async () => {
  await assert.rejects(readPoolPrice(node(object), { ...market, poolKey }));
});

test("a node that answers at once but is behind gives no price", async () => {
  assert.equal(await readPoolPrice(node(pool(JOEY, SUI, Q64), 30_000), market), 0.001);
  await assert.rejects(readPoolPrice(node(pool(JOEY, SUI, Q64), 120_000), market));
});

/** What the check says with the coin's price as on the page, and SUI at `usd` in a read that is `lag` old. */
async function said(t: test.TestContext, usd: string | null, inDollars: boolean, { lag = 0, cap = 9_000, sqrt = Q64 } = {}): Promise<string | null> {
  t.mock.method(GrpcCoreClient.prototype, "getObjects", async () => read(pool(JOEY, SUI, sqrt)));
  t.mock.method(globalThis, "fetch", async (url: string) => {
    assert.ok(inDollars, "a percent signs no dollar rate, so none is read");
    const coin_type = new URL(url, "https://blast.fun").searchParams.get("coin");
    const history = { presale_id: null, coin_type, tier: "5m", from_ms: 0, points: [], price_usd: usd, price_24h_usd: null, change_24h_bps: null, day_open_usd: null, day_open_ms: null };
    return Response.json({ window: "1h", clock_ms: 1, prices: usd === null ? [] : [history], as_of: { checkpoint: 1, timestamp_ms: 1, lag_ms: lag } });
  });
  return checkOrderPrice(market, [{ cap, inDollars }]).then(() => null, (error: Error) => error.message);
}

test("a target typed in dollars is held to the dollar rate too, and one set as a percent is not", async (t) => {
  assert.equal(await said(t, "2.02", true), null);
  assert.equal(await said(t, "1.6", true), "Market cap is now $8K, not $10K. Check the order, then try again.");
  assert.equal(await said(t, "1.6", false), null);
});

test("a dollar rate that is missing or old signs nothing", async (t) => {
  assert.equal(await said(t, null, true), "Couldn’t check the price. Try again.");
  assert.equal(await said(t, "2", true, { lag: 600_000 }), "Couldn’t check the price. Try again.");
});

test("a node that never answers gives the button back", async (t) => {
  const limit = new AbortController();
  const asked = t.mock.method(AbortSignal, "timeout", () => limit.signal);
  t.mock.method(GrpcCoreClient.prototype, "getObjects", ({ signal }: { signal: AbortSignal }) =>
    new Promise((_answer, stop) => { signal.addEventListener("abort", () => stop(signal.reason as Error)); }));
  const check = checkOrderPrice(market, [{ cap: 9_000, inDollars: false }]);
  limit.abort(new Error("Too slow"));
  await assert.rejects(check, { message: "Couldn’t check the price. Try again." });
  assert.deepEqual(asked.mock.calls[0]?.arguments, [5_000]);
});

test("a dollar target the dollar rate has already carried past is not signed, however small the move", async (t) => {
  assert.equal(await said(t, "1.96", true, { cap: 9_900 }), "Market cap is now $9.8K, not $10K. Check the order, then try again.");
  assert.equal(await said(t, "1.96", false, { cap: 9_900 }), null, "one set as a percent holds in the quote coin");
});

test("a target exactly at the price has been reached, on either side", async (t) => {
  // The square root moves the price by 1.01 and by 0.99.
  for (const cap of [10_100, 9_900]) {
    const sqrt = BigInt(Math.round(Math.sqrt(cap / 10_000) * 2 ** 64));
    assert.match(await said(t, "2", false, { cap: (Number(sqrt) / 2 ** 64) ** 2 * 10_000, sqrt }) ?? "", /^Market cap is now/);
  }
});

test("a price and a dollar rate that moved against each other never read as the same cap twice", async (t) => {
  assert.equal(await said(t, "1", true, { sqrt: BigInt(Math.round(Math.SQRT2 * 2 ** 64)) }), "The price just moved. Check the order, then try again.");
});
