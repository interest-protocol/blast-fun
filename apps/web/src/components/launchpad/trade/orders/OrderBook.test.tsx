import assert from "node:assert/strict";
import test from "node:test";
import { installTestDom, setInputValue, testEvent, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";
import type { SignalMark } from "#web/components/social/signals/signals-model.ts";
import { environmentManager } from "@tanstack/react-query";
import { FAILED_RECHECK_MS } from "#web/lib/query/client.ts";
import { assetQuery } from "./order-asset.ts";
import { GrpcTypes } from "@mysten/sui/grpc";
import { normalizeStructTag } from "@mysten/sui/utils";

const { document } = installTestDom();
// The query library loaded before the page was there, and sets no timers on a server.
environmentManager.setIsServer(() => false);
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryProvider } = await import("#web/lib/query/provider.tsx");
const { createTestQueryClient } = await import("#web/lib/query/test-client.ts");
const { ordersKey } = await import("./use-orders.ts");
const { default: OrderBook } = await import("./OrderBook.tsx");
const { OrderDetail } = await import("./OrderDetail.tsx");
const { orderList } = await import("./order-history.ts");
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

/** A node's answer to a coin read: its metadata, or the gRPC status it refuses with. */
function nodeAnswer(answer: Readonly<{ symbol: string; decimals: number; iconUrl: string }> | null | number): Response {
  const frame = (kind: number, bytes: Uint8Array) => [kind, 0, 0, bytes.length >> 8, bytes.length & 255, ...bytes];
  const body = typeof answer === "number" ? [] : frame(0, GrpcTypes.GetCoinInfoResponse.toBinary({ coinType: type(0), metadata: answer ?? undefined }));
  const status = typeof answer === "number" ? answer : 0;
  return new Response(new Uint8Array([...body, ...frame(0x80, new TextEncoder().encode(`grpc-status: ${status}\r\n`))]), { headers: { "content-type": "application/grpc-web+proto" } });
}

test("an order's tile waits for its coin's logo, then has its letter until a slow node answers, in Orders, its detail and Notifications", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const limits: AbortController[] = [];
  t.mock.method(AbortSignal, "timeout", () => {
    const limit = new AbortController();
    limits.push(limit);
    return limit.signal;
  });
  // A node that does not answer: a read of it ends only when it is called off.
  let node: Response | null = null;
  t.mock.method(globalThis, "fetch", (url: unknown, init?: RequestInit) => node && String(url).endsWith("/GetCoinInfo") ? Promise.resolve(node) : new Promise<Response>((_, reject) => {
    init?.signal?.addEventListener("abort", () => reject(init.signal!.reason));
  }));
  const client = createTestQueryClient({ queries: { gcTime: Infinity, staleTime: Infinity } });
  const filled = dca(0);
  client.setQueryData(ordersKey("0xa"), { limit: [], dca: [dca(0)] });
  client.setQueryData(["order-history", "0xa", "dca"], [{ ...filled, overview: { ...filled.overview, tradesRemaining: 0 } }]);
  client.setQueryData(["order-history", "0xa", "limit"], []);
  const notified: (SignalMark | undefined)[] = [];
  function Notifications() {
    const { items } = useOwnSignals({ wallet: "0xa", walletPending: false, walletFailed: false, walletRetrying: false });
    notified.push(...items.map(item => "own" in item ? item.own.mark : undefined));
    return null;
  }
  const [order] = orderList([dca(0)], [], true);
  const host = document.body.appendChild(document.createElement("div"));
  const detail = document.body.appendChild(document.createElement("div"));
  const roots = [createRoot(host), createRoot(detail)];
  t.after(async () => { await act(async () => roots.forEach(root => root.unmount())); client.clear(); host.remove(); detail.remove(); });
  await act(async () => {
    roots[0]!.render(<QueryProvider client={client}><OrderBook address="0xa" /><Notifications /></QueryProvider>);
    roots[1]!.render(<QueryProvider client={client}><OrderDetail address="0xa" order={order!} /></QueryProvider>);
  });
  const tile = () => host.querySelector("[data-coin-mark]")?.textContent;
  const note = () => detail.textContent!.includes("This order couldn’t load");
  const seen = () => [tile(), notified.at(-1)?.iconPending, note()];
  assert.deepEqual(seen(), ["", true, false]);
  const letter = () => tile() === "C" && notified.at(-1)?.iconPending === false && note();
  await act(async () => limits[0]!.abort(new DOMException("", "TimeoutError")));
  await waitFor(letter, "the letter in both, and the detail's note");

  // It asks again by itself, and nothing that stands comes and goes with it.
  await act(async () => t.mock.timers.tick(FAILED_RECHECK_MS * 1.25));
  await waitFor(() => limits.length === 2, "the first repeat");
  assert.deepEqual(seen(), ["C", false, true], "while it is asked again");
  await act(async () => limits[1]!.abort(new DOMException("", "TimeoutError")));
  await waitFor(() => detail.querySelector('[aria-busy="true"]') === null, "the end of the first repeat");
  assert.ok(letter());

  node = nodeAnswer({ symbol: "MEME", decimals: 6, iconUrl: "https://example.com/meme.png" });
  await act(async () => t.mock.timers.tick(FAILED_RECHECK_MS * 1.25));
  assert.equal(limits.length, 2, "the second pause is twice as long");
  await act(async () => t.mock.timers.tick(FAILED_RECHECK_MS * 1.25));
  await waitFor(() => notified.at(-1)?.icon === "https://example.com/meme.png" && !note(), "the logo and the units");
  assert.match(host.textContent!, /MEME/);
  await act(async () => t.mock.timers.tick(FAILED_RECHECK_MS * 10));
  assert.equal(limits.length, 3, "an answer is not asked for again");
});

test("a coin read is asked again only after a failure that may pass, never after a definite answer", async (t) => {
  let answer: () => Response | Promise<Response>;
  t.mock.method(globalThis, "fetch", async () => answer());
  const asksAgain = async (node: typeof answer, coin = type(0)) => {
    answer = node;
    const client = createTestQueryClient();
    const query = client.getQueryCache().build(client, assetQuery(coin));
    await query.fetch().catch(() => {});
    assert.equal(query.state.status, "error");
    return assetQuery(coin).refetchInterval(query) !== false;
  };
  const status = (code: number) => () => nodeAnswer(code);
  const http = (code: number) => () => new Response("", { status: code });
  assert.equal(await asksAgain(() => Promise.reject(new TypeError("Failed to fetch"))), true, "the network");
  for (const code of [4, 8, 13, 14]) assert.equal(await asksAgain(status(code)), true, `gRPC ${code}`);
  for (const code of [429, 500, 502, 503, 504]) assert.equal(await asksAgain(http(code)), true, `HTTP ${code}`);
  assert.equal(await asksAgain(status(0)), true, "an answer cut short");
  // INVALID_ARGUMENT, NOT_FOUND, UNIMPLEMENTED, a coin without metadata, a type that cannot be read.
  for (const code of [3, 5, 12]) assert.equal(await asksAgain(status(code)), false, `gRPC ${code}`);
  assert.equal(await asksAgain(http(400)), false, "HTTP 400");
  assert.equal(await asksAgain(() => nodeAnswer(null)), false, "no metadata");
  assert.equal(await asksAgain(http(503), "not a type"), false, "an unreadable type");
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
