import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom, setInputValue, testEvent, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";
import { assetQuery } from "./order-asset.ts";
import { normalizeStructTag } from "@mysten/sui/utils";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { ordersKey } = await import("./use-orders.ts");
const { default: OrderBook } = await import("./OrderBook.tsx");
const { useOwnSignals } = await import("#web/components/social/signals/use-own-signals.ts");
const { renderToStaticMarkup } = await import("react-dom/server");
const { portfolioOrders } = await import("#web/components/social/app-home/portfolio/use-portfolio.tsx");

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

test("an order's tile waits for its coin's logo, in Orders and in Notifications, and has its letter once the node takes too long", async (t) => {
  const limit = new AbortController();
  t.mock.method(AbortSignal, "timeout", () => limit.signal);
  // A node that never answers: a read of it ends only when it is called off.
  t.mock.method(globalThis, "fetch", (_: unknown, init?: RequestInit) => new Promise<Response>((_, reject) => {
    init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
  }));
  const client = createTestQueryClient({ queries: { gcTime: Infinity, staleTime: Infinity } });
  const filled = dca(1);
  client.setQueryData(ordersKey("0xa"), { limit: [], dca: [dca(0)] });
  client.setQueryData(["order-history", "0xa", "dca"], [{ ...filled, overview: { ...filled.overview, tradesRemaining: 0 } }]);
  client.setQueryData(["order-history", "0xa", "limit"], []);
  const notified: (boolean | undefined)[] = [];
  function Notifications() {
    const { items } = useOwnSignals({ wallet: "0xa", walletPending: false, walletFailed: false, walletRetrying: false });
    notified.push(...items.map(item => "own" in item && item.own.mark.iconPending));
    return null;
  }
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); host.remove(); });
  await act(async () => root.render(<QueryProvider client={client}><OrderBook address="0xa" /><Notifications /></QueryProvider>));
  const tile = () => host.querySelector("[data-coin-mark]")?.textContent;
  assert.deepEqual([tile(), notified.at(-1)], ["", true]);
  await act(async () => limit.abort());
  await waitFor(() => tile() === "C" && notified.at(-1) === false, "the letter in both");
});

test("the portfolio's orders are one line from the first frame on, so the coins under it never move", async (t) => {
  const client = createTestQueryClient({ queries: { gcTime: Infinity, staleTime: Infinity } });
  const answer = Promise.withResolvers<Response>();
  t.mock.method(globalThis, "fetch", () => answer.promise);
  const host = document.body.appendChild(document.createElement("div"));
  const page = document.body.appendChild(document.createElement("div"));
  page.setAttribute("data-blast-ui", "");
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); host.remove(); page.remove(); });
  const said = () => {
    const [line, ...more] = host.children;
    assert.deepEqual([line?.tagName, more.length], ["BUTTON", 0], "one line in every state");
    return line?.textContent;
  };
  const says = (text: string) => waitFor(() => said() === text, text);
  host.innerHTML = renderToStaticMarkup(portfolioOrders(true, "0xa", false));
  assert.equal(said(), "Orders", "before the orders' code is there");
  host.innerHTML = renderToStaticMarkup(portfolioOrders(true, "0xa", true));
  assert.equal(said(), "OrdersHidden", "while balances are hidden");
  host.replaceChildren();
  await act(async () => root.render(<QueryProvider client={client}><OrderBook address="0xa" drawer /></QueryProvider>));
  assert.equal(said(), "Orders", "while they are read");
  await act(async () => { answer.reject(new Error("offline")); });
  await says("OrdersCould not load");
  const answered = (limit: [] | null, running: number) => act(async () =>
    client.setQueryData(ordersKey("0xa"), { limit, dca: Array.from({ length: running }, (_, index) => dca(index)) }));
  await answered([], 0);
  await says("Orders0 open");
  await answered([], 2);
  await says("Orders2 open");
  // Limits this wallet has not signed for yet are not counted, and not called none.
  await answered(null, 0);
  await says("Orders");
  await answered(null, 2);
  await says("Orders2+ open");
  await act(async () => host.querySelector("button")!.click());
  const rows = await waitFor(() => { const all = document.querySelectorAll('[role="dialog"] [data-slot="data-row"]'); return all.length > 0 && all; }, "the orders");
  assert.equal(rows.length, 2);
});
