import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { TRADER_PROFILES_PATH } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { SMART_MONEY_PATH } from "@blast/core/modules/social/contracts/smart-money.ts";
import { PROFILE_PNL } from "../../../../test/fixtures/social/profile/pnl-fixtures.ts";
import { allInView } from "../../../../test/fixtures/lib/in-view.testing.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import type { ChartTraderMarks } from "../chart/chart-focus.ts";
import type { TradeRowFacts } from "./TradeRow.tsx";

const dom = installTestDom();
const { act, useContext, useEffect, useState } = await import("react");
const { InspectWallet } = await import("#web/components/blast-ui/blocks/coin/inspect-wallet.ts");
const { createRoot } = await import("react-dom/client");
const { TradeInspection } = await import("./TradeInspection.tsx");
const { useStillTheirs } = await import("./trader-names.ts");
const { useAppQueryClient } = await import("#web/lib/query/provider.tsx");
const { askFacesAgain, traderQueryKey } = await import("./trader-profiles.ts");
const { TradeFilters } = await import("./TradeFilters.tsx");
const { TraderBody, TraderName } = await import("./TraderPanel.tsx");
const { FoundTrades, useSearchesTrades } = await import("./FoundTrades.tsx");
const { useInspection, usePublishTrades } = await import("./trade-view.ts");
const { ChartTrader } = await import("../chart/chart-focus.ts");
const { onlineManager } = await import("@tanstack/react-query");
const { setShellPref } = await import("#web/components/blast-ui/use-shell-prefs.ts");
const { SocialAccountContext } = await import("#web/components/social/use-social-account.ts");
const { setPageReader } = await import("#web/components/social/page-reader.ts");
const { askTradesAgain } = await import("./pad-trades.ts");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");

/** The coin launched at 500 and the wallet traded at 1000 and at 3000. It is nova's now: `since` says from when. */
const LAUNCHED = 500, wallet = "0x" + "2".repeat(64), launch = "0x" + "1".repeat(64), coin = launch + "::pico::PICO";
const server = { since: 2_000, shares: true, down: false, /** No request gets through. */ offline: false, name: "nova", /** What the names say of their portfolio. */ portfolio: true, /** The wallet’s owner and the reader: one blocked the other. Only the answer that a shared cache keeps, which knows no reader, still says the name. */ blocked: false, /** Nobody can say who made one trade, though a search by name still can. */ mute: false, /** The names wait for this. */ wait: null as Promise<void> | null };
const cafe = "0x" + "cafe".padStart(64, "1");
const WHALE: readonly TradeRowFacts[] = [{
  position: "3000", side: "buy", timestampMs: 3_000, value: "$50", usd: "50", at: null, did: null, coins: { atoms: "100", decimals: 0, symbol: "PICO" }, paid: null,
  profile: null, wallet, digest: null, explorer: null, tags: ["whale"], tagged: "Whale. Trade of $12,401 · whale size $10,000",
}];

const trades: number[] = [];
/** What it holds, and made. */
const ASSET = { ...PROFILE_PNL.assets[0]!, coin_type: coin, symbol: "PICO", tracked_balance: "900", total_usd: "80.00" };
const HOLDING = { coin_type: coin, symbol: "PICO", decimals: 0, balance: "900", value_usd: "120.00", basis_usd: null, basis_complete: false, pnl_usd: null, pnl_multiple: null };

const UNITS = { symbol: "PICO", decimals: 0, quote: { symbol: "SUI", decimals: 9 } } as const;
const total = (kind: string) => ({ kind, decimals: 0, coin_atoms: "100", quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9, quote_atoms: "1", usd_value: "50.00", count: 1, gross: false });
const fill = (at: number) => ({
  id: String(at), digest: "5".repeat(43) + "6", timestamp_ms: String(at), kind: "trade_buy", coin_type: coin, symbol: "PICO", decimals: 0, coin_atoms: "100", quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9,
  quote_atoms: "1", usd_value: "50.00", settlement: "wallet", venue: "blast_curve",
});
const found = (at: number, trader = wallet) => ({
  cursor: `${at}-1-0`, timestamp_ms: at, digest: "d" + at, venue: "curve", trader, side: "buy", quote_amount: "10", coin_amount: "100", amount_usd: "50.00", action: "buy_more", sold_bps: null, held: "100", labels: [], history_known: true,
});

const whose = (address: string, timestampMs: number) =>
  address === wallet && timestampMs >= server.since ? { callsign: server.name, avatarUrl: null, ...(server.portfolio && { sharesPortfolio: true }) } : null;

/** Who made one trade. A shared cache keeps this answer, so it says who and not whether they show their portfolio. */
function ofTrade(at: string) {
  if (server.mute) return undefined;
  const named = whose(at === "2500" ? cafe : wallet, Number(at));
  return named && { callsign: named.callsign, avatarUrl: null };
}

/** Undefined where the server does not answer. */
function answer(url: URL): object | null | undefined {
  if (url.pathname === TRADER_PROFILES_PATH) {
    if (server.down) return undefined;
    const asked = JSON.parse(url.searchParams.get("traders")!) as { address: string; timestampMs: number }[];
    return Object.fromEntries(asked.map(({ address, timestampMs }) => [`${address}:${timestampMs}`, server.blocked ? null : whose(address, timestampMs)]));
  }
  // A curve trade is asked about by its own place.
  const [, at] = /^\/api\/social\/home\/trade\/(\d+):1:0:0\/trader$/.exec(url.pathname) ?? [];
  if (at) return ofTrade(at);
  if (url.pathname === SMART_MONEY_PATH) return { asOfMs: 1, checkpoint: "1", trades: [], next: null, wallets: [], accountWallets: [wallet] };
  if (url.pathname === "/api/social/search") return { query: server.name, presales: [], people: [{ callsign: server.name, display_name: null, avatar_url: null, verified: false }], as_of: { checkpoint: 1, timestamp_ms: 1, lag_ms: 0 } };
  if (url.pathname === `/api/social/wallets/${wallet}/trades`) return { address: wallet, scope: "indexed_blast_trades", market_through: "1", receipts_through: "1", next: null, trades: trades.map(fill), summary: [total("trade_buy"), total("trade_sell")] };
  if (url.pathname === `/api/social/wallets/${wallet}`) return { address: wallet, callsign: server.shares ? server.name : null, pnl: { ...PROFILE_PNL, assets: [ASSET] }, coins: [HOLDING] };
  if (!url.pathname.endsWith("/trades")) return undefined;
  const by = url.searchParams.get("trader");
  return { trades: [found(3_000), found(2_500, cafe), found(1_000)].filter(({ trader }) => !by || trader === by), next_before: null };
}

async function open(t: TestContext, node: React.ReactNode, state: Partial<typeof server> = {}, around: (page: React.ReactNode) => React.ReactNode = page => page) {
  Object.assign(server, { since: 2_000, shares: true, down: false, offline: false, name: "nova", portfolio: true, blocked: false, mute: false, wait: null }, state);
  trades.splice(0, Infinity, 3_000, 1_000);
  askTradesAgain();
  askFacesAgain();
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    if (server.offline) throw new TypeError("Failed to fetch");
    const url = new URL(String(input), "https://blast.test");
    if (url.pathname === TRADER_PROFILES_PATH) await server.wait;
    const body = answer(url);
    return body !== undefined ? Response.json(body) : Response.json({}, { status: 503 });
  });
  const page = dom.document.createElement("div");
  page.dataset.blastUi = "";
  dom.document.body.append(page);
  const client = createTestQueryClient(), root = createRoot(page);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); page.remove(); askTradesAgain(); });
  await act(async () => root.render(withQueryClient(client, around(<TradeInspection coin={coin} launch={launch} launchedMs={LAUNCHED} dev={null}>{node}</TradeInspection>))));
  if (!server.wait) await act(async () => settleQueries(client));
  return { page, client, text: () => page.textContent!.replace(/\s+/g, " "), rows: () => page.querySelectorAll("ol li").length };
}

// Each test is a visit of its own: a list opens again as it was left.
test.beforeEach(() => window.history.replaceState(null, "", "/"));

test("a wallet opened by its address shows every trade, and never whose it is now", async t => {
  const { text, rows } = await open(t, <TraderBody trader={{ address: wallet, name: "0x2222…2222" }} />);
  await waitFor(() => rows() === 2, "both trades");
  assert.match(text(), /Bought/);
  assert.doesNotMatch(text(), /nova/);
});

// Fails if a wallet opened by its address says what it holds or made before anybody has said whose it is, or where nobody can.
test("a wallet opened by its address tells no more than its trades until the server says whose it is", async t => {
  let say = () => {}, marks: ChartTraderMarks | null = null;
  const wait = new Promise<void>(resolve => { say = resolve; }), figures = /\$120|\$80|12,401/;
  const { client, text } = await open(t, <Opened name="0x2222…2222" tell={next => { marks = next ?? marks; }} />, { wait, down: true });
  const told = () => JSON.stringify([text(), marks?.averageBuyUsd]);
  await waitFor(() => /0x2222/.test(text()) && client.getQueryState(["social", "wallet", wallet])?.status !== "pending", "the panel, before the answer");
  assert.doesNotMatch(told(), figures);
  await act(async () => { say(); server.wait = null; await settleQueries(client); });
  await waitFor(() => /Try again/.test(text()), "a way to ask again");
  assert.doesNotMatch(told(), figures);
  assert.equal(marks!.averageBuyUsd, null);
  server.down = false;
  await again(client, ([kind, what]) => kind === "trader-profiles" && what === "person");
  await waitFor(() => /\$120.*Profit .*\$80/.test(text()) && marks?.averageBuyUsd === "0.5", "what the wallet holds and made");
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

// Fails if a name whose first check failed stands until one succeeds.
test("a trader opened while the names cannot be read is the address, until they can", async t => {
  const { client, text, rows } = await open(t, <><TraderName trader={{ address: wallet, name: "nova" }} /><TraderBody trader={{ address: wallet, name: "nova" }} /></>, { down: true });
  await waitFor(() => /0x2222/.test(text()) && /Try again/.test(text()), "the address, and a way to ask again");
  assert.doesNotMatch(text(), /nova|holds now|Bought|\$/);
  server.down = false;
  await again(client, ([kind]) => kind === "trader-profiles");
  await waitFor(() => rows() === 1 && /nova/.test(text()), "the name, and what is theirs");
});

// Fails if a name the list drew before it was taken back still says whose trade it is, or a trade opened from the panel tells what they keep to themselves.
test("trades of the page stand under a name only on the server's word, without what they hold or made", async t => {
  const row = (at: number): TradeRowFacts => ({
    position: String(at), side: "buy", timestampMs: at, value: "$50", usd: "50", at: null, did: { word: "Sold all", tells: true, note: "+$60 (+150%)", noteTells: true }, coins: { atoms: "100", decimals: 0, symbol: "PICO" }, paid: null,
    profile: null, wallet, digest: null, explorer: null,
  });
  const drawn = [row(3_000), row(1_000)], same = (facts: TradeRowFacts) => facts;
  function Page() {
    const trader = useInspection()?.trader, inspect = useContext(InspectWallet);
    usePublishTrades(drawn, same);
    useEffect(() => { if (!trader) inspect?.select(wallet, "nova"); }, [trader, inspect]);
    return null;
  }
  const { page, text, rows } = await open(t, <Page />, { shares: false, portfolio: false });
  await waitFor(() => rows() === 1 && /nova/.test(text()), "what the server says");
  await act(async () => page.querySelector<HTMLElement>('ol li button[aria-haspopup="dialog"]')!.click());
  const details = () => dom.document.querySelector("[role=dialog]")?.textContent ?? "";
  await waitFor(() => /100 PICO/.test(details()), "the trade in full");
  assert.doesNotMatch(details(), /Sold all|60/);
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

// Fails if what somebody made stands beside their name while their newest trade is not known to be theirs yet.
test("an opened trader's profit waits until their newest trade is known to be theirs", async t => {
  const { client, text } = await open(t, <TraderBody trader={{ address: wallet, name: "nova" }} />, { since: 0 });
  await waitFor(() => /\$120.*Profit .*\$80/.test(text()), "what they hold and made");
  let say = () => {};
  server.wait = new Promise(resolve => { say = resolve; });
  trades.unshift(Date.now());
  await act(async () => { await client.refetchQueries({ predicate: ({ queryKey: [kind] }) => kind !== "trader-names" && kind !== "trader-profiles" }); });
  await waitFor(() => !/\$120/.test(text()), "their figures to wait");
  assert.doesNotMatch(text(), /Profit|\$80/);
  await act(async () => say());
  await waitFor(() => /\$120.*Profit .*\$80/.test(text()), "what they hold and made");
});

// Fails if a trade in the list, or one opened from it, goes on telling what its trader holds, by name, after they stopped showing it.
test("a named trade says what they hold only while they show their portfolio", async t => {
  allInView(t);
  const { client, page } = await open(t, <FoundTrades headOf={() => "9:1:0:0"} units={UNITS} explorer={null} sample={[]} />, { since: 0 });
  const theirs = () => [...page.querySelectorAll("ol li")].map(row => row.textContent!).filter(row => row.includes("nova"));
  await waitFor(() => theirs().filter(row => row.includes("holds")).length === 2, "who made them, and what they hold");
  const details = () => dom.document.querySelector("[role=dialog]")?.textContent ?? "";
  await act(async () => page.querySelector<HTMLElement>('ol li button[aria-haspopup="dialog"]')!.click());
  await waitFor(() => /holds/.test(details()), "the trade in full");
  server.portfolio = false;
  await again(client, names);
  await waitFor(() => theirs().every(row => !row.includes("holds")) && /Bought/.test(details()) && !/holds/.test(details()), "what they hold to go, from the open trade too");
  assert.equal(theirs().length, 2, "the trades are still theirs");
});

// Fails if anything on the page tells somebody that a wallet is a person's whom they blocked, or who blocked them: it is shown as any wallet that is nobody's.
test("a blocked person's wallet looks like any that is nobody's, in the list, the trade in full and the panel", async t => {
  allInView(t);
  const { page } = await open(t, <FoundTrades headOf={() => "9:1:0:0"} units={UNITS} explorer={null} sample={[]} />, { since: 0, blocked: true });
  const rows = () => [...page.querySelectorAll<HTMLElement>("ol li")];
  await waitFor(() => rows().length === 3 && rows().every(row => /holds/.test(row.textContent!)), "what each wallet holds");
  assert.doesNotMatch(dom.document.body.innerHTML, /nova/);
  /** What is drawn, without what differs between any two wallets or trades: the address, its colour and the time. */
  const plain = (node: Element, address: string) => node.outerHTML.replaceAll(address, "WALLET").replaceAll(`${address.slice(0, 6)}…${address.slice(-4)}`, "SHORT")
    .replace(/ style="[^"]*"| (?:id|for|aria-labelledby|aria-describedby|data-tone|data-stat|datetime|title|data-position)="[^"]*"/g, "").replace(/<time.*?<\/time>/g, "TIME").replace(/<svg.*?<\/svg>/g, "");
  const [theirs, nobodys] = rows();
  assert.equal(plain(theirs!, wallet), plain(nobodys!, cafe));
  const full = async (row: HTMLElement) => {
    await act(async () => row.querySelector<HTMLElement>('button[aria-haspopup="dialog"]')!.click());
    await waitFor(() => /Bought/.test(dom.document.querySelector("[role=dialog]")?.textContent ?? ""), "the trade in full");
    const dialog = dom.document.querySelector("[role=dialog]")!;
    assert.equal(dialog.querySelector('a[href*="/@"], img'), null);
    return dialog;
  };
  const details = await full(theirs!);
  await waitFor(() => /holds/.test(details.textContent!), "the wallet's public figures, as for any wallet");
});

test("a blocked person's wallet opened from the page is an address, with no name, picture or link to them", async t => {
  const { page, text } = await open(t, <><TraderName trader={{ address: wallet, name: "0x2222…2222" }} /><TraderBody trader={{ address: wallet, name: "0x2222…2222" }} /></>, { since: 0, blocked: true });
  await waitFor(() => /\$120/.test(text()), "what the wallet holds");
  assert.doesNotMatch(page.innerHTML, /nova|href="[^"]*\/@|<img/);
});

// Fails if a wallet that was nobody's keeps its figures, in the list or in a trade opened from it, while nobody can say whose it is by now.
test("a trade that was nobody's says what the wallet holds only for six minutes after the last answer", async t => {
  allInView(t);
  const { client, page } = await open(t, <FoundTrades headOf={() => "9:1:0:0"} units={UNITS} explorer={null} sample={[]} />, { since: Infinity });
  const holding = () => [...page.querySelectorAll("ol li")].filter(row => row.textContent!.includes("holds")).length;
  await waitFor(() => holding() === 3, "what each wallet holds");
  const details = () => dom.document.querySelector("[role=dialog]")?.textContent ?? "";
  await act(async () => page.querySelector<HTMLElement>('ol li button[aria-haspopup="dialog"]')!.click());
  await waitFor(() => /holds/.test(details()), "the trade in full");
  server.down = server.mute = true;
  const at = Date.now() + 361_000;
  t.mock.method(Date, "now", () => at);
  await again(client, names);
  await waitFor(() => holding() === 0 && /Bought/.test(details()) && !/holds/.test(details()), "the holdings to go");
});

// Fails if a wallet that was nobody's is never asked about again: whoever set up their account since keeps what they hold to themselves.
test("a trade that was nobody's takes the name it has by now, without what they keep to themselves", async t => {
  allInView(t);
  const { client, page } = await open(t, <FoundTrades headOf={() => "9:1:0:0"} units={UNITS} explorer={null} sample={[]} />, { since: Infinity });
  const theirs = () => [...page.querySelectorAll("ol li")].map(row => row.textContent!).filter(row => row.includes("nova"));
  await waitFor(() => [...page.querySelectorAll("ol li")].every(row => row.textContent!.includes("holds")), "what each wallet holds");
  Object.assign(server, { since: 0, portfolio: false });
  await again(client, names);
  await waitFor(() => theirs().length === 2 && theirs().every(row => !row.includes("holds")), "their name on both trades");
});

/** Looks for them by name. */
function Look() {
  const view = useInspection();
  useEffect(() => { if (view && !view.filters.find) view.apply({ ...view.filters, find: "@nova" }); }, [view]);
  return <FoundTrades headOf={() => "9:1:0:0"} units={UNITS} explorer={null} sample={[]} />;
}

// Fails if a trade found by its maker's name shows what they hold because the row's own question failed.
for (const portfolio of [false, true]) test(`a trade found by name whose own lookup fails ${portfolio ? "goes by the search's answer" : "says nothing they keep to themselves"}`, async t => {
  allInView(t);
  const { page, rows } = await open(t, <Look />, { since: 0, mute: true, portfolio });
  await waitFor(() => rows() === 2 && [...page.querySelectorAll("ol li")].every(row => /nova.*\$50/.test(row.textContent!)), "both trades, under the name");
  assert.equal([...page.querySelectorAll("ol li")].filter(row => row.textContent!.includes("holds")).length, portfolio ? 2 : 0);
});

const names = ([kind]: readonly unknown[]) => kind === "trader-names";

// Fails if trades from before they linked the wallet again, under the same name, go on being theirs.
test("a wallet unlinked and linked again takes the name off the trades in between", async t => {
  allInView(t);
  const { client, page } = await open(t, <FoundTrades headOf={() => "9:1:0:0"} units={UNITS} explorer={null} sample={[]} />, { since: 0 });
  const theirs = () => [...page.querySelectorAll("ol li")].filter(row => row.textContent!.includes("nova")).map(row => row.getAttribute("data-stat"));
  await waitFor(() => theirs().length === 2, "who made them");
  server.since = 2_000;
  await again(client, names);
  await waitFor(() => theirs().join() === "3000:1:0:0", "the older trade to be nobody's");
});

// Fails if only a wallet's newest trade is asked about again: it is still theirs.
test("an opened trader who linked the wallet again keeps only the trades since", async t => {
  const { client, text, rows } = await open(t, <TraderBody trader={{ address: wallet, name: "nova" }} />, { since: 700 }, node => { trades.splice(0, Infinity, 3_000, 1_500, 1_000); return node; });
  await waitFor(() => rows() === 3, "every trade since they linked it");
  server.since = 2_000;
  // What the page asks by itself: the trades asked about on a clock, and no others.
  await act(async () => {
    await Promise.all(client.getQueryCache().findAll({ queryKey: ["trader-names"] }).filter(query => query.observers.some(({ options: { refetchInterval: every } }) => every)).map(query => query.fetch()));
    await settleQueries(client);
  });
  await waitFor(() => rows() === 1, "only the trade since");
  assert.match(text(), /Only their trades since they shared this wallet/);
});

// Fails if their figures wait for the wallet page to say, a while later, that they stopped showing them.
test("an opened trader's figures go with the first answer that says they stopped showing their portfolio", async t => {
  const { client, text } = await open(t, <TraderBody trader={{ address: wallet, name: "nova" }} />, { since: 0 });
  await waitFor(() => /\$120.*Profit .*\$80/.test(text()), "what they hold and made");
  server.portfolio = false;
  await again(client, ([kind, what]) => kind === "trader-profiles" && what === "person");
  await waitFor(() => !/holds now|Profit|\$80/.test(text()), "their figures to go");
});

// Fails if whoever signs in, or out, still sees who the last reader was told somebody is: those two may have blocked each other.
test("no name or figure under it outlives the reader it was told to", async t => {
  allInView(t);
  const { client, page, text } = await open(t, <><TraderName trader={{ address: wallet, name: "nova" }} /><TraderBody trader={{ address: wallet, name: "nova" }} /><FoundTrades headOf={() => "9:1:0:0"} units={UNITS} explorer={null} sample={[]} /></>, { since: 0 });
  setPageReader(client, null);
  t.after(() => setPageReader(client, null));
  await waitFor(() => /nova.*\$120.*Profit .*\$80/.test(text()) && [...page.querySelectorAll("ol li")].some(row => /nova.*holds/.test(row.textContent!)), "who it is, and what they hold");
  let say = () => {};
  server.wait = new Promise(resolve => { say = resolve; });
  server.since = Infinity;
  await act(async () => setPageReader(client, "did:privy:other", async () => "other"));
  await waitFor(() => !/\$120|\$80|holds/.test(text()), "their figures to go before the next answer");
  await act(async () => { say(); server.mute = true; });
  await waitFor(() => !/nova/.test(text()) && /0x2222/.test(text()), "the address");
});

// Fails if a session that the server refuses, or a reader nobody knows yet, leaves the names of the last one for the six minutes of a read that merely fails.
for (const how of ["refused", "not known"] as const) test(`names and figures go at once when who reads is ${how}`, async t => {
  allInView(t);
  const { client, text } = await open(t, <><TraderName trader={{ address: wallet, name: "nova" }} /><TraderBody trader={{ address: wallet, name: "nova" }} /></>, { since: 0 });
  await act(async () => setPageReader(client, "did:privy:one", async () => "one"));
  t.after(() => setPageReader(client, null));
  await waitFor(() => /nova.*\$120.*Profit .*\$80/.test(text()), "who it is, and what they hold");
  const answers = globalThis.fetch;
  let asks = 0;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    if (new URL(String(input), "https://blast.test").pathname !== TRADER_PROFILES_PATH) return answers(input);
    asks++;
    return Response.json({ error: { code: how === "refused" ? "unauthorized" : "service_unavailable", message: "" } }, { status: how === "refused" ? 401 : 503 });
  });
  if (how === "refused") await again(client, names);
  else await act(async () => setPageReader(client, undefined));
  await waitFor(() => !/nova|\$120|\$80/.test(text()), "the name and the figures to go");
  if (how === "refused") await act(async () => settleQueries(client));
  assert.ok(how === "refused" ? asks < 12 : asks === 0, `a refusal clears once, and nobody is asked for an unknown reader: ${asks} asks`);
});

// Fails if a name stands, or figures under it, once nobody could confirm it for six minutes.
test("an opened trader's name and figures go once the name could not be confirmed for six minutes", async t => {
  const { client, text } = await open(t, <><TraderName trader={{ address: wallet, name: "nova" }} /><TraderBody trader={{ address: wallet, name: "nova" }} /></>, { since: 0 });
  await waitFor(() => /nova.*\$120.*Profit .*\$80/.test(text()), "who it is, and what they hold");
  server.down = true;
  const at = Date.now() + 361_000;
  t.mock.method(Date, "now", () => at);
  await again(client, ([kind]) => names([kind]) || kind === "trader-profiles");
  await waitFor(() => !/nova/.test(text()) && /0x2222/.test(text()), "the address");
  assert.doesNotMatch(text(), /holds now|Profit|\$120/, "nobody said it is nobody's");
});

// Fails if a panel opened as the viewer's own goes on saying "You" of that wallet to whoever signs in next.
test("the viewer's own open panel closes once the account is somebody else's", async t => {
  let sign: (wallets: readonly string[]) => void = () => {};
  function Account({ children }: Readonly<{ children: React.ReactNode }>) {
    const [wallets, setWallets] = useState<readonly string[]>([wallet]);
    useEffect(() => { sign = setWallets; }, []);
    return <SocialAccountContext value={{ account: { callsign: "me", wallets: wallets.map(address => ({ address })) } } as never}>{children}</SocialAccountContext>;
  }
  function Panel() {
    const trader = useInspection()?.trader, inspect = useContext(InspectWallet);
    return <><button type="button" onClick={() => inspect?.select(wallet, "You")}>Open</button>{trader ? <TraderName trader={trader} /> : "Nobody is open"}</>;
  }
  const { page, text } = await open(t, <Panel />, {}, node => <Account>{node}</Account>);
  await act(async () => page.querySelector("button")!.click());
  assert.match(text(), /You/);
  await act(async () => sign([wallet, cafe]));
  assert.match(text(), /You/, "one more wallet changes nothing");
  await act(async () => sign([cafe]));
  assert.match(text(), /Nobody is open/);
});

/** The page's list holds one trade of the wallet's, and its panel is opened from it under `name`. */
function Opened({ name, tell }: Readonly<{ name: string; tell?: (marks: ChartTraderMarks | null) => void }>) {
  const trader = useInspection()?.trader, inspect = useContext(InspectWallet), marks = useContext(ChartTrader);
  usePublishTrades(WHALE, facts => facts);
  useEffect(() => { if (!trader) inspect?.select(wallet, name); }, [trader, inspect, name]);
  useEffect(() => tell?.(marks), [tell, marks]);
  return null;
}

// Fails if the viewer's own panel tells the chart, or says beside their wallet, what they hide.
test("with balances hidden, the viewer's own panel tells the chart when they traded and no amount", async t => {
  t.after(() => act(async () => setShellPref("amountsHidden", false)));
  let marks: ChartTraderMarks | null = null;
  const tell = (next: ChartTraderMarks | null) => { marks = next; };
  const { page, text } = await open(t, <Opened name="0x2222…2222" tell={tell} />, {}, node => <SocialAccountContext value={{ account: { callsign: "me", wallets: [{ address: wallet }] } } as never}>{node}</SocialAccountContext>);
  await waitFor(() => marks?.averageBuyUsd === "0.5", "their trades and average on the chart");
  await act(async () => setShellPref("amountsHidden", true));
  await waitFor(() => marks?.fills.length === 2 && marks.averageBuyUsd === null, "their trades without the average");
  const { averageBuyUsd, fills } = marks!;
  assert.deepEqual([averageBuyUsd, ...fills.flatMap(({ usd, tokens }) => [usd, tokens])], [null, null, null, null, null]);
  assert.match(text(), /Whale\./);
  assert.doesNotMatch(page.outerHTML, /12,401|\$50|100 PICO/);
});

// Fails if a trader opened without a connection loads for ever, or is said to keep their portfolio to themselves.
test("a trader opened offline says their trades did not load, and shows them once it is back", async t => {
  t.after(() => onlineManager.setOnline(true));
  onlineManager.setOnline(false);
  const { page, text, rows } = await open(t, <Opened name="nova" />, { since: 0, offline: true });
  await waitFor(() => /couldn’t load/.test(text()), "that nothing loaded");
  assert.ok([...page.querySelectorAll("button")].some(button => button.textContent === "Try again"));
  assert.doesNotMatch(text(), /don’t show their portfolio/);
  server.offline = false;
  await act(async () => onlineManager.setOnline(true));
  await waitFor(() => rows() === 2, "their trades");
});

function Table() {
  return useSearchesTrades() ? <FoundTrades headOf={() => "9:1:0:0"} units={UNITS} explorer={null} sample={[]} /> : null;
}

for (const [name, since, count, says, typed = name] of [["nova", 2_000, 1, "leaves out what the wallet did before it was theirs"], ["cafe", 2_000, 2, "that an address could have in it does so as well, and finds that address"], ["cafe", 2_000, 1, "after an @ finds that name alone", "@cafe"], ["cafe", 2_000, 0, "in part after an @ finds nobody", "@caf"], ["222", 2_000, 2, "that is also part of the address finds all that address did"],
  ["222", 2_000, 1, "after an @ is not looked for in addresses", "@222"], ["nova", 0, 2, "finds every trade of a wallet that was always theirs"]] as const) test(`a search for a name ${says}`, async t => {
  const { client, page, rows } = await open(t, <><TradeFilters active /><Table /></>, { since, name });
  await act(async () => [...page.querySelectorAll<HTMLElement>("button")].find(button => button.getAttribute("aria-label") === "Find a trader")!.click());
  await act(async () => {
    const field = page.querySelector<HTMLInputElement>('input[type="search"]')!;
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(field, typed);
    field.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
  await waitFor(() => count ? rows() === count : /Nobody named/.test(page.textContent!), "their trades");
  await act(async () => settleQueries(client));
  assert.equal(rows(), count);
});

/** The newest trades of a busy coin, each under a name. */
function Named({ count }: Readonly<{ count: number }>) {
  return Array.from({ length: count }, (_, i) => <p key={i}><OneNamed timestampMs={3_000 + i} /></p>);
}
function OneNamed({ timestampMs }: Readonly<{ timestampMs: number }>) {
  // Its own answer, which a shared cache keeps, came just now.
  const client = useAppQueryClient(), trader = { address: busy, timestampMs };
  if (!client.getQueryData(traderQueryKey(trader))) client.setQueryData(traderQueryKey(trader), { [`${busy}:${timestampMs}`]: NOVA });
  const who = useStillTheirs({ wallet: busy, timestampMs }, NOVA);
  return who === undefined ? "not known" : `${who?.callsign} ${who?.sharesPortfolio}`;
}
const busy = "0x" + "b".repeat(64);
const NOVA = { callsign: "nova", avatarUrl: null };

// Fails if each named trade that arrives costs a read of this reader's own.
test("named trades that keep arriving are asked about together, and keep the name meanwhile", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const reads: number[] = [];
  let show: (count: number) => void = () => {};
  function Arriving() {
    const [count, setCount] = useState(1);
    useEffect(() => { show = setCount; }, []);
    return <Named count={count} />;
  }
  askFacesAgain();
  t.after(askFacesAgain);
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const asked = JSON.parse(new URL(String(input), "https://blast.test").searchParams.get("traders")!) as { address: string; timestampMs: number }[];
    // An ask of an earlier test may still be on its way.
    const own = asked.filter(({ address }) => address === busy);
    if (own.length) reads.push(own.length);
    return Response.json(Object.fromEntries(asked.map(({ address, timestampMs }) => [`${address}:${timestampMs}`, { ...NOVA, sharesPortfolio: true }])));
  });
  const page = dom.document.createElement("div"), client = createTestQueryClient(), root = createRoot(page);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); });
  const pass = (ms: number) => act(async () => { t.mock.timers.tick(ms); for (let i = 0; i < 5; i++) await new Promise(setImmediate); });
  await act(async () => root.render(withQueryClient(client, <Arriving />)));
  await pass(1);
  assert.deepEqual(reads, [1], "the first is asked at once");
  for (let count = 2; count <= 10; count++) {
    await act(async () => show(count));
    await pass(1_000);
  }
  assert.deepEqual(reads, [1]);
  assert.equal(page.textContent, "nova true" + "nova undefined".repeat(9), "the name stands, without what may stand beside it");
  await pass(15_000);
  assert.deepEqual(reads, [1, 9]);
  await pass(1);
  assert.match(page.textContent!, /^(nova true){10}$/);
  // However many trades a second there are, a tab sends no more than this.
  await act(async () => show(35));
  await pass(1_000);
  assert.deepEqual(reads, [1, 9]);
  await pass(15_000);
  assert.deepEqual(reads, [1, 9, 20]);
  await pass(15_000);
  assert.deepEqual(reads, [1, 9, 20, 5]);
});
