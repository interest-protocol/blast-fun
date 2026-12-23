import assert from "node:assert/strict";
import test from "node:test";

import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import type { FeedItem } from "@blast/core/modules/social/contracts/items.ts";

import { feedItem, fixturePresale, FIXTURE_NOW } from "../../../../../test/fixtures/social/feed-fixtures.ts";
import { presaleHref } from "../../feed-ui/shell-bridge-model.ts";
import { boardCoins, groupTrades, homePost, mostTraded, newestAt, shownItems, type LiveCoin, type PostContext } from "./posts-model.ts";

const MIN = 60_000;
const SALE = fixturePresale();

function ctx(extra: Partial<PostContext> = {}): PostContext {
  return {
    viewerCallsign: null, nowMs: FIXTURE_NOW, open: null, shared: null, fresh: new Set(),
    rocket: () => ({ atRead: false, now: undefined }), live: () => undefined, ...extra,
  };
}

function post(item: FeedItem, extra: Partial<PostContext> = {}) {
  const made = homePost(item, ctx(extra));
  assert.ok(made, item.entry_id);
  return made;
}

const migrated = (price: string, entry: string) => fixturePresale({ market: { presale_price_usd: entry, price_usd: price, price_as_of_ms: FIXTURE_NOW, multiple: null } });

test("a buy reads 'Bought $…' in green, with the author's why as its text and the sale's coin", () => {
  const view = post(feedItem({ kind: "trade_buy", amounts: { quote: "578000000", quote_symbol: "USDC", quote_decimals: 6, usd: "578.00", tokens: null, quote_refund: null } })).view;
  assert.equal(view.head, "Bought $578");
  assert.equal(view.headKind, "up");
  assert.equal(view.ago, "6m");
  assert.equal(view.text, "Been using their app for months. First presale I have joined with real size.");
  assert.deepEqual(view.author, { kind: "person", name: "Mira Chen", handle: "@mirachen", verified: true, avatar: "https://cdn.blast.fun/mira.png", toneKey: "mirachen" });
  assert.equal(view.coin?.symbol, SALE.symbol);
  assert.equal(view.coin?.href, presaleHref(SALE.presale_id));
  assert.equal(view.label, "Post by Mira Chen: Bought $578");
  // No replies backend yet: the card hides the reply button.
  assert.equal(view.replies, null);
});

test("a sell is red; a call says its entry and the multiple since, in pink", () => {
  assert.equal(post(feedItem({ kind: "trade_sell" })).view.headKind, "down");
  const call = post(feedItem({ call: true, presale: migrated("0.0064", "0.002") }));
  assert.equal(call.view.head, "Called at $0.002");
  assert.equal(call.view.headKind, "call");
  assert.equal(call.view.multiple, "3.2×");
  assert.equal(call.callFrom, "$0.002");
  assert.ok(Math.abs(call.callMultiple! - 3.2) < 1e-9);
});

test("a sale's own post is headed by its news and signed by the sale's team", () => {
  const view = post(feedItem({ kind: "presale_funded", actor: null, why: null, presale: fixturePresale({ raised: "100", raise_target: "100" }) })).view;
  assert.equal(view.author.kind, "team");
  assert.equal(view.head, `${SALE.name} is funded`);
  assert.equal(view.headKind, "");
  assert.ok(view.text);
});

test("the coin shows Home's live figures, pink standouts and quick buy when Home reads the coin, else no figures", () => {
  const live: LiveCoin = { marketCap: "$48.2K", price: null, change: { text: "+12.4%", dir: "up" }, spark: [1, 2], curve: 92, tick: 7, standout: { marketCap: true }, buy: { label: "Quick buy 2 SUI of Stone", busy: true } };
  const onLive: Partial<PostContext> = { live: (sale) => (sale.presale_id === SALE.presale_id ? live : undefined) };
  const onHome = post(feedItem(), onLive).view;
  assert.equal(onHome.coin?.marketCap, "$48.2K");
  assert.equal(onHome.coin?.tick, 7);
  assert.deepEqual(onHome.coin?.standout, { marketCap: true });
  assert.deepEqual(onHome.quickBuy, { label: "Quick buy 2 SUI of Stone", busy: true });
  const off = post(feedItem({ presale: migrated("0.0064", "0.002") })).view;
  assert.equal(off.coin?.marketCap, null);
  assert.equal(off.coin?.price, null);
  assert.equal(off.coin?.change, null);
  assert.equal(off.quickBuy, null);
});

test("a raising sale has its bar before Home reads the coin, so the post does not grow later", () => {
  const bar = (patch: Parameters<typeof fixturePresale>[0]) => post(feedItem({ presale: fixturePresale({ raised: "50", raise_target: "200", ...patch }) })).view.coin?.curve;
  const over = { end_ms: FIXTURE_NOW - MIN };
  assert.deepEqual([bar({}), bar({ raised: "300" }), bar({ lifecycle: "funded", ...over }), bar({ raised: "200", ...over })], [25, 100, 25, 100]);
  assert.equal(bar({ ...over, raised: "9999999999999999", raise_target: "10000000000000000" }), null, "one atom short of its target is not funded");
  assert.deepEqual([bar(over), bar({ start_ms: FIXTURE_NOW + MIN }), bar({ lifecycle: "pending" }), bar({ lifecycle: "cancelled" }), bar({ lifecycle: "migrated" })], [null, null, null, null, null]);
});

test("rockets count the viewer's press once, from the read's count", () => {
  const item = feedItem({ reactions: { rocket: 41 } });
  assert.deepEqual(post(item).view.rockets, { count: 41, pressed: false });
  assert.deepEqual(post(item, { rocket: () => ({ atRead: false, now: true }) }).view.rockets, { count: 42, pressed: true });
  assert.deepEqual(post(item, { rocket: () => ({ atRead: true, now: false }) }).view.rockets, { count: 40, pressed: false });
  assert.deepEqual(post(item, { rocket: () => ({ atRead: true, now: undefined }) }).view.rockets, { count: 41, pressed: true });
});

test("open, shared and fresh follow the tab's state", () => {
  const item = feedItem();
  const view = post(item, { open: item.entry_id, shared: item.entry_id, fresh: new Set([item.entry_id]) }).view;
  assert.equal(view.open, true);
  assert.equal(view.shared, true);
  assert.equal(view.fresh, true);
  assert.equal("fresh" in post(item).view, false);
});

test("the rail: the most traded coins on Launches, each once, most trades first, at most four, none without a trade", () => {
  const activity = (events: number) => ({ scope: "pool", window: "24h", from_ms: FIXTURE_NOW - 86_400_000, to_ms: FIXTURE_NOW, events, buyers: events, sellers: 0, backers: 0, claimers: 0, bought: [], sold: [], committed: [] });
  const base = { lifecycle: "live", last_trade_ms: null, holders: null, holders_as_of_ms: null, price_usd: null, price_as_of_ms: null, change_24h_bps: null, spark: [] };
  const curve = (symbol: string, trades: number) => ({ ...base, symbol, coin_type: `0x1::c::${symbol}`, presale_id: null, venue: "blast_curve", curve: { lifecycle: "live" }, activity: activity(trades) } as unknown as AppHomeCoin);
  // A pool's swaps are not in its Blast activity: its row says 0 events and 149 swaps.
  const pool = (symbol: string, trades: number) => ({ ...curve(symbol, 0), venue: "cetus", lifecycle: "migrated", curve: null,
    dex_swaps: { scope: "cetus_bluefin", count: trades, market_checkpoint: 1, to_ms: FIXTURE_NOW } } as unknown as AppHomeCoin);
  const shown = (rows: readonly AppHomeCoin[]) => mostTraded(boardCoins({ new: [], graduating: [], graduated: rows })).map(({ row, trades }) => [row.symbol, trades]);
  assert.deepEqual(shown([curve("A", 3), curve("B", 0), curve("QSUI", 16), pool("LOFI", 482), curve("E", 1), pool("MANIFEST", 149)]),
    [["LOFI", 482], ["MANIFEST", 149], ["QSUI", 16], ["A", 3]]);
  assert.deepEqual(shown([curve("B", 0), pool("P", 0)]), []);
  // The board names a coin with a sale twice, by its sale and by its coin type.
  const sale = { ...pool("NOGAS", 27), presale_id: `0x${"eb".repeat(32)}` };
  assert.deepEqual(shown([sale, curve("A", 3)]), [["NOGAS", 27], ["A", 3]]);
});

test("pins show only while pinnable, and new posts count from the newest unpinned row", () => {
  const pinned = feedItem({ entry_id: "l:x:open", pinned: true, occurred_at_ms: FIXTURE_NOW, presale: fixturePresale({ lifecycle: "open", end_ms: FIXTURE_NOW - MIN }) });
  const rows = [pinned, feedItem({ occurred_at_ms: FIXTURE_NOW - 5 * MIN }), feedItem({ entry_id: "a:1:1:0:0", occurred_at_ms: FIXTURE_NOW - 9 * MIN })];
  assert.equal(newestAt(rows), FIXTURE_NOW - 5 * MIN);
  assert.equal(newestAt([]), null);
  const input = Object.freeze([...rows].reverse());
  assert.deepEqual(shownItems(input, FIXTURE_NOW), rows.slice(1), "only visible posts, newest first");
  assert.deepEqual(input, [...rows].reverse(), "sorting leaves the source feed intact");
});

test("only consecutive automatic trades of the same sale fold, in the chosen order", () => {
  const other = fixturePresale({ presale_id: `0x${"cf".repeat(32)}`, symbol: SALE.symbol });
  const trade = (n: number, patch: Partial<FeedItem> = {}) => post(feedItem({
    kind: "trade_buy", why: null, entry_id: `a:${n}:1:0:0`, ...patch,
  }));
  const rows = [
    trade(1), trade(2, { kind: "trade_sell" }), trade(3, { presale: other }),
    trade(4), trade(5, { why: feedItem().why }), trade(6), trade(7, { pinned: true }),
    trade(8), trade(9, { kind: "presale_commit", call: true }), trade(10), trade(11),
  ];
  const ids = rows.map((row) => row.view.id);
  const closed = groupTrades(rows, new Set());
  assert.deepEqual(closed.map((row) => row.id), ids.filter((_, n) => n !== 1 && n !== 10));
  assert.deepEqual(closed[0]?.moreTrades, { count: 1, buys: 1, open: false });
  const open = groupTrades(rows, new Set([ids[0]!]));
  assert.deepEqual(open.map((row) => row.id), ids.slice(0, -1));
  assert.deepEqual(open[0]?.moreTrades, { count: 1, buys: 1, open: true });
  assert.equal(open[1], rows[1]?.view);
});

test("a long run splits into independently expandable groups without losing fills", () => {
  const rows = Array.from({ length: 83 }, (_, n) => post(feedItem({
    kind: n % 2 ? "trade_sell" : "trade_buy", why: null, entry_id: `a:${n + 1}:1:0:0`,
  })));
  const closed = groupTrades(rows, new Set());
  assert.deepEqual(closed.map(row => row.moreTrades), [
    { count: 39, buys: 20, open: false },
    { count: 39, buys: 20, open: false },
    { count: 2, buys: 2, open: false },
  ]);
  const ids = rows.map(row => row.view.id);
  const expanded = (indexes: number[]) => groupTrades(rows, new Set(indexes.map(i => ids[i]!))).map(row => row.id);
  assert.deepEqual(expanded([40]), [ids[0], ...ids.slice(40, 81)]);
  assert.deepEqual(expanded([0, 40, 80]), ids);
});

test("a run an older page can lengthen never shows its count as final", () => {
  const PAGE = 20;
  const run = (length: number, from = 0) => Array.from({ length }, (_, n) => feedItem({
    kind: n % 2 ? "trade_sell" : "trade_buy", why: null, entry_id: `a:${from + n + 1}:1:0:0`, occurred_at_ms: FIXTURE_NOW - (from + n) * MIN,
  }));
  const others = (length: number, from = 0) => Array.from({ length }, (_, n) => feedItem({
    entry_id: `a:${from + n + 1}:1:0:0`, occurred_at_ms: FIXTURE_NOW - (from + n) * MIN,
  }));
  const totals = (items: readonly FeedItem[], { more = true, loading = true, open = false } = {}) => {
    const lastPage = items.slice(Math.floor((items.length - 1) / PAGE) * PAGE);
    const tail = { untilMs: lastPage.at(-1)!.occurred_at_ms, lastPage: new Set(lastPage.map((item) => item.entry_id)), loading };
    const rows = shownItems(items, FIXTURE_NOW).map((item) => post(item));
    return groupTrades(rows, new Set(open ? [rows[0]!.view.id] : []), more ? tail : undefined)
      .flatMap(({ moreTrades }) => moreTrades ? [[moreTrades.count + 1, moreTrades.total]] : []);
  };
  // It ends on page 2: the count waits for that page, then stands.
  assert.deepEqual(totals(run(PAGE)), [[20, "waiting"]]);
  assert.deepEqual(totals([...run(31), ...others(9, 31)]), [[31, undefined]]);
  // It goes on past the page after its first: the count so far, as a floor, with no more waiting.
  assert.deepEqual(totals([...others(15), ...run(25, 15)]), [[25, "floor"]]);
  // A full card is final; the rest of the run starts the next one.
  assert.deepEqual(totals(run(40)), [[40, undefined]]);
  assert.deepEqual(totals(run(43)), [[40, undefined], [3, "waiting"]]);
  // A pinned post from before the run stands under it, and ends nothing.
  const pin = feedItem({ entry_id: "l:x:open", pinned: true, occurred_at_ms: FIXTURE_NOW - 90 * MIN, presale: fixturePresale({ lifecycle: "open", end_ms: FIXTURE_NOW + MIN }) });
  assert.deepEqual(totals([pin, ...run(19)]), [[19, "waiting"]]);
  // The next page did not load: the count so far, never a wait without an end. No next page: the run is over.
  assert.deepEqual(totals(run(PAGE), { loading: false }), [[20, "floor"]]);
  assert.deepEqual(totals(run(PAGE), { more: false }), [[20, undefined]]);
  // An open card keeps the tap that closes it.
  assert.deepEqual(totals(run(PAGE), { open: true }), [[20, "floor"]]);
});
