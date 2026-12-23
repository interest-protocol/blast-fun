import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import type { ChartPriceRead } from "#web/components/launchpad/chart/chart-live-price.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CREATE_QUOTE_TYPE } = await import("@blast/core/web/contracts/create.ts");
const { ChartMarketCapSupply } = await import("#web/components/launchpad/chart/chart-market-cap.ts");
const { CoinPriceCurrencyProvider } = await import("#web/components/launchpad/chart/CoinPriceCurrency.tsx");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { PoolCoinLinks } = await import("./PoolCoinLinks.tsx");

const COIN = {
  coinType: `0x${"a".repeat(64)}::frog::FROG`, symbol: "FROG", name: "Frog", iconUrl: null, quoteSymbol: "USDC",
  graduated: true, note: null, url: "https://blast.fun/c/frog",
};

const PROVEN = { source: "blast-infra", network: "mainnet", deployment: null, checkpoint: 9, timestampMs: 1, observedAt: 1, lagMs: 0 } as const;

/** On 2026-12-23 a graduated presale's card could state the pool's price from before its last trade, while the header still waited. */
test("a pool coin's share card waits with the header for its price", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 404 }));
  const container = document.body.appendChild(document.createElement("div"));
  container.dataset.blastUi = "";
  const root = createRoot(container);
  const client = createTestQueryClient();
  t.after(async () => { await act(async () => root.unmount()); container.remove(); client.clear(); });
  const show = (read: ChartPriceRead | null) => act(async () => root.render(<QueryProvider client={client}>
    <CoinPriceCurrencyProvider quoteType={CREATE_QUOTE_TYPE} quoteSymbol="USDC">
      <ChartMarketCapSupply value={{ atoms: "1000000000000000", decimals: 6 }}>
        <PoolCoinLinks coin={COIN} units={{ memeDecimals: 6, quoteDecimals: 6 }} read={read} priced follow={null} />
      </ChartMarketCapSupply>
    </CoinPriceCurrencyProvider>
  </QueryProvider>));
  const cap = () => /Market cap ([^,]+)/.exec(document.querySelector('[role="dialog"] svg[role="img"]')!.getAttribute("aria-label")!)![1];
  await show(null);
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label^="Share card"]')!.click());
  assert.equal(cap(), "\u2014");
  await show({ provenance: PROVEN, poolKey: "bluefin:0x1", cursor: null, price: "0.002" });
  assert.match(cap()!, /^\$2/);
});
