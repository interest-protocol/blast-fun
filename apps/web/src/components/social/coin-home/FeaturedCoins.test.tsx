import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";

import { QueryProvider } from "#web/lib/query/provider.tsx";
import { HOME_DEFAULT_WINDOW, type HomeCoin, type HomeCoinsByIds } from "@blast/core/modules/social/contracts/home.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { installLiveSocket, liveTicket } from "../../../../test/fixtures/lib/live-socket.testing.ts";
import { FeaturedCoins, HOME_FEATURED_COINS } from "./FeaturedCoins";
import { coinsByIdsQuery } from "./home-client";

const router = { bfcacheId: "test", back() {}, forward() {}, refresh() {}, hmrRefresh() {}, push() {}, replace() {}, prefetch: async () => {} };

function featured(symbol: string, coinType: string, presaleId: string | null, marketCap: string, change: number): HomeCoin {
  return {
    presale_id: presaleId, coin_type: coinType, symbol, name: symbol, icon_url: null, decimals: 9,
    lifecycle: "migrated", venue: "cetus", tradable: true, opened_ms: null, launched_ms: null, launch_id: null,
    quote: { type: "0x2::sui::SUI", symbol: "SUI", decimals: 9 }, sale: null,
    price_usd: "0.01", price_as_of_ms: 500, change_24h_bps: change, holders: 120, holders_as_of_ms: null, fdv_usd: null, spark: [],
    mobile_market: { market_cap_usd: marketCap, change_1h_bps: null },
    activity: { scope: "pool", window: "24h", from_ms: 0, to_ms: 1, participants: 0, events: 0,
      buyers: 0, sellers: 0, backers: 0, claimers: 0, bought: [], sold: [], committed: [], latest_ms: null, preview: [] },
    top_holders: { holders: [], share_bps: null }, discussion: { posts: 0 }, rank: { score: 0, why: "" },
  };
}

test("Home features only NOGAS and JOEY, opens on a random one, and leads each with its market cap", async (t) => {
  const dom = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const live = installLiveSocket();
  t.mock.method(globalThis, "fetch", async () => liveTicket());
  const [nogasSale, joeyType] = HOME_FEATURED_COINS;
  const coins = [
    featured("NOGAS", "0x34c1749c40571ae39c8253faf89aa28cb30e18cf7b2823106f327dc6ed8edf1c::nogas::NOGAS", nogasSale, "84213", 1250),
    featured("JOEY", joeyType, null, "12000", -300),
  ];
  const read: HomeCoinsByIds = { coins, missing: [], window: HOME_DEFAULT_WINDOW, clock_ms: 1000, as_of: { checkpoint: 1, timestamp_ms: 500, lag_ms: 0 }, pool_volumes: {} };

  for (const [random, first] of [[0.9, "NOGAS"], [0.1, "JOEY"]] as const) {
    const client = new QueryClient();
    client.setQueryData(coinsByIdsQuery(HOME_FEATURED_COINS, HOME_DEFAULT_WINDOW, undefined, true).queryKey, read);
    t.mock.method(Math, "random", () => random);
    const host = dom.document.createElement("div");
    dom.document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(
      <AppRouterContext value={router}><QueryProvider client={client}>
        <FeaturedCoins nowMs={1000} trading />
      </QueryProvider></AppRouterContext>,
    ));
    const slides = [...host.querySelectorAll("[data-slide-key]")];
    assert.equal(slides.length, 2);
    assert.equal(slides[0]?.querySelector("a")?.textContent, first, `Math.random ${random} opens on ${first}`);
    const nogas = slides.find((slide) => slide.textContent?.includes("NOGAS"));
    assert.match(nogas?.textContent ?? "", /\$84\.2K/);
    assert.match(nogas?.textContent ?? "", /\+12\.5%/);
    assert.ok(nogas?.querySelector('button[aria-label="Buy NOGAS"]'));
    await act(async () => root.unmount());
    host.remove();
    client.clear();
    t.mock.restoreAll();
    t.mock.method(globalThis, "fetch", async () => liveTicket());
  }
  live.restore();
});
