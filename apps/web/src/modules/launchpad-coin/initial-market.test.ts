import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

import { hydrate, QueryClient } from "@tanstack/react-query";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { priceQuery } from "#web/components/social/prices/price-client.ts";
const initialMarketPath = import.meta.resolve("./initial-market.ts");
const cacheHarness = globalThis as typeof globalThis & { readInitialMarketCache?: () => Promise<string> };
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/cache" && context.parentURL === initialMarketPath) {
      return {
        shortCircuit: true,
        url: "data:text/javascript,export const unstable_cache = () => () => globalThis.readInitialMarketCache()",
      };
    }
    return nextResolve(specifier, context);
  },
});
const { initialMarketDependencies, initialQuoteRate, quoteRateSeed, wantsInitialMarket } = await import("./initial-market.ts");

test("initial markup and coin navigation seed the market, while refreshes and prefetches skip it", () => {
  const coin = "/coin/0x2::example::TOKEN";
  const referer = `https://www.blast.fun${coin.replaceAll(":", "%3A")}?range=all`;
  assert.equal(wantsInitialMarket(new Headers({ referer }), coin), true);
  assert.equal(wantsInitialMarket(new Headers({ rsc: "1", referer }), coin), false);
  assert.equal(wantsInitialMarket(new Headers({ rsc: "1", referer: "https://www.blast.fun/" }), coin), true);
  assert.equal(wantsInitialMarket(new Headers({ "next-router-prefetch": "1" }), coin), false);
  assert.equal(wantsInitialMarket(new Headers({ "next-router-segment-prefetch": "/_tree" }), coin), false);
  assert.equal(wantsInitialMarket(new Headers({ "sec-purpose": "prefetch;prerender" }), coin), false);
});

// This fails if the server's rate lands under a key the coin page's rate read does not use, so the page still paints a dash first.
test("the server's quote rate seeds the coin page's own rate read", () => {
  const now = 1_800_000_000_000;
  const entry = {
    presale_id: null, coin_type: SUI_COIN_TYPE, tier: "5m", from_ms: now - 3_600_000, points: [],
    price_usd: "3.42", price_as_of_ms: now, price_24h_usd: null, change_24h_bps: null, day_open_usd: null, day_open_ms: null,
  };
  const body = { window: "1h", clock_ms: now, prices: [entry], as_of: { checkpoint: 1, timestamp_ms: now, lag_ms: 0 } };
  const seed = quoteRateSeed(SUI_COIN_TYPE, body, now);
  assert.ok(seed);
  const client = new QueryClient();
  hydrate(client, seed);
  assert.equal(client.getQueryData(priceQuery({ kind: "coin", id: SUI_COIN_TYPE, window: "1h" }).queryKey)?.price_usd, "3.42");
  assert.equal(client.getQueryState(priceQuery({ kind: "coin", id: SUI_COIN_TYPE, window: "1h" }).queryKey)?.dataUpdatedAt, now);
  // No entry, or an answer that is not a prices page, seeds nothing: the page reads the rate itself, as before.
  assert.equal(quoteRateSeed(SUI_COIN_TYPE, { ...body, prices: [] }, now), null);
  assert.equal(quoteRateSeed(SUI_COIN_TYPE, { error: "unavailable" }, now), null);
});

test("entry market reads share one timeout", async t => {
  const clock = t.mock.method(performance, "now", () => 0);
  const market = initialMarketDependencies(null, new Headers());
  clock.mock.mockImplementation(() => 1200);
  await assert.rejects(market.fetch(new URL("/v1/status", market.origin)), /Initial market read timed out/);
});

test("a hung shared cache read releases the quote fallback and later visits can retry", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const called = Promise.withResolvers<void>();
  let cacheReads = 0;
  cacheHarness.readInitialMarketCache = () => {
    cacheReads += 1;
    called.resolve();
    return new Promise(() => {});
  };
  t.after(() => { delete cacheHarness.readInitialMarketCache; });
  const result = initialQuoteRate(SUI_COIN_TYPE, new Headers());
  const concurrent = initialQuoteRate(SUI_COIN_TYPE, new Headers());
  await called.promise;
  assert.equal(cacheReads, 1);
  t.mock.timers.tick(150);
  const timedOut = await Promise.race([
    Promise.all([result, concurrent]),
    new Promise((resolve) => setImmediate(resolve, "pending")),
  ]);
  assert.deepEqual(timedOut, [null, null]);

  t.mock.timers.tick(1_050);
  await new Promise((resolve) => setImmediate(resolve));
  cacheHarness.readInitialMarketCache = async () => {
    cacheReads += 1;
    return "{}";
  };
  assert.equal(await initialQuoteRate(SUI_COIN_TYPE, new Headers()), null);
  assert.equal(cacheReads, 2);
});

// This fails if a sustained cache stall lets visits start more than two hung lookups for one path,
// makes a visit past that limit wait out the timeout instead of skipping the seed, or never recovers.
test("a sustained cache stall runs at most two lookups per path and later visits skip at once", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let cacheReads = 0;
  cacheHarness.readInitialMarketCache = () => {
    cacheReads += 1;
    return new Promise(() => {});
  };
  t.after(() => { delete cacheHarness.readInitialMarketCache; });
  const coinType = `0x${"b".repeat(64)}::stall::STALL`;
  for (let visit = 0; visit < 2; visit += 1) {
    const read = initialQuoteRate(coinType, new Headers());
    await new Promise((resolve) => setImmediate(resolve));
    t.mock.timers.tick(1_200);
    assert.equal(await read, null);
    // Let the longer shared lookup release its in-flight slot before the next visit.
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(cacheReads, 2);
  assert.equal(await initialQuoteRate(coinType, new Headers()), null);
  assert.equal(cacheReads, 2);
  // Once the hung lookups are written off, a visit may try the cache again.
  t.mock.timers.tick(30_000);
  const retry = initialQuoteRate(coinType, new Headers());
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(1_200);
  assert.equal(await retry, null);
  assert.equal(cacheReads, 3);
});
