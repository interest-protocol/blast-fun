import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import type { ChartPriceRead } from "#web/components/launchpad/chart/chart-live-price.ts";
import type { MarketCapSupply } from "#web/components/launchpad/chart/chart-market-cap.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CREATE_QUOTE_TYPE } = await import("@blast/core/web/contracts/create.ts");
const { ChartMarketCapSupply } = await import("#web/components/launchpad/chart/chart-market-cap.ts");
const { CoinPriceCurrencyProvider } = await import("#web/components/launchpad/chart/CoinPriceCurrency.tsx");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { PoolCoinLinks } = await import("./PoolCoinLinks.tsx");

const COIN = {
  coinType: `0x${"a".repeat(64)}::frog::FROG`, symbol: "FROG", name: "Frog", iconUrl: null, quoteSymbol: "USDC",
  graduated: true, note: null,
};

const SUPPLY: MarketCapSupply = { atoms: "1000000000000000", decimals: 6 };
const PROVEN = { source: "blast-infra", network: "mainnet", deployment: null, checkpoint: 9, timestampMs: 1, observedAt: 1, lagMs: 0 } as const;

const READ: ChartPriceRead = { provenance: PROVEN, poolKey: "bluefin:0x1", cursor: null, price: "0.002" };
type Page = Readonly<{ read: ChartPriceRead | null; supply?: MarketCapSupply | null; quote?: Readonly<{ type: string; symbol: string }> }>;
const USDC = { type: CREATE_QUOTE_TYPE, symbol: "USDC" };

function mountLinks(t: test.TestContext) {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 404 }));
  const container = document.body.appendChild(document.createElement("div"));
  container.dataset.blastUi = "";
  const root = createRoot(container);
  const client = createTestQueryClient();
  t.after(async () => { await act(async () => root.unmount()); container.remove(); client.clear(); });
  return {
    /** The page with what it has read, its quote coin's rate included; a page without `supply` still reads it. */
    show: async ({ read, supply, quote = USDC }: Page) => {
      await act(async () => root.render(withQueryClient(client,
        <CoinPriceCurrencyProvider quoteType={quote.type} quoteSymbol={quote.symbol}>
          <ChartMarketCapSupply value={supply}>
            <PoolCoinLinks coin={{ ...COIN, quoteSymbol: quote.symbol }} units={{ memeDecimals: 6, quoteDecimals: 6 }} read={read} follow={null} />
          </ChartMarketCapSupply>
        </CoinPriceCurrencyProvider>)));
      await act(async () => settleQueries(client));
    },
    openCard: () => act(async () => container.querySelector<HTMLButtonElement>('button[aria-label^="Share card"]')!.click()),
    lead: () => /(?:Market cap|Price) [^,]+/.exec(document.querySelector('[role="dialog"] svg[role="img"]')!.getAttribute("aria-label")!)![0],
  };
}

/** On 2026-12-23 a graduated presale's card could state the pool's price from before its last trade, while the header still waited. */
test("a pool coin's share card waits with the header for its price", async (t) => {
  const { show, openCard, lead } = mountLinks(t);
  await show({ read: null, supply: SUPPLY });
  await openCard();
  assert.equal(lead(), "Market cap \u2014");
  await show({ read: READ, supply: SUPPLY });
  assert.match(lead(), /^Market cap \$2/);
});

/** On 2026-12-24 a listed coin's card opened between its price and its supply kept "Market cap \u2014" while the header went on to the figure. */
test("a pool coin's share card waits with the header for its supply", async (t) => {
  const { show, openCard, lead } = mountLinks(t);
  await show({ read: READ });
  await openCard();
  assert.equal(lead(), "Market cap \u2014");
  await show({ read: READ, supply: SUPPLY });
  assert.match(lead(), /^Market cap \$2/);
});

// This fails if a card, a picture that stays, can be shared with the price a returning tab only keeps from before.
test("a pool coin's share card waits while the page keeps a price from before the tab was away", async (t) => {
  const { show, openCard, lead } = mountLinks(t);
  await show({ read: { ...READ, behindFence: true, retained: true }, supply: SUPPLY });
  await openCard();
  assert.equal(lead(), "Market cap \u2014");
  await show({ read: READ, supply: SUPPLY });
  assert.match(lead(), /^Market cap \$2/);
});

test("without a rate the card leads with the price in the pool's own coin, as the header does", async (t) => {
  const { show, openCard, lead } = mountLinks(t);
  await show({ read: READ, supply: SUPPLY, quote: { type: `0x${"b".repeat(64)}::wal::WAL`, symbol: "WAL" } });
  await openCard();
  assert.equal(lead(), "Price 0.002\u00a0WAL");
});
