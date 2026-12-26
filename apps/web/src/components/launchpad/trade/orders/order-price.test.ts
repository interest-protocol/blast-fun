import assert from "node:assert/strict";
import test from "node:test";

import type { ClientWithCoreApi } from "@mysten/sui/client";
import { GrpcCoreClient } from "@mysten/sui/grpc";

import type { OrderMarket } from "./order-math.ts";
import { checkOrderPrice, readPoolPrice } from "./order-price.ts";
import { marketNow, publishMarket } from "./order-store.ts";

const JOEY = "0xabc::joey::JOEY";
const SUI = "0x2::sui::SUI";
const USDC = "0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC";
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
  assert.ok(Math.abs((await readPoolPrice(node(object), { ...market, poolKey })).price / price - 1) < 1e-9);
});

test("a curve that takes another coin is priced in that coin", async () => {
  const PUMP = "0xdef::suipump::SUIPUMP";
  const object = { ...curve("1000"), type: `0x1::launch::Launch<${JOEY}, ${PUMP}>` };
  const paired = { ...market, poolKey: "blast_curve:0x9", decimals: 9, quoteType: PUMP, quoteDecimals: 6 };
  assert.ok(Math.abs((await readPoolPrice(node(object), paired)).price / 4_000 - 1) < 1e-9);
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

test("a node that answers at once but is behind gives no price, whatever the device's own clock says", async (t) => {
  const real = Date.now();
  let server: string | null = null;
  const asked = t.mock.method(globalThis, "fetch", async () => (server === null ? new Response(null, { status: 500 }) : new Response(server)));
  const at = (behind: number) => readPoolPrice(node(pool(JOEY, SUI, Q64), Date.now() - real + behind), market).then(({ price }) => price, () => null);
  assert.equal(await at(2_000), 0.001);
  assert.equal(asked.mock.callCount(), 0, "a device that agrees with the node asks nobody else");
  assert.equal(await at(120_000), null, "nobody can say which is right");
  server = String(real);
  assert.equal(await at(120_000), null);
  for (const wrong of [90_000, -90_000]) {
    t.mock.method(Date, "now", () => real + wrong);
    assert.equal(await at(2_000), 0.001, `a device ${wrong} ms off still places orders`);
    assert.equal(await at(120_000), null);
  }
});

/** What the check says with the coin's price as on the page, and SUI at `usd` in a read that is `lag` old. */
async function said(t: test.TestContext, usd: string | null, inDollars: boolean, { lag = 0, age = 0, cap = 9_000, sqrt = Q64 } = {}): Promise<string | null> {
  t.mock.method(GrpcCoreClient.prototype, "getObjects", async () => read(pool(JOEY, SUI, sqrt)));
  t.mock.method(globalThis, "fetch", async (url: string) => {
    assert.ok(inDollars, "a percent signs no dollar rate, so none is read");
    const coin_type = new URL(url, "https://blast.fun").searchParams.get("coin");
    const history = { presale_id: null, coin_type, tier: "5m", from_ms: 0, points: [], price_usd: usd, price_24h_usd: null, change_24h_bps: null, day_open_usd: null, day_open_ms: null, price_as_of_ms: Date.now() - age };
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
  // Astra, 26 Dec 2026: the server is up to date, and this coin's price is not. It must not reach the ticket either.
  publishMarket(JOEY, { ...market, observed: 1, quote: { coinType: SUI, symbol: "SUI", decimals: 9 } });
  assert.equal(await said(t, "1.6", true, { age: 600_000 }), "Couldn’t check the price. Try again.");
  const kept = marketNow(JOEY);
  assert.deepEqual([kept?.cap, kept?.quoteUsd], [10_000, 2]);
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

test("the pool is read after the dollar rate, so its price never ages while the rate is awaited", async (t) => {
  const order: string[] = [];
  t.mock.method(globalThis, "fetch", async () => {
    await new Promise((done) => setTimeout(done, 5));
    order.push("rate");
    return Response.json({ window: "1h", clock_ms: 1, prices: [], as_of: { checkpoint: 1, timestamp_ms: 1, lag_ms: 0 } });
  });
  t.mock.method(GrpcCoreClient.prototype, "getObjects", async () => { order.push("pool"); return read(pool(JOEY, USDC, Q64)); });
  await checkOrderPrice({ ...market, quoteType: USDC, quoteDecimals: 9, quoteUsd: 1 }, [{ cap: 9_000, inDollars: true }]);
  assert.deepEqual(order, ["rate", "pool"]);
});

test("a try that fails late leaves a newer price on the page as it is", async (t) => {
  const quote = { coinType: SUI, symbol: "SUI", decimals: 9 };
  publishMarket(JOEY, { ...market, observed: 1, quote });
  t.mock.method(GrpcCoreClient.prototype, "getObjects", async () => {
    publishMarket(JOEY, { ...market, observed: 2, cap: 30_000, quotePerToken: 0.003, quote });
    return read(pool(JOEY, SUI, 2n * Q64));
  });
  await assert.rejects(checkOrderPrice(market, [{ cap: 9_000, inDollars: false }]), /Market cap is now/);
  assert.deepEqual([marketNow(JOEY)?.cap, marketNow(JOEY)?.quotePerToken], [30_000, 0.003]);
});
