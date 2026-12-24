import assert from "node:assert/strict";
import test from "node:test";

import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeCoin } from "@blast/core/modules/social/contracts/home.ts";
import type { FeedItem } from "@blast/core/modules/social/contracts/items.ts";
import { localDays } from "@blast/core/web/format.ts";

import { feedItem, fixturePresale, FIXTURE_NOW } from "../../../../../test/fixtures/social/feed-fixtures.ts";
import { presaleHref } from "../../feed-ui/shell-bridge-model.ts";
import { boardCoinOf, boardCoins, groupTrades, homePost, mostTraded, newestAt, saleFill, salesOffBoard, shownItems, withReadCoins, type LiveCoin, type PostContext } from "./posts-model.ts";

const MIN = 60_000;
const SALE = fixturePresale();
const CLOCK = { nowMs: FIXTURE_NOW, timeZone: "UTC" };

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

test("a claim says what was claimed; a cancelled sale's says what came back, never a zero", () => {
  const claim = (tokens: string, quote_refund: string | null) => post(feedItem({ kind: "presale_claim", why: null, presale: fixturePresale({ quote_symbol: "SUI", quote_decimals: 9 }),
    amounts: { quote: "0", quote_symbol: "SUI", quote_decimals: 9, usd: null, tokens, quote_refund } })).view.head;
  const whole = 10n ** BigInt(SALE.decimals);
  assert.deepEqual([claim(String(412n * whole), null), claim("0", "125000000000"), claim("0", "400"), claim("0", null)],
    ["Claimed 412", "Got 125 SUI back", "Got <0.01 SUI back", `Claimed $${SALE.symbol}`]);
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

const trade = (n: number, patch: Partial<FeedItem> = {}) => feedItem({ kind: "trade_buy", why: null, entry_id: `a:${n}:1:0:0`, ...patch });
const dollars = (usd: string | null) => ({ quote: "1000000", quote_symbol: usd === null ? "SUI" : "USDC", quote_decimals: 6, usd, tokens: null, quote_refund: null });
const trader = (name: string) => ({ ...feedItem().actor!, callsign: name.toLowerCase(), display_name: name, path: `/@${name.toLowerCase()}` });

test("only consecutive trades without words of the same sale are one card, in the chosen order", () => {
  const other = fixturePresale({ presale_id: `0x${"cf".repeat(32)}`, symbol: SALE.symbol });
  const rows = [
    trade(1), trade(2, { kind: "trade_sell" }), trade(3, { presale: other }),
    trade(4), trade(5, { why: feedItem().why }), trade(6), trade(7, { pinned: true }),
    trade(8), trade(9, { kind: "presale_commit", call: true }), trade(10), trade(11),
  ].map((item) => post(item));
  const cards = groupTrades(rows, CLOCK);
  assert.deepEqual(cards.map(({ id }) => id), rows.map(({ view }) => view.id).filter((_, n) => n !== 1 && n !== 10));
  assert.deepEqual(cards.map(({ run }) => run?.trades.map(({ id, side }) => [id, side])).filter(Boolean),
    [[["a:1:1:0:0", "buy"], ["a:2:1:0:0", "sell"]], [["a:10:1:0:0", "buy"], ["a:11:1:0:0", "buy"]]]);
  assert.equal(cards[1], rows[2]?.view, "a trade alone keeps its own card");
});

test("a run's card says who is in it, each once, and what they bought and sold", () => {
  const run = groupTrades([
    trade(1, { actor: trader("Mira"), amounts: dollars("120") }), trade(2, { actor: trader("Cussy"), kind: "trade_sell", amounts: dollars("84") }),
    trade(3, { actor: trader("Mira"), amounts: dollars("50") }), trade(4, { actor: trader("Fox"), amounts: dollars("0") }),
  ].map((item) => post(item)), CLOCK)[0]!;
  assert.deepEqual([run.author.kind, run.author.name, run.run?.people.map(({ name }) => name)], ["team", `$${SALE.symbol} trades`, ["Mira", "Cussy", "Fox"]]);
  assert.deepEqual([run.run?.bought, run.run?.sold, run.run?.total], ["Bought $170", "Sold $84", undefined]);
  assert.deepEqual(run.run?.trades[1], { id: "a:2:1:0:0", side: "sell", who: run.run?.people[1], href: "/@cussy", amount: "$84", usd: 84, at: trade(2).occurred_at_ms, digest: run.run?.trades[1]?.digest });
  const alone = groupTrades([trade(1), trade(2)].map((item) => post(item)), CLOCK)[0]!;
  assert.deepEqual([alone.author, alone.run?.sold], [post(trade(1)).view.author, null], "one trader keeps their name, handle and check");
});

test("a run says when it was: how long ago it began, and its days once that is over a day", () => {
  const DAY = 24 * 60 * MIN;
  const span = (last: number, first: number) => groupTrades([last, first].map((ago, n) => post(trade(n + 1, { occurred_at_ms: FIXTURE_NOW - ago }))), CLOCK)[0]!.ago;
  assert.deepEqual([span(0, 0), span(0, 12.2 * MIN), span(MIN, 59.5 * MIN), span(MIN, 130 * MIN), span(MIN, DAY)],
    ["last 1 min", "last 13 min", "last hour", "last 3 hours", "last 24 hours"]);
  assert.equal(span(5 * DAY, 5 * DAY + 1), localDays(FIXTURE_NOW - 5 * DAY - 1, FIXTURE_NOW - 5 * DAY, "UTC"));
  assert.match(span(0, 5 * DAY), /^[A-Z][a-z]{2} \d+ – /);
});

test("a run never claims a total it does not know: a missing price makes it a floor, none at all counts the trades", () => {
  const sides = (...amounts: (string | null)[]) => groupTrades(amounts.map((usd, n) => post(trade(n + 1, { amounts: dollars(usd) }))), CLOCK)[0]!.run?.bought;
  assert.deepEqual([sides("10", "5"), sides("10", null), sides(null, null)], ["Bought $15", "Bought $10+", "2 buys"]);
});

test("a long run splits into cards of forty without losing a trade", () => {
  const cards = groupTrades(Array.from({ length: 83 }, (_, n) => post(trade(n + 1))), CLOCK);
  assert.deepEqual(cards.map(({ run }) => run?.trades.length), [40, 40, 3]);
  assert.equal(new Set(cards.flatMap(({ run }) => run!.trades.map(({ id }) => id))).size, 83);
});

test("a coin the board does not list is read by its sale, so its card has figures and a Buy; a cancelled sale has none", () => {
  const sale = (digit: string, lifecycle: string, coin = digit) => fixturePresale({ presale_id: `0x${digit.repeat(64)}`, lifecycle, coin_type: `0x${coin}::c::C` });
  const id = (digit: string) => `0x${digit.repeat(64)}`;
  const row = (digit: string, coin = digit) => ({ presale_id: id(digit), coin_type: `0x${coin}::c::C` }) as unknown as AppHomeCoin;
  const launch = { presale_id: null, coin_type: "0xf::c::C" } as unknown as AppHomeCoin;
  const board = boardCoins({ new: [], graduating: [], graduated: [row("a"), launch] });
  const again = sale("e", "migrated", "a");
  const items = [sale("a", "migrated"), sale("b", "migrated"), sale("c", "cancelled"), sale("d", "open"), sale("b", "migrated"), again, sale("9", "migrated", "f")]
    .map((presale) => feedItem({ kind: "presale_claim", why: null, presale }));
  assert.deepEqual(salesOffBoard(board, items), [id("b"), id("d"), id("e")]);
  assert.equal(withReadCoins(board, []), board, "nothing read, nothing new to draw");

  // A second sale of one coin trades as itself, not through the first; a launch's coin, which names no sale, answers for its type.
  const read = { ...row("e", "a"), launch_id: null, curve: null, lifecycle: "migrated", sale: null, graduated_ms: 1, activity: { claimers: 0, latest_ms: 1 } } as unknown as HomeCoin;
  const coins = withReadCoins(board, [read]);
  assert.equal(boardCoinOf(coins, again)?.row.presale_id, id("e"));
  assert.equal(boardCoinOf(coins, sale("a", "migrated"))?.row, board.get(id("a"))?.row);
  assert.equal(boardCoinOf(coins, sale("9", "migrated", "f"))?.row, launch);
  assert.equal(boardCoinOf(coins, sale("e", "cancelled", "a")), undefined);
});

test("a sale's bar is the same from its post and from its read, only while it raises, and never full before it is", () => {
  const raise = { lifecycle: "open", start_ms: 0, end_ms: FIXTURE_NOW + MIN, raised: "430", raise_target: "1000" };
  const bars = (change: Partial<typeof raise>, nowMs = FIXTURE_NOW) => {
    const presale = fixturePresale({ ...raise, ...change });
    const { lifecycle, start_ms, end_ms, raised, raise_target } = presale;
    const read = { presale_id: presale.presale_id, coin_type: "0x1::c::C", launch_id: null, curve: null, lifecycle, graduated_ms: null,
      sale: { start_ms, end_ms, raised, raise_target, participants: 1 }, activity: { claimers: 0, latest_ms: 1 } } as unknown as HomeCoin;
    const coin = withReadCoins(new Map(), [read]).get(presale.presale_id);
    return [homePost(feedItem({ presale }), ctx({ nowMs }))?.view.coin?.curve, saleFill(coin!.raise!, nowMs)];
  };
  assert.deepEqual(bars({}), [43, 43]);
  assert.deepEqual(bars({}, FIXTURE_NOW + 2 * MIN), [null, null], "ended short of its target");
  assert.deepEqual(bars({ lifecycle: "cancelled" }), [null, null]);
  assert.deepEqual(bars({ raised: "9999999999999999", raise_target: "10000000000000000" }), [99, 99]);
});

test("a run an older page can lengthen never shows its figures as final", () => {
  const PAGE = 20;
  const run = (length: number, from = 0) => Array.from({ length }, (_, n) => feedItem({
    kind: n % 2 ? "trade_sell" : "trade_buy", why: null, entry_id: `a:${from + n + 1}:1:0:0`, occurred_at_ms: FIXTURE_NOW - (from + n) * MIN,
  }));
  const others = (length: number, from = 0) => Array.from({ length }, (_, n) => feedItem({
    entry_id: `a:${from + n + 1}:1:0:0`, occurred_at_ms: FIXTURE_NOW - (from + n) * MIN,
  }));
  const totals = (items: readonly FeedItem[], { more = true, loading = true } = {}) => {
    const lastPage = items.slice(Math.floor((items.length - 1) / PAGE) * PAGE);
    const tail = { untilMs: lastPage.at(-1)!.occurred_at_ms, lastPage: new Set(lastPage.map((item) => item.entry_id)), loading };
    const rows = shownItems(items, FIXTURE_NOW).map((item) => post(item));
    return groupTrades(rows, CLOCK, more ? tail : undefined).flatMap(({ run }) => run ? [[run.trades.length, run.total]] : []);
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
  // Forty large trades ranked over what came between them: the card is not final. With posts to scroll past under it
  // the next page is not on its way, so it says what it knows.
  const raised = (under: number) => {
    const rows = [...run(40), ...others(under, 40)].map((item) => post(item));
    return groupTrades(rows, CLOCK, { untilMs: FIXTURE_NOW - 10 * MIN, lastPage: new Set(rows.map(({ view }) => view.id)), loading: true })[0]?.run?.total;
  };
  assert.deepEqual([raised(0), raised(2), raised(3)], ["waiting", "waiting", "floor"]);
  // A floor says so in its figures.
  const floor = groupTrades(run(PAGE).map((item) => post(item)), CLOCK, { untilMs: 0, lastPage: new Set(), loading: false })[0]?.run;
  assert.match(floor?.bought ?? "", /^Bought \$.*\+$/);
});
