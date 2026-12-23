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
const dca = (index: number) => {
  const allocatedCoin = { coin: "0x2::sui::SUI", amount: 10n };
  return { objectId: "order" + index, trades: [], failed: [], overview: {
    created: { timestamp: 1_000 - index, txnDigest: "" }, allocatedCoin, buyCoin: { coin: type(index), amount: 0n },
    totalSpent: 0n, intervalMs: 1, totalTrades: 4, tradesRemaining: 4,
  } };
};

test("a search finds an order past the first page by a ticker its type does not name", async (t) => {
  const client = createTestQueryClient({ queries: { gcTime: Infinity, staleTime: Infinity } });
  client.setQueryData(ordersKey("0xa"), { limit: [], dca: Array.from({ length: 12 }, (_, index) => dca(index)) });
  for (let index = 0; index < 12; index += 1) {
    client.setQueryData(assetQuery(normalizeStructTag(type(index))).queryKey, { symbol: index === 11 ? "ZEBRA" : "MEME" + index, decimals: 6, iconUrl: null });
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
  // What was read stays read for the next search.
  await search("");
  await search("zebra");
  assert.equal(rows().length, 1);
});
