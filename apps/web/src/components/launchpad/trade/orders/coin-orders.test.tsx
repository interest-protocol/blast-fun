import assert from "node:assert/strict";
import test from "node:test";
import type { ShowToast } from "#web/components/blast-ui/Toasts.tsx";
import type { CoinPriceCurrency } from "#web/components/blast-ui/blocks/coin/price-currency.ts";
import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CurrencyContext } = await import("#web/components/blast-ui/blocks/coin/price-currency.ts");
const { CoinPositionProvider } = await import("#web/components/blast-ui/blocks/coin/CoinPosition.tsx");
const { useCoinOrdersLink, useFillNotices } = await import("./coin-orders.tsx");
const { useMarketFigures, useTicketMarket } = await import("./order-store.ts");
const { ToastRoute } = await import("#web/components/blast-ui/Toasts.tsx");

const COIN = "0x5::coin::COIN";
const UNITS = { symbol: "COIN", memeDecimals: 6, quoteDecimals: 9, quoteSymbol: "SUI" };

function Page({ behind }: Readonly<{ behind?: boolean }>) {
  useCoinOrdersLink({ coinType: COIN, poolKey: "cetus:0x9", quoteType: "0x2::sui::SUI", capUsd: "20000", quotePerToken: "0.1", quoteUsd: "3", units: UNITS, behind });
  const ticket = useTicketMarket(COIN);
  return <output>{`${useMarketFigures(COIN)?.cap ?? "none"}, ticket ${ticket?.cap ?? "none"}${ticket?.late ? " late" : ""}`}</output>;
}

// This fails if an order can be worked out from a price that live data has not confirmed, as after a drop or a return.
test("while the price is behind the stream, an open ticket waits for a live one", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const show = (behind: boolean) => act(async () => root.render(<CoinPositionProvider><Page behind={behind} /></CoinPositionProvider>));
  const said = () => container.querySelector("output")?.textContent;
  await show(false);
  assert.equal(said(), "20000, ticket 20000");
  await show(true);
  assert.equal(said(), "none, ticket 20000 late");
  await show(false);
  assert.equal(said(), "20000, ticket 20000");
  await act(async () => root.unmount());
});

// This fails if an order's limit or minimum can be worked out from a dollar rate that only stands in during a drop.
test("while the dollar rate is late the page has no figures, and an open ticket's are marked late", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const show = (late: boolean) => act(async () => root.render(
    <CurrencyContext value={{ late } as CoinPriceCurrency}><CoinPositionProvider><Page /></CoinPositionProvider></CurrencyContext>,
  ));
  const said = () => container.querySelector("output")?.textContent;
  await show(true);
  assert.equal(said(), "none, ticket none", "a page that opens late never had figures");
  await show(false);
  assert.equal(said(), "20000, ticket 20000");
  await show(true);
  assert.equal(said(), "none, ticket 20000 late");
  await show(false);
  assert.equal(said(), "20000, ticket 20000", "the same figures count again once the rate is back");
  await act(async () => root.unmount());
});

test("a DCA part links its newest trade, and the last part is said although the order left the open list", async (t) => {
  const amount = { coin: COIN, amount: 1n };
  const trade = (at: number) => ({ allocatedCoin: amount, buyCoin: amount, txnDigest: String(at).repeat(44), txnTimestamp: at });
  const dca = (tradesRemaining: number, trades: number[], objectId = "0xdca") => ({
    objectId, trades: trades.map(trade), failed: [],
    overview: { created: { timestamp: 0, txnDigest: "" }, allocatedCoin: amount, buyCoin: amount, totalSpent: 0n, intervalMs: 1, totalTrades: 4, tradesRemaining },
  });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let reads = 0;
  const late = Promise.withResolvers<void>();
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    assert.match(String(input), /dca\/past$/);
    reads += 1;
    if (reads === 3) await late.promise;
    return new Response(JSON.stringify([reads === 1 ? dca(0, [5], "0xother") : dca(0, [4, 1, 3, 2])], (_, value: unknown) => typeof value === "bigint" ? `${value}n` : value));
  });
  const toasts: unknown[] = [];
  const show: ShowToast = (title, options) => { toasts.push([title, options?.transaction?.digest]); };
  function Notices({ orders, address }: Readonly<{ orders: Parameters<typeof useFillNotices>[0]; address: string }>) {
    useFillNotices(orders, address, COIN, UNITS);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const render = (address: string, orders: Parameters<typeof useFillNotices>[0]) => act(async () => root.render(<ToastRoute show={show}><Notices address={address} orders={orders} /></ToastRoute>));
  const read = (...open: ReturnType<typeof dca>[]) => render("0xa", { limit: [], dca: open });
  // Lets a read finish, then the wait before the next one.
  const settle = async () => {
    await new Promise((resolve) => setImmediate(resolve));
    await act(async () => t.mock.timers.tick(5_000));
    await new Promise((resolve) => setImmediate(resolve));
  };
  await read(dca(3, [1]));
  assert.deepEqual(toasts, [], "nothing to say about what was already done");
  await read(dca(1, [2, 3, 1]), dca(1, [], "0xother"));
  await read();
  await settle();
  assert.equal(reads, 2, "a past list that lacks one of the orders is read again");
  const digest = (at: number) => String(at).repeat(44);
  assert.deepEqual(toasts, [["DCA sell 3 of 4 done", digest(3)], ["DCA sell 4 of 4 done", digest(5)], ["DCA sell 4 of 4 done", digest(4)]]);
  await read(dca(1, [1, 2, 3]));
  await read();
  assert.equal(reads, 3);
  await render("0xb", undefined);
  late.resolve();
  await settle();
  assert.equal(toasts.length, 3, "another wallet never hears of it");
  await act(async () => root.unmount());
});
