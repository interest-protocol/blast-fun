import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { installTestDom, testEvent, waitFor } from "../../../../../test/fixtures/social/test-dom.ts";
import type { HomeTrader, HomeTradersPage } from "@blast/core/modules/social/contracts/home.ts";
import { account, accountResults, board } from "./example-board.ts";
import type { BoardQuery } from "./feed.ts";
import { goalText, isDisproved, placeBeside, readOwnPlace, rivalPlace } from "./own-place.ts";
import type { BoardViewer } from "./OwnPlace.tsx";

installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const aliases = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith("#web/") && context.parentURL?.includes("/blocks/leaderboard/"))
      return next("../../../../" + specifier.slice(5), context);
    return next(specifier, context);
  },
});
const { Leaderboard } = await import("./Leaderboard.tsx");
test.after(() => aliases.deregister());
// Each test is a visit of its own: the board reopens on the page it was left on.
test.beforeEach(() => window.history.replaceState(null, ""));

const LIMIT = 4;
/** 12 accounts. Places 5 to 10 share one figure, so the reader (tenth) has rank 5 and stands on the third page. */
const everyone: HomeTrader[] = Array.from({ length: 12 }, (_, i) =>
  account(i > 3 && i < 10 ? 5 : i + 1, i === 9 ? "reader" : "other_" + i, i > 3 && i < 10 ? "50.00" : String(100 - i) + ".00", { holdings_total: 1 }));
const reads: BoardQuery[] = [];
async function load(query: BoardQuery): Promise<HomeTradersPage> {
  reads.push(query);
  const found = query.search ? everyone.filter((t) => t.key.includes(query.search.replace("@", ""))) : everyone;
  return { ...board, ...query, limit: LIMIT, total: found.length, global_total: everyone.length,
    traders: found.slice((query.page - 1) * LIMIT, query.page * LIMIT) };
}
async function mount(t: test.TestContext, viewer: BoardViewer | undefined, read = load) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  await act(async () => root.render(
    <Leaderboard load={read} loadAccount={async (callsign) => accountResults(callsign)} viewer={viewer} figure={async () => "98.00"} />,
  ));
  await waitFor(() => host.querySelector("[data-stat]"), "rows");
  return host;
}
const bar = (host: HTMLElement) => host.querySelector('section[aria-label="Your place"]');

test("each place aims at the next goal above it, and the leader reads the lead", () => {
  assert.deepEqual([1, 2, 3, 4, 10, 11, 100, 101, 816, 1360].map(rivalPlace), [2, 1, 1, 3, 3, 10, 50, 100, 500, 1000]);
  assert.equal(goalText(1, "1975.87", "1331.17"), "$645 ahead of #2");
  assert.equal(goalText(2, "1331.17", "1975.87"), "$645 to #1");
  assert.equal(goalText(12, "583.15", "654.62"), "$71 to top 10");
  assert.equal(goalText(12, "583.10", "583.60"), "$0.50 to top 10");
  assert.equal(goalText(816, "-0.61", "0.00"), "$0.61 to top 500");
  assert.equal(goalText(1360, "-693.56", "-2.00"), "$692 to top 1,000");
  assert.equal(goalText(1, "10.00", "10.00"), null, "a tied leader leads nobody");
  assert.equal(goalText(12, "583.15", "583.15"), null, "figures read moments apart may not agree with the rank");
});

test("the reader's place needs an exact handle, and stands without a goal that could not be read", async () => {
  const { signal } = new AbortController();
  const near = account(3, "reader_two", "9.00", { holdings_total: 1 });
  const only = (...traders: HomeTrader[]) => async () => ({ ...board, traders });
  const failed = async () => { throw Error("Read failed"); };
  assert.equal(await readOwnPlace("reader", board, only(near), async () => "1.00", signal), null);
  const place = await readOwnPlace("reader", null, only(near, everyone[9]!), failed, signal);
  assert.deepEqual([place?.trader.rank, place?.goal], [5, null]);
  const pages = async ({ page }: BoardQuery) => ({ ...board, page, limit: 1, total: 2, traders: [page === 1 ? near : everyone[9]!] });
  assert.equal((await readOwnPlace("reader", null, pages, failed, signal))?.trader.rank, 5, "a longer handle can stand before it");
  const shown = { ...board, page: 1, limit: 12, traders: everyone };
  assert.equal((await readOwnPlace("reader", shown, failed, failed, signal))?.goal, "$48 to top 3", "a goal on screen needs no read");
});

test("an old figure says when it is from and aims at nothing, and a read nobody waits for asks for nothing more", async () => {
  const { signal } = new AbortController();
  const old = { pnl_as_of_ms: board.clock_ms - 60 * 60_000 };
  const own = { ...everyone[9]!, ...old };
  const figure = async () => { throw Error("No figure to read"); };
  const place = await readOwnPlace("reader", { ...board, traders: [own] }, load, figure, signal);
  assert.deepEqual([place?.goal, place?.asOf?.time], [null, new Date(old.pnl_as_of_ms).toISOString().slice(11, 16) + " UTC"]);
  const rival = everyone.map((t, i) => i === 2 ? { ...t, ...old } : t);
  assert.equal((await readOwnPlace("reader", { ...board, page: 1, limit: 12, traders: rival }, load, figure, signal))?.goal, null);

  const leaving = new AbortController();
  let asked = 0;
  const pages = async ({ page }: BoardQuery) => {
    asked++;
    leaving.abort();
    return { ...board, page, limit: 1, total: 3, traders: [everyone[0]!] };
  };
  await assert.rejects(readOwnPlace("reader", null, pages, figure, leaving.signal));
  assert.equal(asked, 1);
});

test("a place read a while ago follows the page beside it without a read", () => {
  const trader = everyone[9]!;
  const place = { callsign: "reader", clockMs: board.clock_ms, trader, goal: "$48.00 to top 3", asOf: null };
  const shown = (third: Partial<HomeTrader>, clock_ms = board.clock_ms) =>
    ({ ...board, clock_ms, page: 1, limit: 4, traders: everyone.slice(0, 4).map((t, i) => i === 2 ? { ...t, ...third } : t) });
  const risen = { portfolio: { ...everyone[2]!.portfolio, pnl_usd: "150.00" } };
  assert.equal(placeBeside(place, shown(risen)).goal, "$100 to top 3");
  assert.equal(placeBeside(place, shown({ pnl_as_of_ms: board.clock_ms - 60 * 60_000 })).goal, null, "an old rival is no goal");
  assert.equal(placeBeside(place, { ...board, page: 2, limit: 4, traders: [] }).goal, "$48.00 to top 3", "a rival on another page keeps the goal");
  const aged = { ...place, trader: { ...trader, pnl_as_of_ms: board.clock_ms } };
  const later = placeBeside(aged, shown({}, board.clock_ms + 60 * 60_000));
  assert.deepEqual([later.goal, Boolean(later.asOf)], [null, true], "the reader's own figure grows old too");
});

test("a page speaks against a rank that belongs on it, and not at its edges, where a tie can go on", () => {
  const shown = (page: number, total = 12) => ({ ...board, page, limit: LIMIT, total, traders: everyone.slice((page - 1) * LIMIT, page * LIMIT) });
  // Ranks by page: 1 to 4, then 5 four times, then 5, 5, 11, 12.
  assert.deepEqual([1, 3, 4, 9].map((rank) => isDisproved(rank, shown(1))), [true, true, false, false]);
  assert.equal(isDisproved(5, shown(2)), false, "a tie runs on to the next page");
  assert.equal(isDisproved(7, shown(2)), true, "nobody has a rank a tie on this page skips");
  assert.deepEqual([5, 7, 12].map((rank) => isDisproved(rank, shown(3))), [false, true, true]);
  const fifties = { ...board, page: 2, limit: 50, total: 200, traders: [account(51, "a", "9.00"), account(100, "b", "1.00")] };
  assert.deepEqual([50, 51, 99, 100].map((rank) => isDisproved(rank, fifties)), [false, true, true, false], "rank 51 cannot stand on page one");
  assert.equal(isDisproved(13, shown(3)), true, "nobody stands under the last page");
  assert.equal(isDisproved(13, shown(1)), true, "nor below the whole board");
  assert.equal(isDisproved(1, { ...shown(1), traders: [] }), false);
});

test("a place found by its handle is read again once a page shows it to be wrong", async (t) => {
  let rank = 7;
  let looked = 0;
  const all = Array.from({ length: 12 }, (_, i) => account(i + 1, "other_" + i, 100 - i + ".00", { holdings_total: 1 }));
  const read = async (query: BoardQuery) => query.search
    ? (looked++, { ...board, ...query, total: 1, traders: [account(rank, "faller", "1.00", { holdings_total: 1 })] })
    : { ...board, ...query, limit: LIMIT, total: 40, traders: all.slice((query.page - 1) * LIMIT, query.page * LIMIT) };
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); host.remove(); });
  const { useOwnPlace, OwnPlaceBar } = await import("./OwnPlace.tsx");
  const viewer = { callsign: "faller" };
  const figure = async () => "98.00";
  const ask = () => {};
  function Place({ data }: { data: HomeTradersPage }) {
    return <OwnPlaceBar {...useOwnPlace({ viewer, data, load: read, figure, ask }).bar} />;
  }
  const show = async (page: number) => { const data = await read({ search: "", page }); await act(async () => root.render(<Place data={data} />)); };
  await show(1);
  await waitFor(() => bar(host)?.textContent!.startsWith("Rank 7"), "the place by handle");
  await show(3);
  assert.equal(looked, 1, "a page without that rank says nothing");
  rank = 30;
  await show(2);
  await waitFor(() => bar(host)?.textContent!.startsWith("Rank 30"), "the new place");
  assert.equal(looked, 2);
});

test("a kept lookup older than the page that speaks against it stays away, and is made anew", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let found = { rank: 7, clock_ms: board.clock_ms };
  let looked = 0;
  const all = Array.from({ length: 12 }, (_, i) => account(i + 1, "other_" + i, 100 - i + ".00", { holdings_total: 1 }));
  const answer = () => ({ ...board, clock_ms: found.clock_ms, total: 1, traders: [account(found.rank, "faller", "1.00", { holdings_total: 1 })] });
  let kept = answer();
  const read = async (query: BoardQuery) => {
    looked++;
    return { ...kept, ...query };
  };
  const page = (at: number, clock_ms: number) => ({ ...board, page: at, clock_ms, limit: LIMIT, total: 40, traders: all.slice((at - 1) * LIMIT, at * LIMIT) });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); host.remove(); });
  const { useOwnPlace, OwnPlaceBar } = await import("./OwnPlace.tsx");
  const viewer = { callsign: "faller" };
  const figure = async () => "98.00";
  const ask = () => {};
  function Place({ data }: { data: HomeTradersPage }) {
    return <OwnPlaceBar {...useOwnPlace({ viewer, data, load: read, figure, ask }).bar} />;
  }
  const show = (data: HomeTradersPage) => act(async () => root.render(<Place data={data} />));
  await show(page(1, board.clock_ms));
  assert.match(bar(host)!.textContent!, /^Rank 7/);
  await show(page(2, board.clock_ms - 1_000));
  assert.match(bar(host)!.textContent!, /^Rank 7/, "an older page says nothing against it");
  await show(page(2, board.clock_ms + 5_000));
  assert.deepEqual([bar(host), looked], [null, 2]);
  await show(page(3, board.clock_ms + 6_000));
  assert.deepEqual([bar(host), looked], [null, 3], "a page that cannot tell does not bring it back");
  found = { rank: 30, clock_ms: board.clock_ms + 11_000 };
  kept = answer();
  await act(async () => { t.mock.timers.tick(11_000); });
  assert.match(bar(host)!.textContent!, /^Rank 30/);
  assert.equal(looked, 4);
});

test("leaving during a press ends the look for the moved row", async () => {
  let looked = 0;
  let given: AbortSignal | undefined;
  const gone = async (query: BoardQuery, signal?: AbortSignal): Promise<HomeTradersPage> => {
    if (query.search !== "@reader") { const page = await load(query); return { ...page, traders: page.traders.filter((e) => e.key !== "c:reader") }; }
    if (looked++ === 0) return load(query);
    given = signal;
    return new Promise(() => {});
  };
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(
    <Leaderboard load={gone} loadAccount={async (own) => accountResults(own)} viewer={{ callsign: "reader" }} figure={async () => "98.00"} />,
  ));
  await waitFor(() => bar(host), "bar");
  await act(async () => { bar(host)!.querySelector("button")!.dispatchEvent(testEvent("click")); });
  await waitFor(() => given, "second look");
  assert.equal(given!.aborted, false);
  await act(async () => root.unmount());
  host.remove();
  assert.equal(given!.aborted, true);
});

test("a reader who falls off the page that showed them is looked up again at once", async (t) => {
  let release = () => {};
  let held = Promise.resolve();
  let page = [account(1, "faller", "200.00", { holdings_total: 1 }), ...everyone.slice(1, 4)];
  const read = async (query: BoardQuery) => {
    if (!query.search) return { ...board, ...query, limit: LIMIT, total: 12, traders: page };
    await held;
    return { ...board, ...query, total: 1, traders: [account(9, "faller", "1.00", { holdings_total: 1 })] };
  };
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); host.remove(); });
  const { useOwnPlace, OwnPlaceBar } = await import("./OwnPlace.tsx");
  const viewer = { callsign: "faller" };
  const figure = async () => "98.00";
  const ask = () => {};
  function Place({ data }: { data: HomeTradersPage }) {
    return <OwnPlaceBar {...useOwnPlace({ viewer, data, load: read, figure, ask }).bar} />;
  }
  const show = async (at = 1) => { const data = await read({ search: "", page: at }); await act(async () => root.render(<Place data={data} />)); };
  await show();
  await waitFor(() => bar(host)?.textContent!.startsWith("Rank 1f"), "the leader's bar");
  page = everyone.slice(0, 4);
  await show();
  await waitFor(() => bar(host)?.textContent!.startsWith("Rank 9"), "the new place");

  // Turning the page before that read ends neither brings the old place back nor skips the read.
  page = [account(1, "faller", "200.00", { holdings_total: 1 }), ...everyone.slice(1, 4)];
  await show();
  await waitFor(() => bar(host)?.textContent!.startsWith("Rank 1f"), "the leader's bar again");
  held = new Promise((done) => { release = done; });
  page = everyone.slice(0, 4);
  await show();
  assert.equal(bar(host), null);
  await show(2);
  assert.equal(bar(host), null, "a place known to be wrong stays away");
  release();
  await waitFor(() => bar(host)?.textContent!.startsWith("Rank 9"), "the new place on the next page");
});

test("a press on the bar passes the ties to the reader's own row", async (t) => {
  reads.length = 0;
  const host = await mount(t, { callsign: "reader" });
  await waitFor(() => bar(host), "bar");
  assert.match(bar(host)!.textContent!, /^Rank 5.*You\$48 to top 3All-time PnL \+\$50Go to your row$/);
  assert.equal(host.querySelector('[data-stat="c:reader"]'), null);
  await act(async () => { bar(host)!.querySelector("button")!.dispatchEvent(testEvent("click")); });
  const row = await waitFor(() => host.querySelector('[data-stat="c:reader"]'), "own row");
  assert.match(row!.textContent!, /You/);
  assert.equal(document.activeElement, row!.querySelector("button"), "the keyboard goes along");
  assert.deepEqual(reads.filter((q) => !q.search).map((q) => q.page), [1, 2, 3]);
});

test("a press still reaches a row that moved up since the place was read", async (t) => {
  const settled = everyone.slice();
  t.after(() => { everyone.splice(0, everyone.length, ...settled); });
  const from = everyone.findIndex((e) => e.key === "c:reader");
  const [own] = everyone.splice(from, 1);
  const risen = [...everyone];
  risen.splice(4, 0, { ...own!, rank: 5, portfolio: { ...own!.portfolio, pnl_usd: "51.00" } });
  everyone.push({ ...own!, rank: 12 });
  const host = await mount(t, { callsign: "reader" });
  await waitFor(() => bar(host), "bar");
  everyone.splice(0, everyone.length, ...risen);
  await act(async () => { bar(host)!.querySelector("button")!.dispatchEvent(testEvent("click")); });
  const row = await waitFor(() => host.querySelector('[data-stat="c:reader"]'), "own row");
  assert.equal(document.activeElement, row!.querySelector("button"));
});

test("switching accounts during a press goes nowhere, and a row that left takes the bar down", async (t) => {
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  let looked = 0;
  const gone = async (query: BoardQuery): Promise<HomeTradersPage> => {
    if (query.search !== "@reader") {
      const page = await load(query);
      return query.search ? page : { ...page, traders: page.traders.filter((e) => e.key !== "c:reader") };
    }
    if (looked++ % 2 === 0) return load(query);
    await held;
    return { ...board, ...query, total: 0, traders: [] };
  };
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  t.after(async () => { await act(async () => root.unmount()); host.remove(); });
  const show = (callsign: string) => act(async () => root.render(
    <Leaderboard load={gone} loadAccount={async (own) => accountResults(own)} viewer={{ callsign }} figure={async () => "98.00"} />,
  ));
  await show("reader");
  await waitFor(() => bar(host), "bar");
  await act(async () => { bar(host)!.querySelector("button")!.dispatchEvent(testEvent("click")); });
  await waitFor(() => looked === 2, "second look");
  await show("other_11");
  await waitFor(() => bar(host)?.textContent!.startsWith("Rank 12") || host.querySelector('[data-stat="c:other_11"]'), "the other account");
  const before = reads.length;
  await act(async () => { release(); await held; });
  assert.equal(reads.length, before, "the old press asks for no page");
  assert.ok(bar(host), "the other account keeps its bar");
  await show("reader");
  await waitFor(() => bar(host), "bar");
  await act(async () => { bar(host)!.querySelector("button")!.dispatchEvent(testEvent("click")); });
  await waitFor(() => !bar(host), "no bar");
});

test("a search typed during a press keeps the keyboard", async (t) => {
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  const slow = async (query: BoardQuery) => {
    if (!query.search && query.page > 1) await held;
    return load(query);
  };
  const host = await mount(t, { callsign: "reader" }, slow);
  await waitFor(() => bar(host), "bar");
  await act(async () => { bar(host)!.querySelector("button")!.dispatchEvent(testEvent("click")); });
  const input = host.querySelector("input")!;
  input.focus();
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set?.call(input, "reader");
    input.dispatchEvent(testEvent("input"));
  });
  release();
  await waitFor(() => host.querySelector('[data-stat="c:reader"]'), "found row");
  assert.equal(document.activeElement, input);
});

test("the podium names the reader on their own card", async (t) => {
  const host = await mount(t, { callsign: "other_0" });
  assert.match(host.querySelector('[data-place="1"]')!.textContent!, /#1 You/);
  assert.doesNotMatch(host.querySelector('[data-place="2"]')!.textContent!, /You/);
});

test("no coins shows no place, a guest can sign in, and nobody unlisted or unknown gets a bar", async (t) => {
  const idle = account(5, "idle", "0.00");
  const withIdle = async (query: BoardQuery) => query.search ? { ...board, traders: [idle] } : load(query);
  const none = await mount(t, { callsign: "idle" }, withIdle);
  await waitFor(() => bar(none), "bar");
  assert.match(bar(none)!.textContent!, /YouNo coinsFind a coin/);
  assert.doesNotMatch(bar(none)!.textContent!, /5|\$/);
  assert.match(bar(await mount(t, { signIn: <a href="/sign-in">Sign in</a> }))!.textContent!, /Your placeSign in/);
  assert.equal(bar(await mount(t, { callsign: "unlisted" })), null);
  assert.equal(bar(await mount(t, undefined)), null);
});
