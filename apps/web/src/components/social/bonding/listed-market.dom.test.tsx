import assert from "node:assert/strict";
import test from "node:test";
import { indexedPoolCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { candleBucketStart } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { createTestQueryClient, settleQueries, withQueryClient } from "#web/lib/query/test-client.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

test("SUI shows only its two listed pools' completed day, with trade counts and a disclosed cutoff", async (t) => {
  const { document, window } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { LegacyCoinScreen } = await import("./BondingCoinScreen.tsx");
  const sui = indexedPoolCoin("0x2::sui::SUI")!;
  const now = Date.now();
  const close = candleBucketStart("5m", now);
  const reads: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input), window.location.origin);
    if (!url.pathname.endsWith("/candles")) return Response.json({}, { status: 404 });
    reads.push(url.pathname);
    const cetus = url.pathname.includes("/cetus/");
    const candle = (bucket_start: number, volume_usd: string) => ({
      bucket_start, interval: "5m", open: "1", low: "1", high: "1", close: "1",
      volume_quote: "1000", volume_meme: "500", volume_usd,
      buys: cetus ? 7 : 1, sells: cetus ? 2 : 3, trades: cetus ? 9 : 4,
    });
    return Response.json({
      provenance: { network: "mainnet", deployment_fingerprint: null, checkpoint: 41, timestamp_ms: now, observed_ms: now, lag_ms: 0 },
      interval: "5m", migration: null, candles: [candle(close - 86_400_000, cetus ? "100" : "25"), candle(close, "999")],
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
  assert.equal(new Set(reads).size, 2);
  assert.equal(container.querySelector("[data-cap-label]")?.textContent, "Market cap");
  assert.match(container.querySelector("[data-cap-price]")?.textContent ?? "", /^Price /);
  const facts = () => [...container.querySelectorAll("[data-header-facts] dt")].map(cell => cell.textContent);
  assert.deepEqual(facts(), ["24h volume", "Holders", "USD high"]);
  const high = container.querySelector('[data-market-fact="USD high"] button');
  assert.equal(high?.textContent, "≈$8B");
  assert.match(high?.getAttribute("aria-description") ?? "", /since Blast started tracking this pool/);
  await render("0");
  assert.equal(container.querySelector('[data-market-fact="USD high"] dd')?.textContent, "—No figure");
  await render(null);
  assert.deepEqual(facts(), ["24h volume", "Holders", "USD high"]);
  assert.equal(container.querySelector('[data-market-fact="USD high"] dd')?.textContent, "—No figure");
  const resume = () => act(async () => { document.dispatchEvent(new window.Event("visibilitychange")); });
  await resume();
  assert.equal(refreshes, 0, "the page has only just asked");
  let clock = t.mock.method(Date, "now", () => now + 120_000);
  await resume();
  assert.equal(refreshes, 1, "an unavailable supply retries when the tab becomes visible");
  await resume();
  assert.equal(refreshes, 1, "once a minute, however often the tab comes back");
  clock.mock.restore();
  await render("4000000000000000000", now + 150_000);
  assert.equal(container.querySelector('[data-market-fact="USD high"] dd')?.textContent, "≈$8B");
  clock = t.mock.method(Date, "now", () => now + 150_001);
  await resume();
  assert.equal(refreshes, 1, "the month's end is no reason to ask twice within a minute");
  assert.equal(container.querySelector('[data-market-fact="USD high"] dd')?.textContent, "—No figure", "last month's figure goes at once");
  clock.mock.restore();
  clock = t.mock.method(Date, "now", () => now + 180_001);
  await resume();
  assert.equal(refreshes, 2, "month-end invalidates the displayed supply and requests the new month");
  assert.equal(container.querySelector('[data-market-fact="USD high"] dd')?.textContent, "—No figure");
  await render("4500000000000000000");
  assert.equal(container.querySelector('[data-market-fact="USD high"] dd')?.textContent, "≈$9B");
  clock.mock.restore();
  const volume = container.querySelector('[data-market-fact="24h volume"] button');
  assert.equal(volume?.textContent, "$125");
  assert.ok(volume?.getAttribute("aria-label")?.includes(`Tracked pools over 24 hours ending at ${new Date(close).toISOString().slice(11, 16)} UTC`));
  assert.match(volume?.getAttribute("aria-label") ?? "", /8 buys and 5 sells/);
  assert.match(container.textContent ?? "", /8 buys.*24h · tracked pools.*5 sells/);
});
