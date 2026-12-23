import assert from "node:assert/strict";
import test from "node:test";
import type { ReactNode } from "react";
import type { CoinPriceCurrency } from "#web/components/blast-ui/blocks/coin/price-currency.ts";
import { installTestDom, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CurrencyContext } = await import("#web/components/blast-ui/blocks/coin/price-currency.ts");
const { CoinPositionProvider } = await import("#web/components/blast-ui/blocks/coin/CoinPosition.tsx");
const { useCoinOrdersLink, useFillNotices } = await import("./coin-orders.tsx");
const { useMarketFigures } = await import("./order-store.ts");
const { ToastRoute } = await import("#web/components/blast-ui/Toasts.tsx");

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

test("a DCA part links its newest trade, and the last part is said although the order left the open list", async (t) => {
  const amount = { coin: COIN, amount: 1n };
  const trade = (at: number) => ({ allocatedCoin: amount, buyCoin: amount, txnDigest: String(at).repeat(44), txnTimestamp: at });
  const dca = (tradesRemaining: number, trades: number[]) => ({
    objectId: "0xdca", trades: trades.map(trade), failed: [],
    overview: { created: { timestamp: 0, txnDigest: "" }, allocatedCoin: amount, buyCoin: amount, totalSpent: 0n, intervalMs: 1, totalTrades: 4, tradesRemaining },
  });
  // The wire has no bigint; this path reads none of them.
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    assert.match(String(input), /dca\/past$/);
    return new Response(JSON.stringify([dca(0, [4, 1, 3, 2])], (_, value: unknown) => typeof value === "bigint" ? `${value}n` : value));
  });
  const toasts: unknown[] = [];
  const show = (title: ReactNode, options?: { href?: string }) => { toasts.push([title, options?.href]); };
  function Notices({ orders }: Readonly<{ orders: Parameters<typeof useFillNotices>[0] }>) {
    useFillNotices(orders, "0xa", COIN, UNITS);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const read = (...open: ReturnType<typeof dca>[]) => act(async () => root.render(<ToastRoute show={show}><Notices orders={{ limit: [], dca: open }} /></ToastRoute>));
  await read(dca(3, [1]));
  assert.deepEqual(toasts, [], "nothing to say about what was already done");
  await read(dca(1, [2, 3, 1]));
  await read();
  await waitFor(() => toasts.length === 2 || null, "the last part");
  const url = (at: number) => `https://suiscan.xyz/mainnet/tx/${String(at).repeat(44)}`;
  assert.deepEqual(toasts, [["DCA sell 3 of 4 done", url(3)], ["DCA sell 4 of 4 done", url(4)]]);
  await act(async () => root.unmount());
});
