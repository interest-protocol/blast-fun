import assert from "node:assert/strict";
import test from "node:test";

import type { ClientWithCoreApi } from "@mysten/sui/client";
import { GrpcCoreClient } from "@mysten/sui/grpc";

import type { OrderMarket } from "./order-math.ts";
import { checkOrderPrice, readPoolPrice } from "./order-price.ts";
import { marketNow, publishMarket } from "./order-store.ts";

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
  assert.ok(Math.abs((await readPoolPrice(node(object), { ...market, poolKey }, Date.now)) / price - 1) < 1e-9);
});

test("a curve that takes another coin is priced in that coin", async () => {
  const PUMP = "0xdef::suipump::SUIPUMP";
  const object = { ...curve("1000"), type: `0x1::launch::Launch<${JOEY}, ${PUMP}>` };
  const paired = { ...market, poolKey: "blast_curve:0x9", decimals: 9, quoteType: PUMP, quoteDecimals: 6 };
  assert.ok(Math.abs((await readPoolPrice(node(object), paired, Date.now)) / 4_000 - 1) < 1e-9);
  await assert.rejects(readPoolPrice(node(object), { ...paired, quoteType: SUI }, Date.now));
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
  await assert.rejects(readPoolPrice(node(object), { ...market, poolKey }, Date.now));
});

test.afterEach(() => publishMarket(JOEY, null));

const quote = { coinType: SUI, symbol: "SUI", decimals: 9 };
const page = (over: Partial<OrderMarket> = {}) => publishMarket(JOEY, { ...market, ...over, observed: 1, quote });

type Chain = Readonly<{ /** The dollar rate our API gives; null for none. */ usd?: string | null; lag?: number; age?: number; sqrt?: bigint; behind?: number; server?: () => number; /** What happens on the page while the pool is read. */ meanwhile?: () => void }>;

/** Sui, our API and our server's clock as they answer; returns the order they were asked in. */
function chain(t: test.TestContext, { usd = "2", lag = 0, age = 0, sqrt = Q64, behind = 0, server = Date.now, meanwhile }: Chain = {}): string[] {
  const asked: string[] = [];
  const real = Date.now();
  t.mock.method(GrpcCoreClient.prototype, "getObjects", async () => { asked.push("pool"); meanwhile?.(); return { objects: [pool(JOEY, SUI, sqrt), { type: "0x2::clock::Clock", json: { timestamp_ms: String(real - behind) } }] }; });
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url.includes("/market/clock")) { asked.push("time"); return new Response(String(server())); }
    await new Promise((done) => setTimeout(done, 5));
    asked.push("rate");
    const coin_type = new URL(url, "https://blast.fun").searchParams.get("coin");
    const history = { presale_id: null, coin_type, tier: "5m", from_ms: 0, points: [], price_usd: usd, price_24h_usd: null, change_24h_bps: null, day_open_usd: null, day_open_ms: null, price_as_of_ms: real - age };
    return Response.json({ window: "1h", clock_ms: 1, prices: usd === null ? [] : [history], as_of: { checkpoint: 1, timestamp_ms: 1, lag_ms: lag } });
  });
  return asked;
}

/** What the ticket is told, for one target; null when the order goes on. */
const said = (cap: number, inDollars: boolean, at: OrderMarket = market) => checkOrderPrice(at, [{ cap, inDollars }]).then(() => null, (error: Error) => error.message);
const shown = () => [marketNow(JOEY)?.cap, marketNow(JOEY)?.quotePerToken, marketNow(JOEY)?.quoteUsd];

/** A page that has shown its figures for ten minutes. */
function oldPage(t: test.TestContext) {
  publishMarket(JOEY, null);
  const real = Date.now;
  const clock = t.mock.method(Date, "now", () => real() - 600_000);
  page();
  clock.mock.restore();
}

const FAILED = "Couldn’t check the price. Try again.";
const NO_RATE = "No fresh dollar price for SUI. Set a percent instead.";

test("a target typed in dollars is held to the dollar rate too, and one set as a percent is not", async (t) => {
  oldPage(t);
  chain(t, { usd: "2.02" });
  assert.equal(await said(9_000, true), null);
  chain(t, { usd: "1.6" });
  assert.equal(await said(9_000, false), null);
  assert.equal(await said(9_000, true), "Market cap is now $8K, not $10K. Check the order, then try again.");
});

test("a dollar rate that is missing or old signs nothing, never reaches the ticket, and leaves a percent alone", async (t) => {
  oldPage(t);
  for (const [rate, words] of [[{ usd: null }, NO_RATE], [{ usd: "1.6", age: 600_000 }, NO_RATE], [{ usd: "1.6", age: -600_000 }, NO_RATE], [{ lag: 600_000 }, FAILED]] as const) {
    chain(t, rate);
    assert.equal(await said(9_000, true), words);
    assert.equal(await said(9_000, false), null);
  }
  assert.deepEqual(shown(), [10_000, 0.001, 2]);
});

// Astra, 26 Dec 2026: USDC at $0.95 with no price in the answer counted as $1.
test("a dollar coin without a price is not taken for a dollar", async (t) => {
  chain(t, { usd: null });
  assert.equal(await said(9_000, true, { ...market, quoteSymbol: "USDC", quoteUsd: 1 }), "No fresh dollar price for USDC. Set a percent instead.");
});

// Astra, 26 Dec 2026: SUI at $2, our rate $1.80 from 90 seconds ago, and the page has had $2.10 since.
test("an older dollar rate never replaces the page's newer one", async (t) => {
  publishMarket(JOEY, null);
  page({ quoteUsd: 2.1, cap: 10_500 });
  chain(t, { usd: "1.8", age: 90_000 });
  assert.equal(await said(9_000, true, { ...market, quoteUsd: 2.1, cap: 10_500 }), FAILED, "the page had its rate since");
  assert.equal(await said(9_000, true), "Market cap is now $10.5K, not $10K. Check the order, then try again.", "one pressed at the rate before is told the page's");
  assert.deepEqual(shown(), [10_500, 0.001, 2.1]);
});

test("a dollar target the newer rate has carried past is not signed, and the ticket shows why", async (t) => {
  oldPage(t);
  chain(t, { usd: "1.96" });
  assert.equal(await said(9_900, false), null, "one set as a percent holds in the quote coin");
  assert.equal(await said(9_900, true), "Market cap is now $9.8K, not $10K. Check the order, then try again.");
  assert.deepEqual(shown(), [9_800, 0.001, 1.96]);
  assert.equal(await said(9_700, true, { ...market, cap: 9_800, quoteUsd: 1.96 }), null, "so a target under it goes through");
});

test("a target exactly at the price has been reached, on either side", async (t) => {
  for (const cap of [10_100, 9_900]) {
    const sqrt = BigInt(Math.round(Math.sqrt(cap / 10_000) * 2 ** 64));
    chain(t, { sqrt });
    assert.match(await said((Number(sqrt) / 2 ** 64) ** 2 * 10_000, false) ?? "", /^Market cap is now/);
  }
});

test("a price and a dollar rate that moved against each other never read as the same cap twice", async (t) => {
  oldPage(t);
  chain(t, { usd: "1", sqrt: BigInt(Math.round(Math.SQRT2 * 2 ** 64)) });
  assert.equal(await said(9_000, true), "The price just moved. Check the order, then try again.");
});

test("the pool is read last, so its price never ages while the dollar rate or the time is awaited", async (t) => {
  const asked = chain(t);
  assert.equal(await said(9_000, true), null);
  assert.deepEqual(asked, ["time", "rate", "pool"]);
});

test("a node that is behind signs nothing, whatever the device's own clock says", async (t) => {
  const real = Date.now;
  const server = () => real();
  for (const off of [0, 90_000, -90_000]) {
    t.mock.method(Date, "now", () => real() + off);
    for (const [behind, words] of [[2_000, null], [100_000, FAILED]] as const) {
      chain(t, { server, behind: behind + off });
      assert.equal(await said(9_000, false), words, `device ${off} ms off, node ${behind} ms behind`);
    }
  }
});

test("without the server's time nothing is signed", async (t) => {
  chain(t, { server: () => Number.NaN });
  assert.equal(await said(9_000, false), FAILED);
});

test("a node that never answers gives the button back", async (t) => {
  chain(t);
  const limit = new AbortController();
  const asked = t.mock.method(AbortSignal, "timeout", () => limit.signal);
  t.mock.method(GrpcCoreClient.prototype, "getObjects", ({ signal }: { signal: AbortSignal }) =>
    new Promise((_answer, stop) => { signal.addEventListener("abort", () => stop(signal.reason as Error)); setTimeout(() => limit.abort(new Error("Too slow"))); }));
  assert.equal(await said(9_000, false), FAILED);
  assert.ok(asked.mock.calls.every(({ arguments: [ms] }) => ms === 5_000));
});

test("a try that fails late leaves a newer price on the page as it is", async (t) => {
  page();
  chain(t);
  t.mock.method(GrpcCoreClient.prototype, "getObjects", async () => {
    page({ cap: 30_000, quotePerToken: 0.003 });
    return read(pool(JOEY, SUI, 2n * Q64));
  });
  assert.match(await said(9_000, false) ?? "", /^Market cap is now \$30K, not \$10K/, "and names that one");
  assert.deepEqual(shown(), [30_000, 0.003, 2]);
});

test("once the page says Sui's price itself, its next price is its own again, also when that is the one it had before", async (t) => {
  page();
  chain(t, { sqrt: 2n * Q64 });
  await said(9_000, false);
  const [cap, quotePerToken] = shown();
  assert.notEqual(quotePerToken, market.quotePerToken);
  page();
  assert.deepEqual(shown(), [cap, quotePerToken, 2], "while the page still says its old price, Sui's stands in");
  page({ cap: cap!, quotePerToken: quotePerToken! });
  page();
  assert.deepEqual(shown(), [market.cap, market.quotePerToken, 2]);
});

// Astra, 26 Dec 2026: the check passed at the rate of the press, and the page's own had just carried the cap past the stop.
test("a dollar target the page's rate passes during the check is not signed", async (t) => {
  oldPage(t);
  chain(t, { meanwhile: () => page({ quoteUsd: 1.996, cap: 9_980 }) });
  assert.match(await said(9_990, true) ?? "", /^Market cap is now \$9.98K, not \$10K/);
  oldPage(t);
  assert.equal(await said(9_990, false), null, "a percent holds in the quote coin");
  oldPage(t);
  assert.equal(await said(9_900, true), null, "and a tick that passes no target stops nothing");
});

test("a server's answer that was long on its way hides no late node and makes no dollar rate newer", async (t) => {
  let elapsed = 0;
  t.mock.method(performance, "now", () => elapsed);
  // The server wrote its time at once; the answer took 4.5 seconds to arrive.
  const sent = Date.now();
  t.mock.method(Date, "now", () => sent);
  const server = () => { elapsed += 4_500; return sent; };
  publishMarket(JOEY, null);
  page();
  chain(t, { server, behind: 14_000 });
  assert.equal(await said(9_000, false), FAILED);
  chain(t, { usd: "1.8", age: -4_000 });
  assert.equal(await said(9_000, true), FAILED);
  assert.deepEqual(shown(), [10_000, 0.001, 2], "a rate from the future counts as made now, not later");
});

test("the message names the cap the ticket shows, also when the page's dollar rate moved meanwhile", async (t) => {
  page();
  chain(t, { sqrt: BigInt(Math.round(Math.sqrt(1.1) * 2 ** 64)), meanwhile: () => page({ quoteUsd: 2.1, cap: 10_500 }) });
  assert.equal(await said(9_000, false), "Market cap is now $11.6K, not $10K. Check the order, then try again.");
  assert.equal(Math.round(shown()[0]!), 11_550);
});
