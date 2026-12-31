import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { TRADER_PROFILES_PATH } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { SMART_MONEY_PATH } from "@blast/core/modules/social/contracts/smart-money.ts";
import { PROFILE_PNL } from "../../../../test/fixtures/social/profile/pnl-fixtures.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { TradeInspection } = await import("./TradeInspection.tsx");
const { TradeFilters } = await import("./TradeFilters.tsx");
const { TraderBody } = await import("./TraderPanel.tsx");
const { FoundTrades, useSearchesTrades } = await import("./FoundTrades.tsx");
const { askTradesAgain } = await import("./pad-trades.ts");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");

/** The coin launched at 500 and the wallet traded at 1000 and at 3000. It is nova's now: `since` says from when. */
const LAUNCHED = 500, wallet = "0x" + "2".repeat(64), launch = "0x" + "1".repeat(64), coin = launch + "::pico::PICO";
const server = { since: 2_000, shares: true, down: false };

const total = (kind: string) => ({ kind, decimals: 0, coin_atoms: "100", quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9, quote_atoms: "1", usd_value: "50.00", count: 1, gross: false });
const fill = (at: number) => ({
  id: String(at), digest: "5".repeat(43) + "6", timestamp_ms: String(at), kind: "trade_buy", coin_type: coin, symbol: "PICO", decimals: 0, coin_atoms: "100", quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9,
  quote_atoms: "1", usd_value: "50.00", settlement: "wallet", venue: "blast_curve",
});
const found = (at: number) => ({
  cursor: `${at}-1-0`, timestamp_ms: at, digest: "d" + at, venue: "curve", trader: wallet, side: "buy", quote_amount: "10", coin_amount: "100", amount_usd: "50.00", action: "buy_more", sold_bps: null, held: "100", labels: [], history_known: true,
});

function answer(url: URL): object | null {
  if (url.pathname === TRADER_PROFILES_PATH) {
    if (server.down) return null;
    const asked = JSON.parse(url.searchParams.get("traders")!) as { address: string; timestampMs: number }[];
    return Object.fromEntries(asked.map(({ address, timestampMs }) => [`${address}:${timestampMs}`, timestampMs >= server.since ? { callsign: "nova", avatarUrl: null } : null]));
  }
  if (url.pathname === SMART_MONEY_PATH) return { asOfMs: 1, checkpoint: "1", trades: [], next: null, wallets: [], accountWallets: [wallet] };
  if (url.pathname === "/api/social/search") return { query: "nova", presales: [], people: [{ callsign: "nova", display_name: null, avatar_url: null, verified: false }], as_of: { checkpoint: 1, timestamp_ms: 1, lag_ms: 0 } };
  if (url.pathname === `/api/social/wallets/${wallet}/trades`) return { address: wallet, scope: "indexed_blast_trades", market_through: "1", receipts_through: "1", next: null, trades: [fill(3_000), fill(1_000)], summary: [total("trade_buy"), total("trade_sell")] };
  if (url.pathname === `/api/social/wallets/${wallet}`) return { address: wallet, callsign: server.shares ? "nova" : null, pnl: PROFILE_PNL, coins: [] };
  return url.pathname.endsWith("/trades") ? { trades: [found(3_000), found(1_000)], next_before: null } : null;
}

async function open(t: TestContext, node: React.ReactNode, state: Partial<typeof server> = {}) {
  Object.assign(server, { since: 2_000, shares: true, down: false }, state);
  askTradesAgain();
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const body = answer(new URL(String(input), "https://blast.test"));
    return body ? Response.json(body) : Response.json({}, { status: 503 });
  });
  const page = dom.document.createElement("div");
  page.dataset.blastUi = "";
  dom.document.body.append(page);
  const client = createTestQueryClient(), root = createRoot(page);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); page.remove(); askTradesAgain(); });
  await act(async () => root.render(withQueryClient(client, <TradeInspection coin={coin} launch={launch} launchedMs={LAUNCHED} dev={null}>{node}</TradeInspection>)));
  await act(async () => settleQueries(client));
  return { page, text: () => page.textContent!.replace(/\s+/g, " "), rows: () => page.querySelectorAll("ol li").length };
}

test("a wallet opened by its address shows every trade, and never whose it is now", async t => {
  const { text, rows } = await open(t, <TraderBody trader={{ address: wallet, name: "0x2222…2222" }} />);
  await waitFor(() => rows() === 2, "both trades");
  assert.match(text(), /Bought/);
  assert.doesNotMatch(text(), /nova/);
});

test("under a name, only the trades the server says are theirs, and no figures from before", async t => {
  const { text, rows } = await open(t, <TraderBody trader={{ address: wallet, name: "nova" }} />);
  await waitFor(() => rows() === 1, "the trade made since the wallet was theirs");
  assert.match(text(), /Only their trades since they shared this wallet/);
  assert.doesNotMatch(text(), /Bought avg|Sold avg|No sells/);
});

test("somebody who had the wallet all along has its whole history", async t => {
  const { text, rows } = await open(t, <TraderBody trader={{ address: wallet, name: "nova" }} />, { since: 0 });
  await waitFor(() => rows() === 2, "both trades");
  assert.doesNotMatch(text(), /Only their trades/);
});

test("nothing stands under a name while the names cannot be read", async t => {
  const { text, rows } = await open(t, <TraderBody trader={{ address: wallet, name: "nova" }} />, { down: true });
  await waitFor(() => /couldn’t load/.test(text()), "that the names did not load");
  assert.equal(rows(), 0);
});

function Table() {
  return useSearchesTrades() ? <FoundTrades headOf={() => "9:1:0:0"} units={{ symbol: "PICO", decimals: 0, quote: { symbol: "SUI", decimals: 9 } }} explorer={null} sample={[]} /> : null;
}

for (const [since, count, says] of [[2_000, 1, "leaves out what the wallet did before it was theirs"], [0, 2, "finds every trade of a wallet that was always theirs"]] as const) test(`a search for a name ${says}`, async t => {
  const { page, rows } = await open(t, <><TradeFilters active /><Table /></>, { since });
  await act(async () => [...page.querySelectorAll<HTMLElement>("button")].find(button => button.getAttribute("aria-label") === "Find a trader")!.click());
  await act(async () => {
    const field = page.querySelector<HTMLInputElement>('input[type="search"]')!;
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(field, "nova");
    field.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
  await waitFor(() => rows() > 0, "nova's trades");
  assert.equal(rows(), count);
});
