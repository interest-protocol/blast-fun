import assert from "node:assert/strict";
import test from "node:test";
import type { CoinPriceCurrency } from "#web/components/blast-ui/blocks/coin/price-currency.ts";
import type { KnownChartPrice } from "#web/components/launchpad/chart/chart-live-price.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
import { FIXTURE_NOW } from "../../../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CurrencyContext } = await import("#web/components/blast-ui/blocks/coin/price-currency.ts");
const { CoinPositionProvider } = await import("#web/components/blast-ui/blocks/coin/CoinPosition.tsx");
const { ChartMarketCapSupply } = await import("#web/components/launchpad/chart/chart-market-cap.ts");
const { useTicketMarket } = await import("#web/components/launchpad/trade/orders/order-store.ts");
const { MarketPrice } = await import("./coin-market.tsx");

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
