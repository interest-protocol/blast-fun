import assert from "node:assert/strict";
import test from "node:test";

import { hydrate, QueryClient } from "@tanstack/react-query";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { priceQuery } from "#web/components/social/prices/price-client.ts";
import { initialMarketDependencies, quoteRateSeed, wantsInitialMarket } from "./initial-market.ts";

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

test("a wider server read cannot start a second entry timeout", async t => {
  const clock = t.mock.method(performance, "now", () => 0);
  const market = initialMarketDependencies(null, new Headers());
  clock.mock.mockImplementation(() => 1200);
  await assert.rejects(market.fetch(new URL("/v1/status", market.origin)), /Initial market read timed out/);
});
