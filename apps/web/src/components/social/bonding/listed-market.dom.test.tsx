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
  const render = (suiCirculation: string | null) => act(async () => root.render(withQueryClient(client,
    <LegacyCoinScreen {...sui} legacy={false} suiCirculation={suiCirculation} chart={<div>Chart</div>} trade={null} />)));
  await render("4000000000000000000");
  await act(async () => settleQueries(client));
  assert.equal(new Set(reads).size, 2);
  assert.equal(container.querySelector("[data-cap-label]")?.textContent, "Market cap");
  assert.match(container.querySelector("[data-cap-price]")?.textContent ?? "", /^Price /);
  const facts = () => [...container.querySelectorAll("[data-header-facts] dt")].map(cell => cell.textContent);
  assert.deepEqual(facts(), ["24h volume", "Holders", "USD high"]);
  const high = container.querySelector('[data-market-fact="USD high"] button');
  assert.equal(high?.textContent, "$8B");
  assert.match(high?.getAttribute("aria-description") ?? "", /since Blast started tracking this pool/);
  await render(null);
  assert.deepEqual(facts(), ["24h volume", "Holders", "USD high"]);
  assert.equal(container.querySelector('[data-market-fact="USD high"] dd')?.textContent, "—No figure");
  const volume = container.querySelector('[data-market-fact="24h volume"] button');
  assert.equal(volume?.textContent, "$125");
  assert.ok(volume?.getAttribute("aria-label")?.includes(`Tracked pools over 24 hours ending at ${new Date(close).toISOString().slice(11, 16)} UTC`));
  assert.match(volume?.getAttribute("aria-label") ?? "", /8 buys and 5 sells/);
  assert.match(container.textContent ?? "", /8 buys.*24h · tracked pools.*5 sells/);
});
