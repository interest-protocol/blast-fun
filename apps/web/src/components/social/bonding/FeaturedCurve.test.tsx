import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import type { DiscoveryMetrics, DiscoveryOpeningRound, DiscoveryRow } from "@blast/core/modules/launchpad-discovery/rows.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryClient } = await import("@tanstack/react-query");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { FeaturedCurve, MarketMetrics } = await import("./FeaturedCurve.tsx");

const NOW = 1_000_000_000;
const row: DiscoveryRow = {
  launchId: `0x${"04".repeat(32)}`, coinType: `0x${"04".repeat(31)}ff::meme::MEME`, quoteType: "0x2::sui::SUI", lifecycle: "live",
  name: "Helmet", symbol: "HELM", iconUrl: null, createdAtMs: 1, graduatedAtMs: null,
  quoteRemaining: "5000000000000", quoteDecimals: 9, progressBps: 4_000, partner: null,
};
const metrics: DiscoveryMetrics = { holders: 12, market: { fdv_usd: "42000.00" } as DiscoveryMetrics["market"] };

async function mount(t: TestContext, element: React.ReactNode) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  });
  await act(async () => root.render(<QueryProvider client={client}>{element}</QueryProvider>));
  return container;
}

// Fails if a curve whose bidders are still filling the pot shows a progress bar, a graduation line or an FDV.
test("an opening-round curve shows its round: the pot and its countdown, never progress or FDV", async (t) => {
  const round: DiscoveryOpeningRound = { potQuote: "1500000000000", endsAtMs: NOW + 63 * 60_000 };
  const opening = { ...row, lifecycle: "opening_round" } as const;
  const card = await mount(t, <FeaturedCurve featured metrics={metrics} nowMs={NOW} openingRound={round} row={opening} seed={null} />);
  const text = card.textContent ?? "";
  assert.match(text, /Opening round/);
  assert.match(text, /1,500 SUI in · Ends in 1h 3m/);
  assert.match(text, /Holders 12/);
  assert.doesNotMatch(text, /FDV|graduat/);
  assert.equal(card.querySelector("progress"), null);

  const live = await mount(t, <FeaturedCurve featured metrics={metrics} row={row} seed={null} />);
  assert.match(live.textContent ?? "", /Featured curve · 40% to graduation/);
  assert.match(live.textContent ?? "", /FDV/);

  const board = await mount(t, <MarketMetrics lifecycle="opening_round" metrics={{ ...metrics, holders: null }} />);
  assert.equal(board.textContent, "", "an opening-round card on the board shows no FDV");
});
