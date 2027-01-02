import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { SOCIAL_HOME_HOLDERS_PATH } from "@blast/core/web/contracts/coin-market.ts";
import { SMART_MONEY_PATH } from "@blast/core/web/contracts/smart-money.ts";
import { TRADER_PROFILES_PATH } from "@blast/core/web/contracts/trader-profiles.ts";
import { PROFILE_PNL } from "../../../../test/fixtures/social/profile/pnl-fixtures.ts";
import { allInView } from "../../../../test/fixtures/lib/in-view.testing.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { TradeInspection } = await import("#web/components/launchpad/activity/TradeInspection.tsx");
const { CoinHolders, CoinTraders, RecentTraders } = await import("./CoinPeople.tsx");
const { CurrentMap } = await import("./CurrentMap.tsx");
const { linkedMaps } = await import("#web/components/blast-ui/blocks/coin/linked-maps-code.ts");
await linkedMaps.load();
const { askAgain } = await import("./coin-people.ts");
const { createTestQueryClient, settleQueries, withQueryClient } = await import("#web/lib/query/test-client.ts");

const LAUNCH = "0x" + "1".repeat(64);
const coin = { coinType: LAUNCH + "::pico::PICO", launchId: LAUNCH, symbol: "PICO", decimals: 6 };
const wallet = (n: number) => "0x" + String(n).padStart(4, "7").repeat(16);
const person = (n: number, more: object = {}) => ({ address: wallet(n), balance: "1000000", value_usd: String(1_000 - n), share_bps: "10", profit_usd: "5", profit_bps: "100", ...more });

/** What each read of the Smart Money list, and of somebody's public wallets, answers. */
const smart = { list: [] as string[], of: {} as Record<string, string[]>, /** Who trades in the open and keeps what they hold to themselves. */ hidden: new Set<string>(), /** Since when the wallets are theirs; the coin launched at 500. */ since: 0, /** Nobody can say who has a wallet. */ down: false };

async function open(t: TestContext, node: React.ReactNode, answer: (url: URL) => Response) {
  askAgain();
  const asked: string[] = [], named: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(String(input), "https://blast.test");
    if (url.pathname === SMART_MONEY_PATH) return Response.json({ asOfMs: Date.now(), checkpoint: "1", trades: [], next: null, wallets: url.searchParams.has("leaderboard") ? smart.list.map(address => ({ wallet: address, callsign: null, avatarUrl: null, smart: true })) : [], accountWallets: smart.of[url.searchParams.get("callsign") ?? ""] });
    const about = /^\/api\/social\/wallets\/(0x\w+)$/.exec(url.pathname)?.[1];
    if (about) return Response.json({ address: about, callsign: Object.keys(smart.of).find(name => smart.of[name]!.includes(about) && !smart.hidden.has(name)) ?? null, pnl: PROFILE_PNL, coins: [] });
    if (url.pathname === "/api/social/search") return Response.json({ query: url.searchParams.get("q"), presales: [], as_of: { checkpoint: 1, timestamp_ms: 1, lag_ms: 0 }, people: Object.keys(smart.of).map(callsign => ({ callsign, display_name: null, avatar_url: null, verified: false })) });
    if (url.pathname === TRADER_PROFILES_PATH) {
      named.push(url.search);
      if (smart.down) return Response.json({}, { status: 503 });
      const traders = JSON.parse(url.searchParams.get("traders")!) as { address: string; timestampMs: number }[];
      return Response.json(Object.fromEntries(traders.map(({ address, timestampMs }) => {
        const callsign = timestampMs >= smart.since && Object.keys(smart.of).find(name => smart.of[name]!.includes(address));
        return [`${address}:${timestampMs}`, callsign ? { callsign, avatarUrl: null, sharesPortfolio: !smart.hidden.has(callsign) } : null];
      })));
    }
    if (!/\/pads\/|\/holders$/.test(url.pathname)) return Response.json({}, { status: 404 });
    asked.push(url.pathname.split("/").at(-1) + url.search);
    return answer(url);
  });
  const page = dom.document.createElement("div");
  dom.document.body.append(page);
  const client = createTestQueryClient(), root = createRoot(page);
  t.after(async () => { await act(async () => root.unmount()); client.clear(); page.remove(); });
  await act(async () => root.render(withQueryClient(client, <TradeInspection coin={null} launchedMs={500} dev={null}>{node}</TradeInspection>)));
  await act(async () => settleQueries(client));
  return {
    client, asked, /** The lists' next reads, that much later. */ readAgain: async (after: number) => {
      const at = Date.now() + after;
      t.mock.method(Date, "now", () => at);
      await act(async () => { await client.refetchQueries(); await settleQueries(client); });
    },
    /** The lists' next reads, while every name is still the one read before. */ readLists: () => act(async () => {
      await client.refetchQueries({ predicate: ({ queryKey }) => queryKey.includes("coin-people") });
      await settleQueries(client);
    }),
    /** Each read of who has a wallet now. */ named, text: () => page.textContent!.replace(/\s+/g, " "), rows: () => [...page.querySelectorAll("ol li")],
    /** Types a name, and waits for `found`: who has the name, then what each of their wallets holds. */
    type: async (text: string, found: () => boolean) => {
      await act(async () => {
        const field = page.querySelector<HTMLInputElement>('input[type="search"]')!;
        Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(field, text);
        field.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      });
      await waitFor(found, `what looking for ${text} finds`);
    },
    press: (name: string) => act(async () => {
      [...page.querySelectorAll<HTMLElement>("button")].find(button => (button.getAttribute("aria-label") ?? button.textContent)!.startsWith(name))!.click();
      await settleQueries(client);
    }),
  };
}

// Each test is a visit of its own: a list opens again as it was left.
test.beforeEach(() => window.history.replaceState(null, "", "/"));

test("holders open largest first; a column name puts the whole list in its order, and again turns it over", async t => {
  const { asked, press, rows } = await open(t, <CoinHolders coin={coin} />, () => Response.json({ holders: [person(1), person(2)], total: 2, next_offset: null }));
  assert.equal(rows().length, 2);
  assert.match(asked.at(-1)!, /^holders\?sort=value/);
  await press("Profit");
  assert.match(asked.at(-1)!, /sort=profit/);
  assert.doesNotMatch(asked.at(-1)!, /order=asc/);
  await press("Profit");
  assert.match(asked.at(-1)!, /sort=profit.*order=asc/);
});

// Fails if choosing a filter blanks the list while its answer is on the way, or says there are no holders when a filter left none.
test("a filter keeps the list until its own answer, and says what was not found", async t => {
  const { asked, press, text } = await open(t, <CoinHolders coin={coin} />, url => Response.json(
    url.searchParams.get("pnl") === "loss" ? { holders: [], total: 0, next_offset: null } : { holders: [person(1)], total: 1, next_offset: null }));
  await press("At a loss");
  assert.match(asked.at(-1)!, /pnl=loss/);
  assert.match(text(), /Nobody is at a loss/);
  await press("All");
  assert.doesNotMatch(text(), /Nobody is at a loss/);
});

// Fails if a server from before these reads leaves Holders empty, or offers an order that answer cannot be put in.
test("a server that cannot sort yet still shows the count, with nothing to sort or filter by", async t => {
  const now = Date.now();
  const { asked, rows, text } = await open(t, <CoinHolders coin={coin} />, url => url.pathname === SOCIAL_HOME_HOLDERS_PATH
    ? Response.json({ coin_type: coin.coinType, presale_id: null, decimals: 6, price_usd: null, price_as_of_ms: null, next_rank: null, as_of: { checkpoint: 1, timestamp_ms: now, lag_ms: 0 },
      holders: [{ actor: { type: "address", address: wallet(1), short: "0x7771…7771" }, balance: "5000000", share_bps: 500, value_usd: null, basis_usd: null, basis_complete: false, pnl_usd: null, pnl_multiple: null, average_entry_usd: null, average_buy_usd: null, why: null }] })
    : Response.json({}, { status: 404 }));
  assert.equal(rows().length, 1);
  assert.equal(asked.filter(path => path.startsWith("holders?sort")).length, 1);
  assert.doesNotMatch(text(), /In profit/);
  assert.equal(dom.document.querySelector("button[aria-pressed]"), null);
});

test("traders open by profit over all time, and a period asks for its own ranking", async t => {
  const { asked, press, text } = await open(t, <CoinTraders coin={coin} />, url => Response.json(
    url.searchParams.get("period") === "24h" ? { traders: [], total: 0, next_offset: null } : { traders: [person(1, { rank: 1, balance: "0", last_action: "sell_all", history_known: true })], total: 1, next_offset: null }));
  assert.match(asked[0]!, /^traders\?/);
  assert.match(text(), /Sold all/);
  await press("24h");
  assert.match(asked.at(-1)!, /period=24h/);
  assert.match(text(), /Nobody traded in this period/);
});

// Fails if one period's profit and rank stand under another's name while its own are on their way.
test("a period chosen shows none of the last one's figures while its own are read", async t => {
  let say: (answer: Response) => void = () => {};
  const late = new Promise<Response>(resolve => { say = resolve; });
  const list = (n: number) => Response.json({ traders: [person(n, { rank: 1, profit_usd: String(n), history_known: true })], total: 1, next_offset: null });
  const { client, text, rows } = await open(t, <CoinTraders coin={coin} />, url => (url.searchParams.get("period") === "24h" ? late : list(41)) as Response);
  assert.match(text(), /\$41/);
  await act(async () => [...dom.document.querySelectorAll<HTMLElement>("button")].find(button => button.textContent === "24h")!.click());
  assert.doesNotMatch(text(), /\$41/);
  await act(async () => { say(list(42)); await settleQueries(client); });
  await waitFor(() => rows().length === 1 && /\$42/.test(text()), "the period's own");
});

test("a read that failed says so and can be tried again", async t => {
  let down = true;
  const { press, rows, text } = await open(t, <CoinTraders coin={coin} />, () => down ? new Response(null, { status: 503 }) : Response.json({ traders: [person(1, { rank: 1 })], total: 1, next_offset: null }));
  assert.match(text(), /Top traders unavailable right now/);
  down = false;
  await press("Retry");
  assert.equal(rows().length, 1);
});

// Fails if a coin with too many trades to rank reads as one nobody traded.
test("a ranking an older server declined is unavailable, not empty", async t => {
  const insights = (public_traders: unknown) => (url: URL) => url.pathname === SOCIAL_HOME_HOLDERS_PATH
    ? Response.json({ coin_type: coin.coinType, presale_id: null, decimals: 6, price_usd: null, price_as_of_ms: null, next_rank: null, as_of: { checkpoint: 1, timestamp_ms: Date.now(), lag_ms: 0 }, holders: [], insights: { through_ms: 1, buyers_today: null, public_traders } })
    : Response.json({}, { status: 404 });
  const declined = await open(t, <CoinTraders coin={coin} />, insights(null));
  assert.match(declined.text(), /Top traders unavailable right now/);
  assert.doesNotMatch(declined.text(), /No trades yet/);
  assert.match((await open(t, <CoinTraders coin={coin} />, insights([]))).text(), /No trades yet/);
});

// Fails if a coin launched here loses the ranking it has on the live page, because the API doesn't know the new one yet.
test("an API from before the traders' route still gives the older ranking, with every figure that has", async t => {
  const actor = { type: "address", address: wallet(1), short: "0x7771…7771" };
  let live = false;
  const { rows, text, asked, readAgain } = await open(t, <CoinTraders coin={coin} />, url => url.pathname === SOCIAL_HOME_HOLDERS_PATH
    ? Response.json({ coin_type: coin.coinType, presale_id: null, decimals: 6, price_usd: null, price_as_of_ms: null, next_rank: null, as_of: { checkpoint: 1, timestamp_ms: Date.now(), lag_ms: 0 }, holders: [],
      insights: { through_ms: 1, buyers_today: null, public_traders: [{ actor, bought_usd: "58.17", sold_usd: "0.00", holding_usd: "580.07", pnl_usd: "521.90" }] } })
    : live ? Response.json({ traders: [person(1, { rank: 1, balance: "0", last_action: "sell_all", history_known: true })], total: 1, next_offset: null }) : Response.json({ error: { code: "read_forbidden", message: "" } }, { status: 403 }));
  assert.match(rows()[0]!.textContent!.replace(/\s+/g, " "), /Profit \+\$521\.90 \+897%Bought \$58\.17Sold \$0Now Holds \$580/);
  // Nothing that answer cannot be sorted or filtered by.
  assert.doesNotMatch(text(), /All time|24h/);
  live = true;
  await readAgain(60_000);
  assert.equal(asked.filter(path => path.startsWith("traders")).length, 1, "the missing route is not asked with every read");
  await readAgain(600_000);
  // The open list changes by itself.
  assert.match(text(), /All time/);
  assert.match(rows()[0]!.textContent!, /Sold all/);
});

// Fails if what a wallet last did, before it was linked, stands beside the name of who has it now, or a search says so.
for (const [since, shown] of [[0, true], [1_000, false]] as const) test(`a holder ${shown ? "is named whose wallet it was all along" : "keeps the address of a wallet that became theirs later"}`, async t => {
  t.after(() => { smart.of = {}; smart.since = 0; });
  Object.assign(smart, { of: { nova: [wallet(1)] }, since });
  allInView(t);
  const holder = person(1, { last_action: "buy_more", last_action_ms: 900 });
  const { named, press, text, type } = await open(t, <CoinHolders coin={coin} />, url => Response.json(url.pathname.includes("/wallets/") ? { wallet: holder } : { holders: [holder], total: 1, next_offset: null }));
  await waitFor(() => named.length > 0 && /nova/.test(text()) === shown, "who it is");
  await press("Find a wallet");
  await type("nova", () => shown ? /\$999/.test(text()) : /Nobody found for “nova”/.test(text()));
});

// Fails if a name read before it was taken back stands beside a trade that came after, in the list or in a search for it.
for (const [Table, key] of [[CoinHolders, "holders"], [CoinTraders, "traders"]] as const) for (const search of [false, true]) test(`${key}${search ? ", searched by name," : ""} show no name taken back before the wallet's newest trade`, async t => {
  t.after(() => { smart.of = {}; smart.since = 0; });
  smart.of = { nova: [wallet(1)] };
  allInView(t);
  let trader: object = person(1, { rank: 1, last_action: "buy_more", last_action_ms: 900 });
  const { press, readLists, text, type } = await open(t, <Table coin={coin} />, url => Response.json(url.pathname.includes("/wallets/") || url.searchParams.has("wallet")
    ? { wallet: trader, traders: [], total: 1, next_offset: null } : { [key]: [trader], total: 1, next_offset: null }));
  await waitFor(() => /nova/.test(text()), "who it is");
  if (search) {
    await press("Find a wallet");
    await type("nova", () => /nova/.test(text()) && !/Nobody/.test(text()));
  }
  smart.since = Infinity;
  trader = { ...trader, last_action: "sell_part", last_action_ms: Date.now() };
  await readLists();
  await waitFor(() => search ? /Nobody found for “nova”/.test(text()) : /0x7771/.test(text()) && !/nova/.test(text()), "the name to go");
});

// Fails if a name that the server could not say again goes on standing beside what they hold.
test("a holder's name that could not be confirmed for six minutes turns into the address, and comes back with the next answer", async t => {
  t.after(() => { smart.of = {}; smart.down = false; });
  smart.of = { nova: [wallet(1)] };
  allInView(t);
  const { readAgain, text } = await open(t, <CoinHolders coin={coin} />, () => Response.json({ holders: [person(1)], total: 1, next_offset: null }));
  await waitFor(() => /nova/.test(text()), "who it is");
  smart.down = true;
  await readAgain(300_000);
  assert.match(text(), /nova/);
  await readAgain(61_000);
  await waitFor(() => /0x7771/.test(text()) && !/nova/.test(text()), "the name to go");
  smart.down = false;
  await readAgain(1_000);
  await waitFor(() => /nova/.test(text()), "the name to come back");
});

// Fails if the name read before they stopped showing their portfolio stands beside what they hold or made, though it is still their name.
for (const [Table, key] of [[CoinHolders, "holders"], [CoinTraders, "traders"]] as const) for (const search of [false, true]) test(`${key}${search ? ", searched by name," : ""} show no name of somebody who stopped showing their portfolio`, async t => {
  t.after(() => { smart.of = {}; smart.hidden.clear(); });
  smart.of = { nova: [wallet(1)] };
  allInView(t);
  let trader: object = person(1, { rank: 1, last_action: "buy_more", last_action_ms: 900 });
  const { press, readLists, text, type } = await open(t, <Table coin={coin} />, url => Response.json(url.pathname.includes("/wallets/") || url.searchParams.has("wallet")
    ? { wallet: trader, traders: [], total: 1, next_offset: null } : { [key]: [trader], total: 1, next_offset: null }));
  await waitFor(() => /nova/.test(text()), "who it is");
  if (search) {
    await press("Find a wallet");
    await type("nova", () => /nova/.test(text()) && !/Nobody/.test(text()));
  }
  smart.hidden.add("nova");
  trader = { ...trader, last_action: "sell_part", last_action_ms: Date.now() };
  await readLists();
  await waitFor(() => search ? /Nobody found for “nova”/.test(text()) : /0x7771/.test(text()) && !/nova/.test(text()), "the name to go");
});

// Fails if a purchase from before a wallet was linked stands beside the name of who has it now.
test("the older ranking never looks up today's name for a wallet it did not name", async t => {
  allInView(t);
  const { rows, named } = await open(t, <CoinTraders coin={coin} />, url => url.pathname === SOCIAL_HOME_HOLDERS_PATH
    ? Response.json({ coin_type: coin.coinType, presale_id: null, decimals: 6, price_usd: null, price_as_of_ms: null, next_rank: null, as_of: { checkpoint: 1, timestamp_ms: Date.now(), lag_ms: 0 }, holders: [],
      insights: { through_ms: 1, buyers_today: null, public_traders: [{ actor: { type: "address", address: wallet(1), short: "0x7771…7771" }, bought_usd: "58.17", sold_usd: "0.00", holding_usd: "580.07", pnl_usd: "521.90" }] } })
    : Response.json({ error: { code: "read_forbidden", message: "" } }, { status: 403 }));
  assert.equal(rows().length, 1);
  assert.deepEqual(named, []);
});

// Fails if the older count of holders gives a wallet that it left unnamed the name of who has it today.
test("the older count of holders never looks up today's name for a wallet it did not name", async t => {
  t.after(() => { smart.of = {}; });
  smart.of = { nova: [wallet(1)] };
  allInView(t);
  const { rows, named, text } = await open(t, <CoinHolders coin={coin} />, url => url.pathname === SOCIAL_HOME_HOLDERS_PATH
    ? Response.json({ coin_type: coin.coinType, presale_id: null, decimals: 6, price_usd: null, price_as_of_ms: null, next_rank: null, as_of: { checkpoint: 1, timestamp_ms: Date.now(), lag_ms: 0 },
      holders: [{ actor: { type: "address", address: wallet(1), short: "0x7771…7771" }, balance: "5000000", share_bps: 500, value_usd: null, basis_usd: null, basis_complete: false, pnl_usd: null, pnl_multiple: null, average_entry_usd: null, average_buy_usd: null, why: null }] })
    : Response.json({}, { status: 404 }));
  assert.equal(rows().length, 1);
  assert.deepEqual(named, []);
  assert.doesNotMatch(text(), /nova/);
});

// Fails if a name that came with an older list stands beside what they hold or made while the list cannot be read again.
for (const [what, List] of [["holders", CoinHolders], ["traders", CoinTraders], ["map", () => <CurrentMap coinType={coin.coinType} units={coin} />]] as const) test(`a name the older ${what} came with goes once the list could not be read for six minutes`, async t => {
  allInView(t);
  let down = false;
  const actor = { type: "account", callsign: "nova", display_name: null, avatar_url: null, x_handle: null, verified: false, path: "/@nova" };
  const { readAgain, text, rows } = await open(t, <List coin={coin} />, url => url.pathname !== SOCIAL_HOME_HOLDERS_PATH ? Response.json({ error: { code: "read_forbidden", message: "" } }, { status: 403 })
    : down ? Response.json({}, { status: 503 }) : Response.json({ coin_type: coin.coinType, presale_id: null, decimals: 6, price_usd: null, price_as_of_ms: null, next_rank: null, as_of: { checkpoint: 1, timestamp_ms: Date.now(), lag_ms: 0 },
      holders: [{ actor, balance: "5000000", share_bps: 500, value_usd: null, basis_usd: null, basis_complete: false, pnl_usd: null, pnl_multiple: null, average_entry_usd: null, average_buy_usd: null, why: null }],
      insights: { through_ms: 1, buyers_today: null, public_traders: [{ actor, bought_usd: "58.17", sold_usd: "0.00", holding_usd: "580.07", pnl_usd: "521.90" }] } }));
  await waitFor(() => /nova/.test(text()), "who it is");
  if (what !== "map") assert.match(text(), /5%|\$5/);
  down = true;
  if (what !== "map") {
    await readAgain(300_000);
    assert.match(text(), /nova/);
  }
  await readAgain(what === "map" ? 361_000 : 61_000);
  await waitFor(() => !/nova/.test(text()), "the name to go");
  assert.doesNotMatch(dom.document.body.innerHTML, /nova/, "nor in anything the page does not draw");
  if (what !== "map") {
    assert.equal(rows().length, 1, "the row keeps its place");
    assert.doesNotMatch(text(), /5%|\$5/, "without what the person holds or made");
  }
  down = false;
  await readAgain(1_000);
  await waitFor(() => /nova/.test(text()), "the name to come back");
});

// Fails if a refresh of a list that was read far down joins two rankings, so that whoever moved between its pages is lost.
for (const [Table, key] of [[CoinHolders, "holders"], [CoinTraders, "traders"]] as const) test(`a long list of ${key} is read again whole, in one ranking, and less often`, async t => {
  allInView(t);
  const PAGES = 5, SIZE = 6;
  /** From the first to the last. */
  let ranking = Array.from({ length: PAGES * SIZE }, (_, i) => i);
  const { client, asked, press, readLists, rows } = await open(t, <Table coin={coin} />, url => {
    const offset = Number(url.searchParams.get("offset") ?? 0);
    return Response.json({ [key]: ranking.slice(offset, offset + SIZE).map((n, i) => person(n, { address: "0x" + String(n).padStart(64, "0"), value_usd: String(1_000 - n), rank: offset + i + 1, profit_usd: String(1_000 - n) })),
      total: PAGES * SIZE, next_offset: offset + SIZE < PAGES * SIZE ? offset + SIZE : null });
  });
  const list = () => client.getQueryCache().findAll({ predicate: ({ queryKey }) => queryKey.includes("coin-people") && queryKey.includes(key) })[0]!;
  const wait = () => (list().observers[0]!.options.refetchInterval as (query: unknown) => number)(list());
  const start = Date.now();
  for (let page = 1; page < PAGES; page++) {
    t.mock.method(Date, "now", () => start + page * 10_000);
    if (rows().length < (page + 1) * SIZE) await press("Show more");
    await waitFor(() => rows().length >= (page + 1) * SIZE, "another page");
  }
  // 30 seconds for each page, a fifth more at most, from the first of them: a page that was added puts nothing off.
  assert.ok(wait() >= 110_000 - 1_000 && wait() <= 140_000, String(wait()));
  asked.length = 0;
  // The last one takes the first place, and everybody else moves down one.
  ranking = [ranking.at(-1)!, ...ranking.slice(0, -1)];
  t.mock.method(Date, "now", () => start + 150_000);
  await readLists();
  assert.deepEqual(asked.map(path => Number(new URLSearchParams(path.split("?")[1]).get("offset") ?? 0)), [0, 1, 2, 3, 4].map(page => page * SIZE));
  assert.deepEqual(rows().map(row => Number(/0x(\d+)/.exec((row as HTMLElement).dataset.stat ?? "")?.[1])), ranking);
});

// Fails if Blast's own count is read again after its prices have ended, two minutes after they were taken: a page that works would show dashes.
test("a long list of Blast's own count is read again before its prices end", async t => {
  allInView(t);
  const PAGES = 5, SIZE = 6;
  const { client, asked, press, readLists, rows, text } = await open(t, <CoinHolders coin={{ ...coin, launchId: null }} />, url => {
    const after = Number(url.searchParams.get("after_rank") ?? 0);
    return Response.json({ coin_type: coin.coinType, presale_id: null, decimals: 6, price_usd: "1", price_as_of_ms: Date.now(), next_rank: after + SIZE < PAGES * SIZE ? after + SIZE : null, as_of: { checkpoint: 1, timestamp_ms: Date.now(), lag_ms: 0 },
      holders: Array.from({ length: SIZE }, (_, i) => ({ actor: { type: "address", address: "0x" + String(after + i).padStart(64, "0"), short: "0x0000…0000" }, balance: "5000000", share_bps: 5, value_usd: "7.00", basis_usd: null, basis_complete: false, pnl_usd: null, pnl_multiple: null, average_entry_usd: null, average_buy_usd: null, why: null })) });
  });
  const [list] = client.getQueryCache().findAll({ predicate: ({ queryKey }) => queryKey.includes("coin-people") && queryKey.includes("holders") });
  const wait = () => (list!.observers[0]!.options.refetchInterval as (query: unknown) => number)(list);
  for (let page = 1; page < PAGES; page++) {
    if (rows().length < (page + 1) * SIZE) await press("Show more");
    await waitFor(() => rows().length >= (page + 1) * SIZE, "another page");
  }
  for (let round = 0; round < 3; round++) {
    const due = Date.now() + wait();
    assert.ok(wait() <= 72_000, String(wait()));
    t.mock.method(Date, "now", () => due);
    asked.length = 0;
    await readLists();
    assert.equal(asked.length, PAGES);
    assert.match(text(), /\$7/);
  }
});

// Fails if the list rests while a search of it found nobody: whoever it looks for may be there by now.
test("a list whose search found nobody is still read again", async t => {
  t.mock.property(globalThis, "IntersectionObserver", class extends IntersectionObserver {
    readonly report: IntersectionObserverCallback;
    constructor(report: IntersectionObserverCallback) { super(report); this.report = report; }
    override observe(target: Element) { queueMicrotask(() => this.report([{ target, isIntersecting: false } as IntersectionObserverEntry], this)); }
  });
  const { client, press, type, text } = await open(t, <CoinHolders coin={coin} />, () => Response.json({ holders: [person(1)], total: 1, next_offset: null }));
  const [list] = client.getQueryCache().findAll({ predicate: ({ queryKey }) => queryKey.includes("coin-people") && queryKey.includes("holders") });
  const next = () => (list!.observers[0]!.options.refetchInterval as (query: unknown) => number | false)(list);
  await waitFor(() => next() === false, "a list out of view to rest");
  await press("Find a wallet");
  await type("nobody_here", () => /Nobody found for “nobody_here”/.test(text()));
  assert.ok(Number(next()) > 0);
});

// Fails if what a wallet without a name holds or made stands for ever where the server no longer answers.
for (const [Table, key] of [[CoinHolders, "holders"], [CoinTraders, "traders"]] as const) test(`the figures of the ${key} go six minutes after the last answer, and come back with the next`, async t => {
  allInView(t);
  let down = false;
  const { readAgain, rows, text } = await open(t, <Table coin={coin} />, () => down ? Response.json({}, { status: 503 }) : Response.json({ [key]: [person(1, { rank: 1, history_known: true })], total: 1, next_offset: null }));
  assert.match(text(), /\$5|\$999/);
  down = true;
  await readAgain(300_000);
  assert.match(text(), /\$5|\$999/);
  await readAgain(61_000);
  await waitFor(() => !/\$\d|0\.1%/.test(text()), "the figures to go");
  assert.equal(rows().length, 1);
  assert.match(text(), /0x7771/, "the wallet stays");
  down = false;
  await readAgain(16_000);
  await waitFor(() => /\$5|\$999/.test(text()), "the figures to come back");
});

// Fails if the ranking of a coin launched elsewhere is lost, or covers swaps it does not say.
test("a coin launched elsewhere ranks its latest swaps by volume, and says how many", async t => {
  const swap = (n: number, trader: number, kind: string, usd: string | null) => ({ position: `${n}:1:0:0`, actor: wallet(trader), kind, volumeUsd: usd, amounts: { quote: "1", token: "1" } });
  const trades = { rankable: [swap(5, 1, "venue_buy", "40"), swap(4, 2, "venue_sell", "100.5"), swap(3, 1, "venue_sell", "70"), swap(2, 3, "venue_buy", null), swap(1, 3, "venue_buy", "900")], recent: { rows: [] }, pending: false, unavailable: false, retry: () => {} };
  const units = { quoteType: "0x9::usd::USD", quoteDecimals: 6 };
  // Every row is in view, where a list asks who its people are.
  const observer = globalThis.IntersectionObserver;
  t.after(() => { globalThis.IntersectionObserver = observer; });
  Reflect.deleteProperty(globalThis, "IntersectionObserver");
  const { named, rows, text } = await open(t, <RecentTraders trades={trades as never} units={units as never} />, () => Response.json({}, { status: 404 }));
  assert.deepEqual(named, [], "a swap may be from before its wallet had a name, so nobody is asked who has it now");
  assert.match(text(), /By volume in the last 5 swaps/);
  assert.equal(rows().length, 2, "a wallet with a swap of unknown worth has no place");
  assert.match(rows()[0]!.textContent!, /Volume \$110.*Bought \$40.*Sold \$70.*Trades 2/);
  assert.match(rows()[1]!.textContent!, /Volume \$100\.50.*Trades 1/);
});

test("a busy server is asked once more before anybody sees an error", async t => {
  let reads = 0;
  const { rows, text } = await open(t, <CoinTraders coin={coin} />, () => ++reads < 2 ? Response.json({ error: { code: "not_ready" } }, { status: 503 })
    : Response.json({ traders: [person(1, { rank: 1 })], total: 1, next_offset: null }));
  assert.equal(rows().length, 1);
  assert.equal(reads, 2);
  assert.doesNotMatch(text(), /could not load/);
});

// Fails if a filter only looks at the rows already on the page: the one Smart Money holder here is on the third.
test("Smart Money is looked for down the whole list, and taken off again", async t => {
  t.after(() => { smart.list = []; });
  smart.list = [wallet(5)];
  const { press, rows, text } = await open(t, <CoinHolders coin={coin} />, url => {
    const at = Number(url.searchParams.get("offset") ?? 0);
    return Response.json({ holders: [person(at + 1), person(at + 2)], total: 6, next_offset: at < 4 ? at + 2 : null });
  });
  assert.equal(rows().length, 2);
  await press("Smart Money");
  await press("Smart Money");
  await press("Smart Money");
  assert.equal(rows().length, 1);
  assert.match(text(), /\$995/);
  await press("Smart Money");
  assert.equal(rows().length, 6);
});

// Fails if a name finds only somebody the page has loaded.
test("a name finds its wallets wherever they stand, and says when nobody has it", async t => {
  t.after(() => { smart.of = {}; smart.hidden.clear(); });
  smart.of = { nova: [wallet(9)] };
  const { client, asked, press, rows, text, type } = await open(t, <CoinHolders coin={coin} />, url => Response.json(
    url.pathname.includes("/wallets/") ? { wallet: person(9) } : { holders: [person(1)], total: 900, next_offset: 50 }));
  await press("Find a wallet");
  await type("nova", () => /\$991/.test(text()));
  assert.equal(asked.at(-1), wallet(9));
  assert.equal(rows().length, 1);
  assert.match(text(), /\$991/);
  // It is read again with the list, not once.
  const [found] = client.getQueryCache().findAll({ predicate: ({ queryKey }) => queryKey.includes("named") });
  const every = found!.observers[0]!.options.refetchInterval as (asking: typeof found) => number | false;
  assert.ok(Number(every(found)) > 0);
  smart.hidden.add("mika");
  smart.of.mika = [wallet(8)];
  await type("mika", () => /Nobody found for “mika”/.test(text()));
  assert.ok(!asked.includes(wallet(8)), "what somebody holds is not looked up under a name they keep off it");
  await type("nobody_here", () => /Nobody found for “nobody_here”/.test(text()));
  await press("Clear the search");
  assert.match(text(), /\$999/);
});

// Fails if letters an address could have are only looked for in addresses.
test("a name such as cafe finds its wallet, and the addresses with it", async t => {
  t.after(() => { smart.of = {}; });
  smart.of = { cafe: [wallet(9)] };
  const cafe = "0x" + "1".repeat(60) + "cafe";
  const { press, rows, text, type } = await open(t, <CoinHolders coin={coin} />, url => Response.json(
    url.pathname.includes("/wallets/") ? { wallet: person(9) } : { holders: [person(1), person(2, { address: cafe })], total: 2, next_offset: null }));
  await press("Find a wallet");
  await type("cafe", () => /\$991/.test(text()));
  assert.equal(rows().length, 2);
  assert.match(text(), /\$998/);
});
