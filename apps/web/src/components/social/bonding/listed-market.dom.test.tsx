import assert from "node:assert/strict";
import test from "node:test";
import { indexedPoolCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { candleBucketStart } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { createTestQueryClient, settleQueries, withQueryClient } from "#web/lib/query/test-client.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

test("SUI's day comes from the trade block's own two reads, and nobody counts its holders", async (t) => {
  const { document, window } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { LegacyCoinScreen } = await import("./BondingCoinScreen.tsx");
  const sui = indexedPoolCoin("0x2::sui::SUI")!;
  const now = Date.now();
  const reads: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input), window.location.origin);
    if (!url.pathname.includes("/market/coins/") || !url.pathname.endsWith("/candles")) return Response.json({}, { status: 404 });
    const interval = url.searchParams.get("interval") as "1m" | "5m";
    reads.push(`${interval} ${url.searchParams.get("limit")}`);
    const candle = (age: number, volume_usd: string, buys: number, sells: number) => ({
      bucket_start: candleBucketStart(interval, now - age), interval, open: "1", low: "1", high: "1", close: "1",
      volume_quote: `${volume_usd}000000`, volume_meme: "500", volume_usd, buys, sells, trades: buys + sells,
    });
    return Response.json({
      provenance: { network: "mainnet", deployment_fingerprint: null, checkpoint: 41, timestamp_ms: now, observed_ms: now, lag_ms: 0 },
      interval, migration: null, candles: [candle(2 * 86_400_000, "999", 99, 99), candle(3 * 3_600_000, "100", 7, 2), candle(2 * 3_600_000, "25", 1, 3)],
    });
  });
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  client.setQueryData(["coin-all-time-high", sui.coinType], { price: "0.002", usd: 2e-9, firstUsd: null });
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  let refreshes = 0;
  const router = { refresh() { refreshes++; } };
  const render = (atoms: string | null, expiresAt = now + 86_400_000) => act(async () => root.render(withQueryClient(client,
    <AppRouterContext value={router as never}>
      <LegacyCoinScreen {...sui} legacy={false} suiCirculation={atoms ? { atoms, expiresAt } : null} chart={<div>Chart</div>} trade={null} />
    </AppRouterContext>)));
  await render("4000000000000000000");
  await act(async () => settleQueries(client));
  assert.deepEqual(reads.sort(), ["1m 62", "5m 290"], "one short page and one long one, for the header and the block together");
  assert.equal(container.querySelector("[data-cap-label]")?.textContent, "Market cap");
  assert.match(container.querySelector("[data-cap-price]")?.textContent ?? "", /^Price /);
  const facts = () => [...container.querySelectorAll("[data-header-facts] dt")].map(cell => cell.textContent);
  assert.deepEqual(facts(), ["24h volume", "Liquidity", "ATH", "Supply"]);
  const high = container.querySelector('[data-market-fact="ATH"] button');
  assert.equal(high?.textContent, "≈$8B");
  assert.match(high?.getAttribute("aria-description") ?? "", /since Blast started tracking this pool/);
  await render("0");
  assert.equal(container.querySelector('[data-market-fact="ATH"] dd')?.textContent, "—No figure");
  await render(null);
  assert.deepEqual(facts(), ["24h volume", "Liquidity", "ATH", "Supply"]);
  assert.equal(container.querySelector('[data-market-fact="ATH"] dd')?.textContent, "—No figure");
  const resume = () => act(async () => { document.dispatchEvent(new window.Event("visibilitychange")); });
  await resume();
  assert.equal(refreshes, 1, "an unavailable supply retries when the tab becomes visible");
  await render("4000000000000000000", now + 60_000);
  assert.equal(container.querySelector('[data-market-fact="ATH"] dd')?.textContent, "≈$8B");
  const clock = t.mock.method(Date, "now", () => now + 60_001);
  await resume();
  assert.equal(refreshes, 2, "month-end invalidates the displayed supply and requests the new month");
  assert.equal(container.querySelector('[data-market-fact="ATH"] dd')?.textContent, "—No figure");
  await render("4500000000000000000");
  assert.equal(container.querySelector('[data-market-fact="ATH"] dd')?.textContent, "≈$9B");
  clock.mock.restore();
  const volume = container.querySelector('[data-market-fact="24h volume"] button');
  assert.equal(volume?.textContent, "$125");
  assert.match(volume?.getAttribute("aria-label") ?? volume?.getAttribute("aria-description") ?? "", /pools Blast tracks/);
  const flow = container.querySelector("[data-coin-flow]")!;
  assert.match(flow.textContent!, /24h0\.00%Buys8—Sells5—/, "the day has the trades inside it and not the one from two days ago");
  assert.equal(flow.querySelector("[data-flow-bar] rect")?.getAttribute("width"), String(8 / 13 * 100), "nobody splits SUI's dollars, so the bar weighs trades");
});
