import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom, setInputValue, testEvent } from "../../../../../test/fixtures/social/test-dom.ts";
import { assetQuery } from "./order-asset.ts";
import { normalizeStructTag } from "@mysten/sui/utils";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { ordersKey } = await import("./use-orders.ts");
const { default: OrderBook } = await import("./OrderBook.tsx");

const type = (index: number) => `0x${100 + index}::coin::COIN`;
const dca = (index: number, coin = type(index)) => {
  const allocatedCoin = { coin: "0x2::sui::SUI", amount: 10n };
  return { objectId: "order" + index, trades: [], failed: [], overview: {
    created: { timestamp: 1_000 - index, txnDigest: "" }, allocatedCoin, buyCoin: { coin, amount: 0n },
    totalSpent: 0n, intervalMs: 1, totalTrades: 4, tradesRemaining: 4,
  } };
};

test("a search finds an order far past the first page, in one press, by a ticker its type does not name", async (t) => {
  const client = createTestQueryClient({ queries: { gcTime: Infinity, staleTime: Infinity } });
  // Every order but the last buys one coin, so the pages between bring no new ticker.
  client.setQueryData(ordersKey("0xa"), { limit: [], dca: Array.from({ length: 35 }, (_, index) => dca(index, type(index === 34 ? 1 : 0))) });
  for (const [index, symbol] of ["MEME", "ZEBRA"].entries()) {
    client.setQueryData(assetQuery(normalizeStructTag(type(index))).queryKey, { symbol, decimals: 6, iconUrl: null });
  }
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); host.remove(); });
  await act(async () => root.render(<QueryProvider client={client}><OrderBook address="0xa" /></QueryProvider>));
  const rows = () => [...host.querySelectorAll('[data-slot="data-row"]')];
  const more = () => [...host.querySelectorAll("button")].find(button => button.textContent === "Show more");
  assert.equal(rows().length, 10);
  const search = async (text: string) => act(async () => {
    const field = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    setInputValue(field, text);
    field.dispatchEvent(testEvent("input", { bubbles: true }));
  });
  await search("zebra");
  assert.equal(rows().length, 0);
  // Its ticker is not read yet, so the search can go on.
  await act(async () => more()!.click());
  assert.match(rows().map(row => row.textContent).join(), /ZEBRA/);
  assert.equal(more(), undefined);
  // What was read stays read, also after Clear search.
  await search("nothing like it");
  await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "Clear search")!.click());
  await search("zebra");
  assert.equal(rows().length, 1);
  await search("");
  assert.equal(rows().length, 10, "reading tickers far down never draws every order");
});
