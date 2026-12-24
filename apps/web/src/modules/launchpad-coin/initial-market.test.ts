import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

import { hydrate, QueryClient } from "@tanstack/react-query";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { priceQuery } from "#web/components/social/prices/price-client.ts";
const initialMarketPath = import.meta.resolve("./initial-market.ts");
const cacheHarness = globalThis as typeof globalThis & { readInitialMarketCache?: (load: () => Promise<string>) => Promise<string>; marketRefresh?: () => Promise<Response> };
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "#web/modules/partner-api/v1/relay.ts" && context.parentURL === initialMarketPath) {
      return { shortCircuit: true, url: "data:text/javascript,export const backendFirstPartyRead = () => globalThis.marketRefresh()" };
    }
    if (specifier === "next/cache" && context.parentURL === initialMarketPath) {
      return {
        shortCircuit: true,
        url: "data:text/javascript,export const unstable_cache = load => () => globalThis.readInitialMarketCache(load)",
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

test("an expired chart joins the cache refresh already in flight and never replaces history with an older or invalid page", async t => {
  const market = initialMarketDependencies(null, new Headers());
  const url = new URL("/v1/pools/blast_curve/0x" + "1".repeat(64) + "/candles?interval=1m&limit=100", market.origin);
  const now = Date.now();
  const page = (checkpoint: number, age: number) => ({
    candles: [], interval: "1m", migration: null,
    provenance: { network: "mainnet", deployment_fingerprint: "a".repeat(64), checkpoint, timestamp_ms: now - age, observed_ms: now - age, lag_ms: 0 },
  });
  const expired = page(42, 60_000);
  const fresh = page(43, 500);
  let refreshes = 0;
  let reply: unknown = fresh;
  cacheHarness.marketRefresh = async () => { refreshes++; return Response.json(reply); };
  cacheHarness.readInitialMarketCache = async load => {
    void load().catch(() => undefined);
    return JSON.stringify(expired);
  };
  t.after(() => { delete cacheHarness.readInitialMarketCache; delete cacheHarness.marketRefresh; });
  const read = async () => (await market.fetch(url)).json();
  assert.deepEqual(await Promise.all([read(), read()]), [fresh, fresh]);
  assert.equal(refreshes, 1);
  for (reply of [page(41, 500), page(43, 60_000), { ...fresh, interval: "1h" }, { ...fresh, candles: null },
    { ...fresh, provenance: { ...fresh.provenance, deployment_fingerprint: "b".repeat(64) } }]) {
    assert.deepEqual(await read(), expired);
  }
  cacheHarness.marketRefresh = async () => { throw new Error("offline"); };
  assert.deepEqual(await read(), expired);
});

test("a slow cache refresh cannot hold up a usable chart and an expired one has a bounded wait", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const market = initialMarketDependencies(null, new Headers());
  const url = new URL("/v1/pools/blast_curve/0x" + "2".repeat(64) + "/trades?limit=100", market.origin);
  const now = Date.now();
  const cached = { trades: [], provenance: { network: "mainnet", deployment_fingerprint: "a".repeat(64),
    checkpoint: 42, timestamp_ms: now, observed_ms: now, lag_ms: 0 } };
  cacheHarness.marketRefresh = () => new Promise(() => {});
  cacheHarness.readInitialMarketCache = async load => {
    void load();
    return JSON.stringify(cached);
  };
  t.after(() => { delete cacheHarness.readInitialMarketCache; delete cacheHarness.marketRefresh; });
  assert.deepEqual(await (await market.fetch(url)).json(), cached);
  cached.provenance.timestamp_ms -= 60_000;
  const pending = market.fetch(url);
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(150);
  assert.deepEqual(await (await pending).json(), cached);
});

test("late visitors sharing an expired seed keep the candles even when the refresh stalls", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const clock = t.mock.method(performance, "now", () => 0);
  const late = initialMarketDependencies(null, new Headers());
  clock.mock.mockImplementation(() => 1_000);
  const joining = initialMarketDependencies(null, new Headers());
  const url = new URL("/v1/pools/blast_curve/0x" + "3".repeat(64) + "/candles?interval=1m&limit=100", late.origin);
  const then = Date.now() - 60_000;
  const cached = { candles: [], interval: "1m", migration: null, provenance: { network: "mainnet",
    deployment_fingerprint: "a".repeat(64), checkpoint: 42, timestamp_ms: then, observed_ms: then, lag_ms: 0 } };
  cacheHarness.marketRefresh = () => new Promise(() => {});
  cacheHarness.readInitialMarketCache = async load => {
    void load();
    clock.mock.mockImplementation(() => 1_100);
    return JSON.stringify(cached);
  };
  t.after(() => { delete cacheHarness.readInitialMarketCache; delete cacheHarness.marketRefresh; });
  const first = late.fetch(url);
  const other = joining.fetch(url);
  assert.deepEqual(await Promise.race([first.then(response => response.json()), new Promise(resolve => setImmediate(resolve, null))]), cached);
  t.mock.timers.tick(150);
  assert.deepEqual(await (await other).json(), cached);
});

test("activity seeds preserve an older relay's fee flag refusal without caching it as a market page", async t => {
  const calls: string[] = [];
  cacheHarness.readInitialMarketCache = async load => {
    const data = await load();
    calls.push(data);
    return data;
  };
  cacheHarness.marketRefresh = async () => Response.json({ error: { code: "invalid_parameter", message: "Invalid parameters." } }, { status: 400 });
  t.after(() => { delete cacheHarness.readInitialMarketCache; delete cacheHarness.marketRefresh; });
  const reader = initialMarketDependencies(null, new Headers());
  const path = "https://blast-infra.invalid/v1/launches/0x1234/activity?view=classified&trade_fees=true";
  const response = await reader.fetch(path);
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error.code, "invalid_parameter");
  await assert.rejects(reader.fetch(path.split("&")[0]!));
  const reasons = await reader.fetch("https://blast-infra.invalid/v1/launches/0x1234/activity?view=classified&wallet_labels=true&label_reasons=true");
  assert.equal(reasons.status, 400);
  assert.equal((await reader.fetch(path.replace("trade_fees", "volume_usd"))).status, 400);
  assert.deepEqual(calls, []);
});
