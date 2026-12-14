import assert from "node:assert/strict";
import test from "node:test";

import type { FeedItem } from "@blast/core/modules/social/contracts/items.ts";

import { feedItem, fixturePresale, FIXTURE_NOW } from "../../../../../test/fixtures/social/feed-fixtures.ts";
import { presaleHref } from "../../feed-ui/shell-bridge-model.ts";
import { groupTrades, homePost, newestAt, railCalls, railTalk, shownItems, sortPosts, type LiveCoin, type PostContext } from "./posts-model.ts";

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
  const talk = railTalk([post(feedItem({ entry_id: "a:1:1:0:0" }), onLive), post(feedItem({ entry_id: "a:2:1:0:0" }), onLive)]);
  assert.deepEqual(talk[0]?.standout, { marketCap: true });
  assert.deepEqual(onHome.quickBuy, { label: "Quick buy 2 SUI of Stone", busy: true });
  const off = post(feedItem({ presale: migrated("0.0064", "0.002") })).view;
  assert.equal(off.coin?.marketCap, null);
  assert.equal(off.coin?.price, null);
  assert.equal(off.coin?.change, null);
  assert.equal(off.quickBuy, null);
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

test("Top sorts by rockets, keeping the feed's order among equals; Latest keeps it", () => {
  const posts = [10, 41, 10, 64].map((rocket, n) => post(feedItem({ entry_id: `a:${5000 - n}:1:0:0`, reactions: { rocket } })));
  assert.deepEqual(sortPosts(posts, "top").map((one) => one.view.rockets.count), [64, 41, 10, 10]);
  assert.deepEqual(sortPosts(posts, "top").slice(2).map((one) => one.view.id), ["a:5000:1:0:0", "a:4998:1:0:0"]);
  assert.equal(sortPosts(posts, "latest"), posts);
});

test("the rail: coins two or more posts are about, and calls that went up, furthest first", () => {
  const other = fixturePresale({ presale_id: `0x${"cd".repeat(32)}`, symbol: "AUG" });
  const posts = [
    post(feedItem({ entry_id: "a:1:1:0:0" })),
    post(feedItem({ entry_id: "a:2:1:0:0" })),
    post(feedItem({ entry_id: "a:3:1:0:0", presale: other })),
    post(feedItem({ entry_id: "a:4:1:0:0", call: true, presale: { ...migrated("0.006", "0.002"), presale_id: other.presale_id, symbol: "AUG" } })),
    post(feedItem({ entry_id: "a:5:1:0:0", call: true, presale: migrated("0.0086", "0.002") })),
    post(feedItem({ entry_id: "a:6:1:0:0", call: true, presale: migrated("0.001", "0.002") })),
  ];
  const talk = railTalk(posts);
  assert.deepEqual(talk.map((row) => [row.symbol, row.posts]), [[SALE.symbol, 4], ["AUG", 2]]);
  assert.match(talk[0]!.label, new RegExp(`^${SALE.symbol}, 4 posts`));
  const calls = railCalls(posts);
  assert.deepEqual(calls.map((row) => [row.id, row.multiple, row.from]), [["a:5:1:0:0", "4.3×", "$0.002"], ["a:4:1:0:0", "3.0×", "$0.002"]]);
  assert.equal(calls[0]!.label, `Mira Chen called ${SALE.symbol} at $0.002, now 4.3×`);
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
  assert.equal(railTalk(rows)[0]?.trades, 7);
  assert.match(railTalk(rows)[0]!.label, /3 posts · 7 trades/);
});
