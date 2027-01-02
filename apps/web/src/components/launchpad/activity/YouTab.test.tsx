import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { row as vesting } from "#web/components/blast-ui/blocks/vesting/example-data.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

import { installLiveSocket } from "../../../../test/fixtures/lib/live-socket.testing.ts";

const dom = installTestDom();
const { act, useEffect } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CoinOrdersPlacement, CoinPositionProvider } = await import("#web/components/blast-ui/blocks/coin/CoinPosition.tsx");
const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
const { walletIdentityScope } = await import("#web/components/social/queries.ts");
const { queryKeys } = await import("#web/lib/query/keys.ts");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");
const { publishMarket } = await import("../trade/orders/order-store.ts");
const { TradeInspection } = await import("./TradeInspection.tsx");
const { useInspection } = await import("./trade-view.ts");
const { YouTab } = await import("./YouTab.tsx");
const { holdingOf, withNewest } = await import("./wallet-in-coin.ts");
const { onlineManager } = await import("@tanstack/react-query");

const coin = "0x" + "1".repeat(64) + "::pico::PICO", me = "0x" + "2".repeat(64);
/** It bought 150 at $0.40 each and sold 50 of them for $30. */
const figures = { realized_usd: "10.00", unrealized_usd: "10.00", total_usd: "20.00" };
const wallet = (pnl: object = {}) => ({
  address: me, callsign: null,
  pnl: { scope: "indexed_sale_coins", period: "since_launch", totals: figures, history_complete: true, wallet_sync: { status: "ready", checkpoint: "1", as_of_ms: 1 },
    assets: [{ presale_id: null, launch_id: me, coin_type: coin, symbol: "PICO", icon_url: null, tracked_balance: "100", basis_usd: "40.00", ...figures, ...pnl }] },
  coins: [{ coin_type: coin, symbol: "PICO", decimals: 0, balance: "100", value_usd: "50.00", basis_usd: "40.00", basis_complete: true, pnl_usd: "10.00", pnl_multiple: null }],
});
const fill = (id: string, kind: string, atoms: string, usd: string) => ({
  id, digest: "5".repeat(43) + "6", timestamp_ms: "1000", kind, coin_type: coin, symbol: "PICO", decimals: 0, coin_atoms: atoms, quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9,
  quote_atoms: "1", usd_value: usd, settlement: "wallet", venue: "blast_curve",
});
const total = (kind: string, atoms: string, usd: string, count: number) => ({ kind, decimals: 0, coin_atoms: atoms, quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9, quote_atoms: "1", usd_value: usd, count, gross: false });
const history = {
  address: me, scope: "indexed_blast_trades", market_through: "1", receipts_through: "1", next: null,
  trades: [fill("b", "trade_sell", "50", "30.00"), fill("a", "trade_buy", "150", "60.00")],
  summary: [total("trade_buy", "150", "60.00", 1), total("trade_sell", "50", "30.00", 1)],
};
const traded = withNewest(null, history as never);

function Supply() {
  const see = useInspection()?.seeSupply;
  useEffect(() => { see?.({ atoms: "1000", decimals: 0, circulating: false } as never); }, [see]);
  return null;
}

async function open(t: TestContext, signedIn: boolean, answer: (path: string, params: URLSearchParams) => object | Response | null = () => null) {
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const { pathname, searchParams } = new URL(String(input), "https://blast.test");
    asked.push(pathname);
    const own = answer(pathname, searchParams);
    if (own) return own instanceof Response ? own : Response.json(own);
    if (pathname === "/api/vesting") return Response.json({ schedules: [], next: null });
    if (pathname.endsWith("/trades")) return Response.json(history);
    return pathname.includes("/wallets/") ? Response.json(wallet()) : Response.json({}, { status: 404 });
  });
  const page = dom.document.createElement("div");
  page.dataset.blastUi = "";
  dom.document.body.append(page);
  const client = createTestQueryClient({ queries: { gcTime: Infinity } }), root = createRoot(page);
  client.setQueryData(queryKeys.me.walletIdentity(walletIdentityScope({ callsign: signedIn ? "me" : null })), { address: me } as never);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); page.remove(); publishMarket(coin, null); });
  await act(async () => {
    root.render(withQueryClient(client, <SocialViewerProvider signedIn={signedIn} callsign="me" getAccessToken={async () => null}>
      <TradeInspection coin={coin} dev={null}><CoinPositionProvider>
        <Supply /><CoinOrdersPlacement><p data-orders="">Open orders</p></CoinOrdersPlacement><YouTab />
      </CoinPositionProvider></TradeInspection>
    </SocialViewerProvider>));
  });
  await act(async () => settleQueries(client));
  return { asked, page, client, figure: (name: string) => [...page.querySelectorAll("dl > div")].find(item => item.querySelector("dt")!.textContent === name)?.querySelector("dd")?.textContent };
}

test("the You tab says what the viewer holds and made, their orders, and their own trades", async t => {
  const { page, figure } = await open(t, true);
  assert.deepEqual(["You hold", "Profit", "Bought", "Sold"].map(figure), ["$50", "+$20 (+33.3%)", "$60", "$30"]);
  assert.equal(figure("Average buy MC"), "$400");
  assert.equal(page.querySelectorAll("[data-orders]").length, 1);
  assert.equal(page.querySelector("section h3")?.textContent, "Your trades2");
  assert.equal(page.querySelectorAll("ol li").length, 2);
});

test("the viewer's own vestings of the coin stand in the You tab, and nobody else's", async t => {
  const mine = { ...vesting, coin_type: coin, coin_symbol: "PICO", released: "0", beneficiary: me, developer: null };
  const { page } = await open(t, true, path => path === "/api/vesting" ? { schedules: [mine, { ...mine, schedule_id: "0x" + "8".repeat(64), beneficiary: "0x" + "9".repeat(64) }], next: null } : null);
  const listed = [...page.querySelectorAll('section[aria-label="Your vestings"] li')];
  assert.deepEqual(listed.map(item => item.getAttribute("data-stat")), [vesting.schedule_id]);
  assert.match(listed[0]!.textContent!, /You.*Locked/);
  assert.equal(page.querySelectorAll('section[aria-label="Your trades"] li').length, 2);
});

test("a visitor is asked to sign in, and nothing is read for them", async t => {
  const { asked, page } = await open(t, false);
  assert.match(page.textContent!, /Sign in to see your position, orders and trades/);
  assert.deepEqual(asked.filter(path => path.includes("/wallets/")), []);
});

test("the holding is worth the page's own price, and the profit moves with it", () => {
  const live = (usd: string) => { const { value, profit, tone } = holdingOf(wallet() as never, coin, traded, { usd, atoms: "1000" }); return { value, profit, tone }; };
  assert.equal(holdingOf(wallet() as never, coin, traded).exact, "100 PICO", "every digit, to copy");
  assert.deepEqual(live("500"), { value: "$50", profit: "+$20 (+33.3%)", tone: "up" });
  assert.deepEqual(live("800"), { value: "$80", profit: "+$50 (+83.3%)", tone: "up" });
  assert.deepEqual(live("200"), { value: "$20", profit: "−$10 (−16.6%)", tone: "down" });
  assert.equal(holdingOf(wallet({ tracked_balance: "90" }) as never, coin, traded, { usd: "800", atoms: "1000" }).profit, null, "a balance the index has not caught up with has no profit yet");
});

// Fails if a coin the page leaves out counts as none held: the server leaves some out, and does not say which.
test("a coin the wallet's page leaves out is never zero, though what was made on it stands once the index saw it sold", () => {
  const without = (pnl: object) => holdingOf({ ...wallet(pnl), coins: [] } as never, coin, traded);
  assert.deepEqual(without({}), { value: null, exact: null, profit: null, tone: undefined });
  assert.deepEqual(without({ tracked_balance: "0" }), { value: null, exact: null, profit: "+$20 (+33.3%)", tone: "up" });
});

// Fails if the share counts only what the trades cost: coins bought in a presale are in the profit, and in no trade.
test("the profit's share counts what a presale took too", () => {
  const presale = { basis_usd: "140.00", tracked_balance: "350", realized_usd: "10.00", unrealized_usd: "35.00", total_usd: "45.00" };
  const page = { ...wallet(presale), pnl: { ...wallet(presale).pnl, wallet_sync: { status: "ready", checkpoint: "1", as_of_ms: 1 } }, coins: [{ ...wallet().coins[0], balance: "350", value_usd: "175.00" }] };
  assert.equal(holdingOf(page as never, coin, traded).profit, "+$45 (+28.1%)", "$20 for the coins sold and $140 for those held");
});

// Fails if the profit is moved by the change of a worth that another read gave, at another price than the profit's own.
test("the profit at the page's price is worked out from what the coins cost, not from two prices of the server's", () => {
  const page = { ...wallet(), coins: [{ ...wallet().coins[0], value_usd: "45.00" }] };
  assert.equal(holdingOf(page as never, coin, traded, { usd: "500", atoms: "1000" }).profit, "+$20 (+33.3%)");
});

test("the newest trades join the ones already read, and a gap starts the list again", () => {
  const page = (ids: string[], next: string | null) => ({ ...history, next, trades: ids.map(id => fill(id, "trade_buy", "1", "1.00")) }) as never;
  const count = (length: number) => [total("trade_buy", String(length), "1.00", length)];
  const read = (held: ReturnType<typeof withNewest> | null, ids: string[], next: string | null, all = 5) => withNewest(held, { ...page(ids, next) as object, summary: count(all) } as never);
  const told = ({ fills, next }: ReturnType<typeof withNewest>) => [fills.map(({ id }) => id).join(""), next];
  const held = { ...read(null, ["d", "c", "b", "a"], null) };
  assert.deepEqual(told(read(held, ["e", "d"], "coin_2")), ["edcba", null]);
  assert.deepEqual(told(read(held, ["e", "c"], "coin_2", 4)), ["ecba", null], "a trade the newest page no longer has is gone");
  assert.deepEqual(told(read(held, ["d", "c"], null, 2)), ["dc", null], "nothing follows the newest page, so the older trades are gone too");
  assert.deepEqual(told(read(held, ["d", "c"], "coin_2", 3)), ["dc", "coin_2"], "the server counts fewer than are held, so they are read again");
  assert.deepEqual(told(read(held, ["g", "f"], "coin_3")), ["gf", "coin_3"]);
  assert.deepEqual(told(read(read(null, [], null), ["a"], null)), ["a", null]);
});

test("the trades are read again with the wallet, one page of them, so a full sale shows its sale", async t => {
  let sold = false;
  const { page, client, asked, figure } = await open(t, true, (path: string) => !sold ? null
    : path.endsWith("/trades") ? { ...history, trades: [fill("c", "trade_sell", "100", "90.00"), ...history.trades], summary: [history.summary[0], total("trade_sell", "150", "120.00", 2)] }
    : path.includes("/wallets/") ? { ...wallet({ tracked_balance: "0" }), coins: [] } : null);
  assert.equal(figure("Sold"), "$30");
  sold = true;
  asked.length = 0;
  await act(async () => { await client.refetchQueries({ queryKey: ["coin-wallet"] }); });
  await waitFor(() => figure("Sold") === "$120", "the sale among the trades");
  assert.deepEqual(["You hold", "Sold"].map(figure), ["—", "$120"]);
  assert.equal(page.querySelectorAll("ol li").length, 3);
  assert.equal(asked.filter(path => path.endsWith("/trades")).length, 1);
});

// Fails if an open wallet is asked about each minute, which adds up its whole history each time, or misses a trade of theirs.
test("a wallet is read again when they trade, and else no more often than a name is confirmed", async t => {
  t.after(installLiveSocket().restore);
  const { tabMarketStream } = await import("../market-stream-hub.ts"), heard: { trade: (trade: object) => void }[] = [];
  t.mock.method(tabMarketStream()!, "observe", (_coin: string, listener: { trade: (trade: object) => void }) => { heard.push(listener); return () => {}; });
  let traded = false;
  const { client, asked, page } = await open(t, true, (path: string) => traded && path.endsWith("/trades")
    ? { ...history, trades: [{ ...fill("c", "trade_buy", "1", "1.00"), timestamp_ms: "2000" }, ...history.trades] } : null);
  const [query] = client.getQueryCache().findAll({ queryKey: ["coin-wallet"] });
  const every = query!.observers[0]!.options.refetchInterval as (asking: typeof query) => number | false;
  // Coins also come and go without a trade. The first round is spread over a whole one (`pollInterval`).
  query!.state.dataUpdateCount = 2;
  assert.ok(Number(every(query)) >= 280_000);
  const reads = () => asked.filter(path => path.endsWith("/trades")).length, before = reads(), now = Date.now();
  t.mock.method(Date, "now", () => now + 60_000);
  traded = true;
  for (const listener of heard) listener.trade({ trade: { trader: "0x" + "9".repeat(64), timestampMs: 2_000 } });
  for (const listener of [...heard, ...heard]) listener.trade({ trade: { trader: me, timestampMs: 2_000 } });
  await waitFor(() => page.querySelectorAll('section[aria-label="Your trades"] li').length === 3, "their trade");
  assert.equal(reads(), before + 1);
});

// Fails if a trade of theirs has a tab that nobody looks at read their whole history.
test("a trade while the tab is hidden reads nothing: the return does", async t => {
  t.after(installLiveSocket().restore);
  const { tabMarketStream } = await import("../market-stream-hub.ts"), heard: { trade: (trade: object) => void }[] = [];
  t.mock.method(tabMarketStream()!, "observe", (_coin: string, listener: { trade: (trade: object) => void }) => { heard.push(listener); return () => {}; });
  const { asked, client } = await open(t, true);
  const due: (() => unknown)[] = [], reads = () => asked.filter(path => path.endsWith("/trades")).length, before = reads();
  t.mock.method(window, "setTimeout", (run: () => unknown) => due.push(run));
  let hidden = true;
  t.mock.getter(document, "hidden", () => hidden);
  const theirs = async () => {
    for (const listener of heard) listener.trade({ trade: { trader: me, timestampMs: 2_000 } });
    await act(async () => { for (const run of due.splice(0)) void run(); await settleQueries(client); });
  };
  await theirs();
  assert.equal(reads(), before);
  hidden = false;
  await theirs();
  assert.ok(reads() > before, "a later one is read where somebody looks");
});

test("a failed page of trades waits for a press, and is the only one read again", async t => {
  let fails = true;
  const { page, client, asked } = await open(t, true, (path: string, params) => !path.endsWith("/trades") ? null
    : !params.has("before") ? { ...history, next: "coin_1" } : fails ? Response.json({}, { status: 503 }) : { ...history, trades: [fill("0", "trade_buy", "1", "1.00")] });
  const button = (name: string) => [...page.querySelectorAll("button")].find(node => node.textContent === name);
  const press = async (name: string) => { await act(async () => button(name)!.click()); await act(async () => settleQueries(client)); };
  if (!button("Try again")) await press("Show more");
  await waitFor(() => button("Try again"), "the failed page's own button");
  asked.length = 0;
  await act(async () => settleQueries(client));
  assert.equal(asked.length, 0);
  fails = false;
  await press("Try again");
  await waitFor(() => page.querySelectorAll("ol li").length === 3, "the page that failed");
  assert.deepEqual(asked.filter(path => path.endsWith("/trades")).length, 1);
  assert.equal(page.querySelectorAll("ol li").length, 3);
});

// Fails if what the wallet held and made stands, at the page's new price even, long after the server last said so, or if older trades read since pass for that.
test("what the viewer holds and made goes six minutes after the last answer, and their trades stay", async t => {
  let down = false;
  const { page, client, figure } = await open(t, true, (path: string, params) => params.has("before") ? { ...history, trades: [fill("0", "trade_buy", "1", "1.00")] }
    : down && /\/wallets\//.test(path) ? Response.json({}, { status: 503 }) : path.endsWith("/trades") ? { ...history, next: "coin_1" } : null);
  const shown = () => ["You hold", "Profit", "Bought", "Sold"].map(figure), start = Date.now(), before = shown();
  assert.ok(before.every(text => /\$/.test(text!)));
  down = true;
  const readAgain = async (after: number) => {
    t.mock.method(Date, "now", () => start + after);
    await act(async () => { await client.refetchQueries({ queryKey: ["coin-wallet"] }); await settleQueries(client); });
  };
  await readAgain(300_000);
  assert.deepEqual(shown(), before);
  const more = [...page.querySelectorAll("button")].find(node => node.textContent === "Show more");
  if (more) await act(async () => { more.click(); await settleQueries(client); });
  await waitFor(() => page.querySelectorAll('section[aria-label="Your trades"] li').length === 3, "an older trade");
  await readAgain(361_000);
  await act(async () => publishMarket(coin, { poolKey: "p", cap: 9_000, quotePerToken: 9, quoteUsd: 1, quote: { coinType: "0x2::sui::SUI" } } as never));
  await waitFor(() => shown().every(text => text === "—"), "the figures to go");
  assert.equal(page.querySelectorAll('section[aria-label="Your trades"] li').length, 3);
  down = false;
  await readAgain(362_000);
  await waitFor(() => /\$/.test(figure("Sold")!), "the figures to come back");
});

// Fails if older trades put off the next read of what the wallet holds and made: on a page that works, both would end as dashes.
test("reading older trades puts nothing off, and none that came during a refresh are lost", async t => {
  const { page, client, asked } = await open(t, true, (path: string, params) => params.has("before") ? { ...history, trades: [fill("0", "trade_buy", "1", "1.00")], next: "coin_0" }
    : path.endsWith("/trades") ? { ...history, next: "coin_1" } : null);
  const [query] = client.getQueryCache().findAll({ queryKey: ["coin-wallet"] }), start = Date.now();
  const wait = () => (query!.observers[0]!.options.refetchInterval as (asking: typeof query) => number)(query);
  t.mock.method(Date, "now", () => start + 200_000);
  let land = () => {};
  const held = new Promise<void>(resolve => { land = resolve; }), answers = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    if (!String(input).includes("before=")) await held;
    return answers(input);
  });
  asked.length = 0;
  let refresh: Promise<unknown> = Promise.resolve();
  await act(async () => { refresh = client.refetchQueries({ queryKey: ["coin-wallet"] }); });
  const more = [...page.querySelectorAll("button")].find(node => node.textContent === "Show more");
  if (more) await act(async () => more.click());
  await waitFor(() => page.querySelectorAll('section[aria-label="Your trades"] li').length === 3, "an older trade");
  assert.ok(wait() <= 336_000 - 200_000, "the next read still comes before the figures end");
  await act(async () => { land(); await refresh; await settleQueries(client); });
  assert.equal(page.querySelectorAll('section[aria-label="Your trades"] li').length, 3);
});

test("opened offline, it says so with a way to try again", async t => {
  onlineManager.setOnline(false);
  t.after(() => onlineManager.setOnline(true));
  const { page } = await open(t, true, () => { throw new TypeError("Failed to fetch"); });
  assert.match(page.textContent!, /Your trades couldn’t load/);
  assert.equal(page.querySelector('[role="status"][aria-label*="Reading"]'), null);
});
