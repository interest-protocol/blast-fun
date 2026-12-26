import assert from "node:assert/strict";
import test from "node:test";
import type { CoinPriceCurrency } from "#web/components/blast-ui/blocks/coin/price-currency.ts";
import type { KnownChartPrice } from "#web/components/launchpad/chart/chart-live-price.ts";
import type { MarketStreamListener } from "#web/components/launchpad/market-stream-hub.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { FIXTURE_NOW } from "../../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CurrencyContext } = await import("#web/components/blast-ui/blocks/coin/price-currency.ts");
const { CoinPositionProvider } = await import("#web/components/blast-ui/blocks/coin/CoinPosition.tsx");
const { ChartMarketCapSupply } = await import("#web/components/launchpad/chart/chart-market-cap.ts");
const { useTicketMarket } = await import("#web/components/launchpad/trade/orders/order-store.ts");
const { environmentManager } = await import("@tanstack/react-query");
const { MarketStreamHub } = await import("#web/components/launchpad/market-stream-hub.ts");
const { CoinPriceCurrencyProvider } = await import("#web/components/launchpad/chart/CoinPriceCurrency.tsx");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { MarketPrice } = await import("./coin-market.tsx");

const { CREATE_SUI_QUOTE_TYPE } = await import("@blast/core/web/contracts/create.ts");

// The query code was loaded before the test's page, and sets no repeat on a server.
environmentManager.setIsServer(() => false);

const COIN = "0x5::coin::COIN";
const SUI = "0x2::sui::SUI";
const UNITS = { coinType: COIN, symbol: "COIN", memeDecimals: 6, quoteDecimals: 9, quoteSymbol: "SUI", quoteMark: null };
const LIVE = { price: "100", poolKey: "cetus:0x1", cursor: null, provenance: { checkpoint: 7, timestampMs: FIXTURE_NOW } } as unknown as KnownChartPrice;

function Ticket() {
  const market = useTicketMarket(COIN);
  return <output>{market ? market.late ? "late" : "live" : "none"}</output>;
}

// The coin page and the trade page draw this row: this fails if either works out an order from a price kept while its tab was away.
test("a price kept from before the tab was away stays on screen, and an open order waits for a live one", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const currency = { currency: "usd", rate: "3", quoteUsd: "3", quoteType: SUI, quoteSymbol: "SUI", unit: "USD", pending: false, reading: false, late: false, setCurrency() {} } as CoinPriceCurrency;
  const show = (read: KnownChartPrice) => act(async () => root.render(
    <CurrencyContext value={currency}><ChartMarketCapSupply value={{ atoms: "1000000000000000", decimals: 6 }}><CoinPositionProvider>
      <MarketPrice coinType={COIN} quoteType={SUI} units={UNITS} read={read} showCurrency={false} /><Ticket />
    </CoinPositionProvider></ChartMarketCapSupply></CurrencyContext>));
  const ticket = () => container.querySelector("output")?.textContent;
  await show(LIVE);
  assert.equal(ticket(), "live");
  const figures = container.textContent!.replace("live", "");
  assert.match(figures, /\$/);
  await show({ ...LIVE, behindFence: true, quiet: true, retained: true });
  assert.equal(ticket(), "late");
  assert.ok(container.textContent!.includes(figures.match(/\$[\d.,]+[KMB]?/)![0]), "the last figure stays");
  await show(LIVE);
  assert.equal(ticket(), "live");
  await act(async () => root.unmount());
});

// Limit and DCA on the coin page and the trade page rest on this row: this fails if a lost dollar rate keeps them shut once a plain read has one.
for (const lost of ["line", "tab"]) test(`an open order waits while the dollar rate is lost with the ${lost}, through a read that fails, and goes on with the next that answers`, async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: FIXTURE_NOW });
  const original = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  Object.defineProperty(globalThis, "WebSocket", { value: class {}, configurable: true, writable: true });
  let stream: MarketStreamListener | undefined;
  t.mock.method(MarketStreamHub.prototype, "subscribe", ({ listener }: { listener: MarketStreamListener }) => {
    stream = listener;
    return { state: () => "live", ready: () => true, stop: () => undefined };
  });
  let answers = false;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    if (!answers) throw new TypeError("Failed to fetch");
    return Response.json({ window: "1h", clock_ms: Date.now(), as_of: { checkpoint: 1, timestamp_ms: Date.now(), lag_ms: 0 }, prices: [{ presale_id: null, coin_type: new URL(String(input), "http://x").searchParams.get("coin"), tier: "5m", from_ms: 0, points: [], price_usd: "3", price_as_of_ms: Date.now(), price_24h_usd: null, change_24h_bps: null, day_open_usd: null, day_open_ms: null }] });
  });
  const client = createTestQueryClient({ queries: { gcTime: Infinity } });
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    client.clear();
    if (original) Object.defineProperty(globalThis, "WebSocket", original);
    else Reflect.deleteProperty(globalThis, "WebSocket");
  });
  await act(async () => root.render(<QueryProvider client={client}><CoinPriceCurrencyProvider quoteType={CREATE_SUI_QUOTE_TYPE} quoteSymbol="SUI">
    <ChartMarketCapSupply value={{ atoms: "1000000000000000", decimals: 6 }}><CoinPositionProvider>
      <MarketPrice coinType={COIN} quoteType={CREATE_SUI_QUOTE_TYPE} units={UNITS} read={LIVE} showCurrency={false} /><Ticket />
    </CoinPositionProvider></ChartMarketCapSupply></CoinPriceCurrencyProvider></QueryProvider>));
  const ticket = () => container.querySelector("output")?.textContent;
  const now = () => Date.now();
  await act(async () => {
    stream!.state("live");
    stream!.prices?.({ checkpoint: 1, checkpoint_ms: now(), prices: [{ coin_type: CREATE_SUI_QUOTE_TYPE, usd_price: "3", as_of_ms: now(), fresh_until_ms: now() + 60_000 }] });
  });
  assert.equal(ticket(), "live");
  await act(async () => {
    if (lost === "tab") stream!.state("paused");
    stream!.state("reconnecting");
  });
  if (lost === "tab") assert.equal(ticket(), "late", "at once: the rate is from before the tab was away");
  await act(async () => {
    t.mock.timers.tick(30_000);
    stream!.prices?.({ checkpoint: 1, checkpoint_ms: now(), prices: [], lapsed: [CREATE_SUI_QUOTE_TYPE] });
  });
  assert.equal(ticket(), "late");
  await act(async () => t.mock.timers.tick(10_000));
  assert.equal(ticket(), "late", "the live line and a read are both gone");
  answers = true;
  let seconds = 40;
  for (; ticket() !== "live" && seconds < 115; seconds += 1) await act(async () => {
    t.mock.timers.tick(1_000);
    for (let turn = 0; turn < 10; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  });
  assert.equal(ticket(), "live");
  t.diagnostic(`goes on after ${seconds} s`);
});
