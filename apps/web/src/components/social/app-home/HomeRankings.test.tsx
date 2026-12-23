import assert from "node:assert/strict";
import test from "node:test";

import { HOME_PAGE_DEFAULT, type HomeCoinsPage } from "@blast/core/modules/social/contracts/home.ts";
import type { AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";

import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { HomeStrip } = await import("./HomeRankings.tsx");
const { trendingPageOptions } = await import("./use-trending-page.ts");

const NOW = 1_764_800_000_000;
const router = { push: () => undefined, replace: () => undefined, prefetch: () => undefined } as unknown as AppRouterInstance;

test("a Top 10 card shows the day's move its order comes from, and none for a coin nobody traded", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({}, { status: 503 }));
  const coin = (symbol: string, change: number, trades: number, from?: number) => ({
    coin_type: `0x${symbol.length}::c::${symbol}`, presale_id: null, launch_id: null, symbol, name: symbol, decimals: 9, icon_url: null,
    venue: "cetus", lifecycle: "migrated", curve: null, sale: null, quote: { type: "0x2::sui::SUI", symbol: "SUI", decimals: 9 },
    price_usd: "0.001", price_as_of_ms: NOW, change_24h_bps: change, change_24h_from_ms: from, holders: null, holders_as_of_ms: null, launched_ms: null, spark: [],
    dex_volume: { usd: "1100.00", usd_complete: true }, dex_swaps: { scope: "cetus_bluefin", count: trades, market_checkpoint: 1, to_ms: NOW },
    activity: { scope: "pool", window: "24h", from_ms: NOW - 86_400_000, to_ms: NOW, latest_ms: null, events: 0, buyers: 0, sellers: 0, backers: 0, claimers: 0, bought: [], sold: [], committed: [] },
  });
  const queries = createTestQueryClient({ queries: { gcTime: 60_000 } });
  queries.setQueryData(trendingPageOptions("24h", "trending", HOME_PAGE_DEFAULT).queryKey, {
    coins: [coin("BLUB", 160, 141), coin("QUIET", -240, 0), coin("HIPPO", 150, 9, NOW - 3 * 3_600_000)], total: 3, page: 1, pages: 1, next_cursor: null,
    clock_ms: NOW, window: "24h", as_of: { checkpoint: 1, timestamp_ms: NOW, lag_ms: 0 },
  } as unknown as HomeCoinsPage);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    queries.clear();
  });
  await act(async () => root.render(withQueryClient(queries,
    <AppRouterContext value={router}><HomeStrip live={false} nowMs={NOW} trading={false} /></AppRouterContext>)));
  const card = (rank: number) => container.querySelector(`[data-rank="${rank}"]`);
  assert.equal(card(1)?.querySelector(".k-delta")?.textContent, "+1.6%");
  assert.match(card(1)?.textContent ?? "", /141 trades/);
  assert.ok(card(2), "the quiet coin keeps its place");
  assert.equal(card(2)?.querySelector(".k-delta"), null, "its dollar price only followed SUI");
  assert.match(card(3)?.querySelector(".k-delta")?.textContent ?? "", /\+1\.5%.*3h/, "a coin recorded for three hours does not claim a day");
});
