import assert from "node:assert/strict";
import test from "node:test";
import type { CoinPriceCurrency } from "#web/components/blast-ui/blocks/coin/price-currency.ts";
import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CurrencyContext } = await import("#web/components/blast-ui/blocks/coin/price-currency.ts");
const { CoinPositionProvider } = await import("#web/components/blast-ui/blocks/coin/CoinPosition.tsx");
const { lastTrade, useCoinOrdersLink } = await import("./coin-orders.tsx");
const { useMarketFigures } = await import("./order-store.ts");

const COIN = "0x5::coin::COIN";
const UNITS = { symbol: "COIN", memeDecimals: 6, quoteDecimals: 9, quoteSymbol: "SUI" };

function Page() {
  useCoinOrdersLink({ coinType: COIN, quoteType: "0x2::sui::SUI", capUsd: "20000", quotePerToken: "0.1", quoteUsd: "3", units: UNITS });
  return <output>{useMarketFigures(COIN)?.cap ?? "none"}</output>;
}

// This fails if an order's limit or minimum can be worked out from a dollar rate that only stands in during a drop.
test("the ticket gets no market while the dollar rate is late", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const show = (late: boolean) => act(async () => root.render(
    <CurrencyContext value={{ late } as CoinPriceCurrency}><CoinPositionProvider><Page /></CoinPositionProvider></CurrencyContext>,
  ));
  await show(false);
  assert.equal(container.querySelector("output")?.textContent, "20000");
  await show(true);
  assert.equal(container.querySelector("output")?.textContent, "none");
  await act(async () => root.unmount());
});

test("a DCA fill links its newest trade, whatever order the service lists them in", () => {
  const amount = { coin: COIN, amount: 1n };
  const trade = (txnDigest: string, txnTimestamp: number) => ({ allocatedCoin: amount, buyCoin: amount, txnDigest, txnTimestamp });
  assert.equal(lastTrade({ trades: [trade("second", 2), trade("third", 3), trade("first", 1)] }), "third");
  assert.equal(lastTrade({ trades: [] }), null);
});
