import assert from "node:assert/strict";
import test from "node:test";
import { padTradesPageSchema } from "@blast/core/modules/launchpad-contract/pad-trades.ts";
import { MY_PAD_TRADES_PATH } from "@blast/core/modules/social/contracts/following-pads.ts";
import { CLEAR, type Filters } from "./inspection.ts";
import { askTradesAgain, factsOf, joinTrades, padTradesKnown, readTradePage, tradeSearch, TradesNotKept, withNewest, type PadTradeRow } from "./pad-trades.ts";

const launchId = "0x" + "a".repeat(64), nova = "0x" + "1".repeat(64), mika = "0x" + "2".repeat(64);
const NOW = 1_800_000_000_000, nobody = { mine: [], found: [] };
const trade = (checkpoint: number, trader = nova, extra: object = {}) => ({
  cursor: `${checkpoint}-1-0`, timestamp_ms: checkpoint, digest: "d" + checkpoint, venue: "curve", trader, side: "buy", quote_amount: "10", coin_amount: "100",
  amount_usd: "5.00", action: "first_buy", history_known: true, ...extra,
});
const row = (checkpoint: number, extra: object = {}) => ({ ...padTradesPageSchema.parse({ trades: [trade(checkpoint, nova, extra)], next_before: null }).trades[0]!, position: `${checkpoint}:1:0:0` }) as PadTradeRow;
const search = (filters: Partial<Filters>, size: 0 | 1 | 100 = 1, people: { mine: readonly string[]; linked?: boolean; found: readonly string[] } = nobody) => tradeSearch({ ...CLEAR, ...filters }, size, people, NOW);

/** A server with `pages` by trader, or by "" for everybody's. */
function server(t: test.TestContext, pages: Readonly<Record<string, readonly object[]>>, limit: number) {
  const asked: URLSearchParams[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const query = new URL(url, "https://blast.test").searchParams;
    asked.push(query);
    const before = Number(query.get("before")?.split("-")[0] ?? Infinity);
    const all = (pages[query.get("trader") ?? ""] ?? []).filter(one => Number((one as { timestamp_ms: number }).timestamp_ms) < before);
    const page = all.slice(0, limit) as { cursor: string }[];
    return Response.json({ trades: page, next_before: all.length > limit ? page.at(-1)!.cursor : null });
  });
  return asked;
}
const request = { launchId, signal: new AbortController().signal, request: ((...args: Parameters<typeof fetch>) => fetch(...args)) as typeof fetch };

test("the server is asked for what it can answer and the page keeps the rest", () => {
  assert.deepEqual(search({ side: "sell", cohort: "whale" }, 100), { sources: [{}], asked: { side: "sell", min_usd: "100", label: "whale" }, rest: { ...CLEAR, side: "sell" } });
  assert.deepEqual(search({ minUsd: "250.5", since: 5, until: 9 }).asked, { min_usd: "250", from: "5", to: "9" });
  assert.equal(search({ cohort: "smart" }).rest.cohort, "smart", "Smart Money is Blast's own list");
  assert.deepEqual(search({ cohort: "following", find: "nova" }, 1, { mine: [], found: [nova] }).sources, [{ following: true }]);
});

test("the last hour is asked for in steps, so a passing minute is not another search", () => {
  const at = (now: number) => tradeSearch({ ...CLEAR, period: "hour" }, 1, nobody, now).asked.from;
  assert.equal(at(NOW), at(NOW + 60_000));
  assert.ok(Number(at(NOW)) <= NOW - 3_600_000);
});

test("somebody looked for shows every size, and each of their wallets is asked for", () => {
  const { sources, asked, rest } = search({ find: "nova" }, 1, { mine: [], found: [nova, mika] });
  assert.deepEqual(sources, [{ trader: nova }, { trader: mika }]);
  assert.equal(asked.min_usd, undefined);
  assert.equal(rest.find, "", "the server's rows are theirs already");
  assert.equal(search({ find: "0x61" }).rest.find, "0x61", "part of an address is the page's to check");
});

test("two wallets share one page, and no trade falls between them", async t => {
  const pages = { [nova]: [9, 7, 5, 3, 1].map(at => trade(at)), [mika]: [8, 2].map(at => trade(at, mika)) };
  server(t, pages, 2);
  const sources = [{ trader: nova }, { trader: mika }];
  const seen: number[] = [];
  let before: string | null = null;
  do {
    const page = await readTradePage(request, { sources, asked: {} }, before, 2);
    seen.push(...page.rows.map(one => one.timestamp_ms));
    before = page.next;
  } while (before);
  assert.deepEqual(seen, [9, 8, 7, 5, 3, 2, 1]);
});

// Fails if a page live before the server's one list of the viewer's trades has none to show, or keeps asking for it.
test("the viewer's own trades come in one answer, and wallet by wallet from a server without it", async t => {
  t.after(askTradesAgain);
  const mine = search({ cohort: "mine" }, 1, { mine: [nova, mika], linked: true, found: [] });
  assert.deepEqual(mine.sources, [{ own: [nova, mika] }]);
  assert.deepEqual(search({ cohort: "mine" }, 1, { mine: [nova], linked: false, found: [] }).sources, [{ trader: nova }], "a wallet the account hasn't linked is not in its list");
  assert.deepEqual(search({ cohort: "mine" }, 1, { mine: [], linked: true, found: [] }).sources, [], "no wallets read yet is not everybody's trades");
  let live = false, down = false, refusal = Response.json({ error: { code: "private_gateway_forbidden", message: "" } }, { status: 403 });
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const { pathname, searchParams } = new URL(url, "https://blast.test");
    const own = pathname === MY_PAD_TRADES_PATH.replace(":launch_id", launchId), trader = searchParams.get("trader");
    asked.push(own ? "own" : trader === nova ? "nova" : "mika");
    if (own && down) return Response.json({ error: { code: "service_unavailable", message: "" } }, { status: 503 });
    if (own && !live) return refusal.clone();
    return Response.json({ trades: own ? [trade(9), trade(8, mika)] : [trade(trader === nova ? 9 : 8, trader!)], next_before: null });
  });
  const read = async () => (await readTradePage({ ...request, getAccessToken: async () => "token" }, mine, null, 5)).rows.map(one => one.timestamp_ms);
  assert.deepEqual(await read(), [9, 8]);
  assert.deepEqual(await read(), [9, 8]);
  assert.deepEqual(asked.splice(0), ["own", "nova", "mika", "nova", "mika"]);
  // An API from between the two has the list and refuses one of its filters.
  askTradesAgain();
  refusal = Response.json({ error: { code: "invalid_parameter", message: "" } }, { status: 400 });
  assert.deepEqual(await read(), [9, 8]);
  assert.deepEqual(asked.splice(0), ["own", "nova", "mika"]);
  live = true;
  askTradesAgain();
  assert.deepEqual(await read(), [9, 8]);
  assert.deepEqual(asked.splice(0), ["own"]);
  down = true;
  await assert.rejects(read(), /Could not load/);
  assert.deepEqual(asked, ["own"], "a server that is down has the list");
});

test("the newest page joins the older ones, and starts again when they no longer meet", () => {
  const held = { rows: [row(5, { action: null }), row(4)], next: "4-1-0" };
  const joined = withNewest(held, { rows: [row(6), row(5)], next: "5-1-0" });
  assert.deepEqual(joined.rows.map(one => one.timestamp_ms), [6, 5, 4]);
  assert.equal(joined.rows[1]!.action, "first_buy", "facts that came later stand");
  assert.equal(joined.next, "4-1-0");
  assert.deepEqual(withNewest(held, { rows: [row(9), row(8)], next: "8-1-0" }).rows.map(one => one.timestamp_ms), [9, 8]);
  assert.equal(joinTrades([row(1)], [row(1)]).length, 1);
  // Fails if a search that found nothing at first says there is nothing older once something is.
  const first = { rows: [row(9)], next: "9-1-0" };
  assert.deepEqual(withNewest({ rows: [], next: null }, first), first);
});

test("a server that does not keep these trades is left alone for a while", async t => {
  t.after(askTradesAgain);
  const old = { ...trade(3) } as Record<string, unknown>;
  delete old.action;
  server(t, { "": [old] }, 5);
  await assert.rejects(readTradePage(request, { sources: [{}], asked: {} }, null, 5), TradesNotKept);
  assert.equal(padTradesKnown(request.launchId), false);
  assert.equal(padTradesKnown("0x" + "c".repeat(64)), true, "another coin is still asked about");
});

test("a wallet of unknown history is never said to hold or have made anything", () => {
  assert.deepEqual(factsOf(row(1, { action: "sell_all", held: "0", gain_usd: "4.00", history_known: false }), 0), { action: null, soldBps: null, held: null, gainUsd: null });
  const early = padTradesPageSchema.parse({ trades: [trade(1, nova, { history_known: null })], next_before: null }).trades[0]!;
  assert.equal(early.history_known, false, "a trade read before its wallet is counted is one of unknown history, not a broken page");
  const older = { ...trade(1) } as Record<string, unknown>;
  delete older.history_known;
  assert.equal(padTradesPageSchema.parse({ trades: [older], next_before: null }).trades[0]!.history_known, false, "a server that does not say is not taken to know");
  assert.equal(factsOf(row(1, { action: "a_new_kind" }), 0).action, null);
});
