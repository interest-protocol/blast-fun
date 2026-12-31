import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { TRADER_PROFILES_PATH } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { SMART_MONEY_PATH } from "@blast/core/modules/social/contracts/smart-money.ts";
import { PROFILE_PNL } from "../../../../test/fixtures/social/profile/pnl-fixtures.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import type { TradeRowFacts } from "./TradeRow.tsx";

const dom = installTestDom();
const { act, useContext, useEffect } = await import("react");
const { InspectWallet } = await import("#web/components/blast-ui/blocks/coin/inspect-wallet.ts");
const { createRoot } = await import("react-dom/client");
const { TradeInspection } = await import("./TradeInspection.tsx");
const { TradeFilters } = await import("./TradeFilters.tsx");
const { TraderBody, TraderName } = await import("./TraderPanel.tsx");
const { FoundTrades, useSearchesTrades } = await import("./FoundTrades.tsx");
const { useInspection, usePublishTrades } = await import("./trade-view.ts");
const { askTradesAgain } = await import("./pad-trades.ts");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");

/** The coin launched at 500 and the wallet traded at 1000 and at 3000. It is nova's now: `since` says from when. */
const LAUNCHED = 500, wallet = "0x" + "2".repeat(64), launch = "0x" + "1".repeat(64), coin = launch + "::pico::PICO";
const server = { since: 2_000, shares: true, down: false, name: "nova" };

const trades: number[] = [];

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
    return Object.fromEntries(asked.map(({ address, timestampMs }) => [`${address}:${timestampMs}`, timestampMs >= server.since ? { callsign: server.name, avatarUrl: null } : null]));
  }
  if (url.pathname === SMART_MONEY_PATH) return { asOfMs: 1, checkpoint: "1", trades: [], next: null, wallets: [], accountWallets: [wallet] };
  if (url.pathname === "/api/social/search") return { query: server.name, presales: [], people: [{ callsign: server.name, display_name: null, avatar_url: null, verified: false }], as_of: { checkpoint: 1, timestamp_ms: 1, lag_ms: 0 } };
  if (url.pathname === `/api/social/wallets/${wallet}/trades`) return { address: wallet, scope: "indexed_blast_trades", market_through: "1", receipts_through: "1", next: null, trades: trades.map(fill), summary: [total("trade_buy"), total("trade_sell")] };
  if (url.pathname === `/api/social/wallets/${wallet}`) return { address: wallet, callsign: server.shares ? server.name : null, pnl: PROFILE_PNL, coins: [] };
  return url.pathname.endsWith("/trades") ? { trades: [found(3_000), found(1_000)], next_before: null } : null;
}

async function open(t: TestContext, node: React.ReactNode, state: Partial<typeof server> = {}) {
  Object.assign(server, { since: 2_000, shares: true, down: false, name: "nova" }, state);
  trades.splice(0, Infinity, 3_000, 1_000);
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
  return { page, client, text: () => page.textContent!.replace(/\s+/g, " "), rows: () => page.querySelectorAll("ol li").length };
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

const again = (client: Awaited<ReturnType<typeof open>>["client"], what: (key: readonly unknown[]) => boolean) =>
  act(async () => { await client.refetchQueries({ predicate: ({ queryKey }) => what(queryKey) }); await settleQueries(client); });

// Fails if the name the wallet had at the launch, once read, still stands over a trade made after it was taken back.
test("a trade made after the name was taken back takes the name off the earlier ones too", async t => {
  const { client, text, rows } = await open(t, <><TraderName trader={{ address: wallet, name: "nova" }} /><TraderBody trader={{ address: wallet, name: "nova" }} /></>, { since: 0 });
  await waitFor(() => rows() === 2, "both trades");
  server.since = Infinity;
  trades.unshift(Date.now());
  await again(client, ([kind]) => kind !== "trader-names" && kind !== "trader-profiles");
  await waitFor(() => rows() === 3 && !/nova/.test(text()), "all three trades, under the address");
});

// Fails if an open panel goes on saying whose wallet it was.
test("a panel open under a name is about the address once the wallet is no longer theirs", async t => {
  const { client, text, rows } = await open(t, <><TraderName trader={{ address: wallet, name: "nova" }} /><TraderBody trader={{ address: wallet, name: "nova" }} /></>, { since: 0 });
  await waitFor(() => rows() === 2, "both trades");
  assert.match(text(), /nova/);
  server.since = Infinity;
  await again(client, ([kind, what]) => kind === "trader-profiles" && what === "person");
  await waitFor(() => !/nova/.test(text()), "the name to go");
  assert.match(text(), /0x2222/);
  assert.equal(rows(), 2, "an address keeps all that it did");
});

test("nothing stands under a name while the names cannot be read", async t => {
  const { text, rows } = await open(t, <TraderBody trader={{ address: wallet, name: "nova" }} />, { down: true });
  await waitFor(() => /couldn’t load/.test(text()), "that the names did not load");
  assert.equal(rows(), 0);
});

// Fails if a name the list drew before it was taken back still says whose trade it is, or the panel then says there were none.
for (const down of [false, true]) test(`trades of the page stand under a name only on the server's word${down ? ", and say so when it cannot be had" : ""}`, async t => {
  const row = (at: number): TradeRowFacts => ({
    position: String(at), side: "buy", timestampMs: at, value: "$50", usd: "50", at: null, did: null, coins: { atoms: "100", decimals: 0, symbol: "PICO" }, paid: null,
    profile: { callsign: "nova", avatarUrl: null }, wallet, digest: null, explorer: null,
  });
  const drawn = [row(3_000), row(1_000)], same = (facts: TradeRowFacts) => facts;
  function Page() {
    const trader = useInspection()?.trader, inspect = useContext(InspectWallet);
    usePublishTrades(drawn, same);
    useEffect(() => { if (!trader) inspect?.select(wallet, "nova"); }, [trader, inspect]);
    return null;
  }
  const { text, rows } = await open(t, <Page />, { shares: false, down });
  await waitFor(() => down ? /couldn’t load/.test(text()) : rows() === 1, "what the server says");
  assert.equal(rows(), down ? 0 : 1);
});

// Fails if figures that count a trade nobody said is theirs stand under their name.
test("no figures stand under a name while its newest trade cannot be checked", async t => {
  const { client, text } = await open(t, <TraderBody trader={{ address: wallet, name: "nova" }} />, { since: 0 });
  await waitFor(() => /holds now/.test(text()), "their figures");
  server.down = true;
  trades.unshift(Date.now());
  await again(client, ([kind]) => kind !== "trader-names" && kind !== "trader-profiles");
  await waitFor(() => /couldn’t load/.test(text()), "that the names did not load");
  assert.doesNotMatch(text(), /holds now|Avg buy/);
});

function Table() {
  return useSearchesTrades() ? <FoundTrades headOf={() => "9:1:0:0"} units={{ symbol: "PICO", decimals: 0, quote: { symbol: "SUI", decimals: 9 } }} explorer={null} sample={[]} /> : null;
}

for (const [name, since, count, says, typed = name] of [["nova", 2_000, 1, "leaves out what the wallet did before it was theirs"], ["cafe", 2_000, 1, "that an address could have in it does so as well"], ["222", 2_000, 2, "that is also part of the address finds all that address did"],
  ["222", 2_000, 1, "after an @ is not looked for in addresses", "@222"], ["nova", 0, 2, "finds every trade of a wallet that was always theirs"]] as const) test(`a search for a name ${says}`, async t => {
  const { page, rows } = await open(t, <><TradeFilters active /><Table /></>, { since, name });
  await act(async () => [...page.querySelectorAll<HTMLElement>("button")].find(button => button.getAttribute("aria-label") === "Find a trader")!.click());
  await act(async () => {
    const field = page.querySelector<HTMLInputElement>('input[type="search"]')!;
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(field, typed);
    field.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
  await waitFor(() => rows() > 0, "their trades");
  assert.equal(rows(), count);
});
