import assert from "node:assert/strict";
import test from "node:test";

import { trackedPoolCoins } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { quietForDay } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_COINS_MAX_IDS, type HomeCoin, type HomeTrader } from "@blast/core/modules/social/contracts/home.ts";

import { boughtByFollows, discoverRows, FOLLOWING_PAGE_CAP, followedOrder, followingColumn, followingKeys, followingNeedsMore, followingSettled, followingTruncated, followingState, followingPools, followingRows, inFollowing, joinFollowing, winningTraders, withMarketFigures } from "./app-home-following.ts";
import { savedCoinBatches, savedCoinRows } from "./my-coins.ts";
import { statKey } from "./app-home-live.ts";

const LAUNCH = `0x${"a".repeat(64)}`;
const PRESALE = `0x${"b".repeat(64)}`;

function coin(key: string, over: Partial<Record<keyof HomeCoin, unknown>> = {}): HomeCoin {
  return {
    presale_id: null, launch_id: LAUNCH, coin_type: `0x${key}::c::C`, symbol: key.toUpperCase(), lifecycle: "live", sale: null,
    curve: { lifecycle: "live", progress_bps: 1_200, quote_remaining: "1" },
    activity: { scope: "followed", window: "24h", latest_ms: 5 },
    mobile_market: { market_cap_usd: "41000.5", change_1h_bps: 10 },
    ...over,
  } as unknown as HomeCoin;
}

test("a full Following read signals only pages left out by its cap", () => {
  const read = Array.from({ length: FOLLOWING_PAGE_CAP }, (_, i) => ({ page: i + 1, pages: FOLLOWING_PAGE_CAP + 1 }));
  assert.equal(followingTruncated(read.slice(0, -1)), false);
  assert.equal(followingTruncated(read), true);
  assert.equal(followingTruncated(read.map(item => ({ ...item, pages: FOLLOWING_PAGE_CAP }))), false);
});

test("following rows: bonding and graduated coins only, each once, as board rows", () => {
  const curve = coin("1");
  const graduated = coin("2", { lifecycle: "migrated", curve: { lifecycle: "migrated", progress_bps: 10_000, quote_remaining: null }, dex_volume: { usd: "1234.5", usd_complete: true } });
  const presale = coin("3", { presale_id: PRESALE, launch_id: null, sale: { start_ms: 1 } });
  const migratedPresale = coin("4", { presale_id: PRESALE, launch_id: null, lifecycle: "migrated" });
  const tracked = coin("5", { launch_id: null, curve: null });
  const rows = followingRows([curve, presale, graduated, migratedPresale, tracked, coin("1")]);
  assert.deepEqual(rows.map((row) => row.symbol), ["1", "2"]);

  const [filling, done] = rows;
  assert.equal(filling!.market_cap_usd, "41000.50");
  assert.equal(filling!.progress_bps, 1_200);
  assert.equal(filling!.pool_key, `blast_curve:${LAUNCH}`);
  assert.equal(filling!.last_trade_ms, 5);
  const claimed = coin("7", { activity: { scope: "pool", window: "24h", latest_ms: 5, buyers: 1, sellers: 0, claimers: 1 } });
  const [mixed] = followingRows([claimed]);
  assert.equal(mixed!.last_trade_ms, null, "the newest event can be the claim, not the buy");
  assert.equal(quietForDay({ ...mixed!, venue: "blast_curve" }, 6), false, "yet the day had a buyer");
  assert.equal(filling!.volume_usd, "0.00");
  assert.equal(done!.pool_key, null, "a graduated coin's numbers come from the price stream");
  assert.equal(done!.progress_bps, 10_000);
  assert.equal(done!.volume_usd, "1234.50");
  assert.equal(followingRows([coin("6", { mobile_market: undefined })])[0]!.market_cap_usd, null);
});

test("Launches matches followed buys including migrated sales and excludes sell-only rows", () => {
  const graduated = coin("a", { presale_id: PRESALE, launch_id: null, lifecycle: "migrated", curve: null,
    sale: { start_ms: 1 }, activity: { buyers: 1 } });
  const held = coin("b", { activity: { buyers: 2 } });
  const sold = coin("c", { activity: { buyers: 0, sellers: 2 } });
  assert.deepEqual(followingKeys([graduated, held, sold, graduated], new Set()), new Set([statKey(graduated.coin_type), statKey(held.coin_type)]));
});

test("Following holds your own coins as well: a presale under its presale id, before and after it lists", () => {
  const quiet = coin("a", { activity: { buyers: 0, events: 0, latest_ms: null } });
  const sale = coin("b", { presale_id: PRESALE, launch_id: null, sale: { start_ms: 1 } });
  const keys = followingKeys([coin("c", { activity: { buyers: 1 } })], new Set([quiet.coin_type, PRESALE]));
  assert.deepEqual([quiet, sale, coin("b", { presale_id: PRESALE, lifecycle: "migrated" }), coin("c")].map((row) => inFollowing(keys, row)), [true, true, true, true]);
  assert.deepEqual([coin("d"), coin("e", { presale_id: `0x${"c".repeat(64)}` })].map((row) => inFollowing(keys, row)), [false, false]);
});

test("Following is one list: a coin you follow that your people also bought is one row, and your quiet coins come after theirs", () => {
  const bought = followingRows([coin("1"), coin("2")]);
  const own = discoverRows([coin("3", { activity: { buyers: 0, latest_ms: null } }), coin("2")]);
  assert.deepEqual(joinFollowing(bought, own).map((row) => row.symbol), ["1", "2", "3"]);
  assert.deepEqual(joinFollowing([], own).map((row) => row.symbol), ["3", "2"]);
});

test("followed coins: one a followed account bought shows; one they only sold does not", () => {
  const [row] = followingRows([coin("8")]);
  assert.ok(row);
  assert.equal(boughtByFollows({ ...row, activity: { ...row.activity, buyers: 1, sellers: 0 } }), true);
  assert.equal(boughtByFollows({ ...row, activity: { ...row.activity, buyers: 0, sellers: 2 } }), false);
});

test("followed coins show the market's figures in the followed order; a coin not read yet keeps its own row", () => {
  const followed = followingRows([coin("1"), coin("2")]);
  const market = [coin("2", { activity: { scope: "pool", window: "24h", latest_ms: 9 }, dex_volume: { usd: "50", usd_complete: true } })];
  const rows = withMarketFigures(followed, market);
  assert.deepEqual(rows.map((row) => row.symbol), ["1", "2"]);
  assert.equal(rows[0], followed[0]);
  assert.equal(rows[1]!.volume_usd, "50.00");
  assert.equal(rows[1]!.last_trade_ms, 9);
});

test("followed coins rank by the sort's figure, high first; unknown last; ties keep the newest buys first", () => {
  const rows = ["a", "b", "c", "d", "e"] as const;
  const figures: Record<string, number | null> = { a: 5, b: null, c: 50, d: 20, e: 5 };
  assert.deepEqual(followedOrder(rows, "marketCap", (row) => figures[row] ?? null), ["c", "d", "a", "e", "b"]);
  assert.deepEqual(followedOrder(rows, "trending", () => null), rows, "no figure at all keeps the read's order");
});

test("discover rows: Trending keeps every coin the read ranked, not only Blast launches", () => {
  const curve = coin("1");
  const presale = coin("3", { presale_id: PRESALE, launch_id: null, sale: { start_ms: 1 } });
  const tracked = coin("5", { launch_id: null, curve: null });
  const rows = discoverRows([curve, presale, tracked, coin("1")]);
  assert.deepEqual(rows.map((row) => row.symbol), ["1", "3", "5"], "a presale and a tracked pool are trending coins too");
  assert.equal(rows.find((row) => row.symbol === "5")!.pool_key, null, "a coin with no launch has no curve pool");
});

test("discover rows: volume falls back to the window's priced trades, so a tracked pool is not $0", () => {
  const amounts = { bought: [{ usd: "900.25", atoms: null }], sold: [{ usd: "100.25", atoms: null }], committed: [] };
  const tracked = coin("5", { launch_id: null, curve: null, activity: { scope: "tracked", window: "24h", latest_ms: 5, ...amounts } });
  assert.equal(discoverRows([tracked])[0]!.volume_usd, "1000.50", "bought plus sold, as the server ranks on");

  const unpriced = coin("6", { launch_id: null, curve: null, activity: { scope: "tracked", window: "24h", latest_ms: 5, bought: [{ usd: null, atoms: "1" }], sold: [], committed: [] } });
  assert.equal(discoverRows([unpriced])[0]!.volume_usd, "0.00", "nothing priced leaves no figure to show");

  const dex = coin("7", { dex_volume: { usd: "42.5", usd_complete: true }, activity: { scope: "tracked", window: "24h", latest_ms: 5, ...amounts } });
  assert.equal(discoverRows([dex])[0]!.volume_usd, "42.50", "the one dex figure wins when the read carries it");
});

test("following pages: read on while more exist, never past the cap", () => {
  const read = (count: number, pages = 9) => Array.from({ length: count }, (_, index) => ({ page: index + 1, pages }));
  assert.equal(followingNeedsMore([], true), false, "nothing to follow before the first page");
  assert.equal(followingNeedsMore(read(1), true), true, "more pages read the next, so the list ranks the whole set");
  assert.equal(followingNeedsMore(read(1), false), false, "a fetching or failed read waits, so a failed page never loops");
  assert.equal(followingNeedsMore(read(2, 2), true), false, "the last page stops");
  assert.equal(followingNeedsMore(read(FOLLOWING_PAGE_CAP), true), false, "the cap stops");
});

test("a Following list is empty only once every page is read; a failure says so; rows show as soon as there are any", () => {
  const read = { rows: 0, failed: false, swept: true, unread: false, follows: 3 };
  assert.equal(followingState(read), "quiet", "your traders bought nothing in the window");
  assert.equal(followingState({ ...read, follows: 0 }), "none", "you follow nobody");
  assert.equal(followingState({ ...read, unread: true }), "loading", "pages still to read (after a retried page): not empty yet");
  assert.equal(followingState({ ...read, swept: false }), "loading");
  assert.equal(followingState({ ...read, failed: true, unread: true }), "failed");
  assert.equal(followingState({ ...read, rows: 2, failed: true }), "rows", "rows read before a failed page stay up");
});

test("a Following list shows its rows once every page is in, or a later page failed; a failed first read loads afresh", () => {
  const read = (count: number, pages = 9) => Array.from({ length: count }, (_, index) => ({ page: index + 1, pages }));
  assert.equal(followingSettled(undefined, false), false, "nothing read yet");
  assert.equal(followingSettled(undefined, true), false, "a failed first read: its retry shows loading, not an empty list");
  assert.equal(followingSettled(read(1), false), false, "more pages to come: rows wait, so none moves as they land");
  assert.equal(followingSettled(read(2, 2), false), true, "the last page");
  assert.equal(followingSettled(read(FOLLOWING_PAGE_CAP), false), true, "the cap");
  assert.equal(followingSettled(read(2), true), true, "a failed later page keeps the rows read so far");
});

test("following column: below 50% is New, at 50% or ready is Bonding, migrated is Graduated", () => {
  const [low, high, ready, migrated] = followingRows([
    coin("1", { curve: { lifecycle: "live", progress_bps: 4_999, quote_remaining: "1" } }),
    coin("2", { curve: { lifecycle: "live", progress_bps: 5_000, quote_remaining: "1" } }),
    coin("3", { curve: { lifecycle: "migration_ready", progress_bps: 10_000, quote_remaining: "0" } }),
    coin("4", { lifecycle: "migrated", curve: null }),
  ]);
  assert.deepEqual([low, high, ready, migrated].map((row) => followingColumn(row!)), ["new", "graduating", "graduating", "graduated"]);
});

test("following pools: only rows in view, curves only, cover the entire visible page", () => {
  const rows = followingRows(Array.from({ length: 50 }, (_, i) => coin(i.toString(16).padStart(2, "0"), { launch_id: `0x${i.toString(16).padStart(64, "0")}` })));
  assert.deepEqual(followingPools(rows, new Set()), []);
  const all = new Set(rows.map((row) => statKey(row.coin_type)));
  const pools = followingPools(rows, all);
  assert.equal(pools.length, 50);
  assert.ok(pools.every((pool) => pool.startsWith("blast_curve:")));
});

test("top traders: named public accounts in profit only", () => {
  const trader = (key: string, actor: unknown, pnl: string | null, open = true) =>
    ({ key, actor, portfolio: { public: open, value_usd: null, pnl_usd: pnl } }) as unknown as HomeTrader;
  const account = (callsign: string) => ({ type: "account", callsign });
  const kept = winningTraders([
    trader("c:up", account("up"), "12.00"),
    trader("c:down", account("down"), "-3.00"),
    trader("c:flat", account("flat"), "0.00"),
    trader("c:hidden", account("hidden"), "50.00", false),
    trader("c:none", account("none"), null),
    trader("w:x", { type: "address", address: "0x1" }, "99.00"),
  ]);
  assert.deepEqual(kept.map((row) => row.key), ["c:up"]);
});

test("My coins reads only saved ids, keeping exact registrations out of market batches", () => {
  const exact = trackedPoolCoins().find(coin => "trackingStartedAtMs" in coin)!;
  const ids = Array.from({ length: HOME_COINS_MAX_IDS + 1 }, (_, index) => `0x${index.toString(16).padStart(64, "0")}`);
  const batches = savedCoinBatches(new Set([ids[0]!, exact.coinType, ...ids]));
  assert.deepEqual(batches, [ids.slice(0, -1), [exact.coinType], [ids.at(-1)!]]);
  assert.deepEqual(savedCoinBatches(new Set(ids)), [ids.slice(0, -1), [ids.at(-1)!]]);
  assert.deepEqual(savedCoinBatches(new Set()), []);
});

test("My coins keeps a quiet launch, an ecosystem pool and a presale through graduation in saved order", () => {
  const launch = coin("1", { activity: { buyers: 0, events: 0, latest_ms: null } });
  const sale = coin("2", { presale_id: PRESALE, launch_id: null, curve: null, sale: { start_ms: 1 } });
  const pool = coin("3", { launch_id: null, curve: null });
  const keys = new Set([pool.coin_type, PRESALE, launch.coin_type]);
  const rows = [coin("4"), launch, sale, pool];
  assert.deepEqual(savedCoinRows(keys, rows).map(row => row.symbol), ["3", "2", "1"]);
  const graduated = [coin("2", { presale_id: PRESALE, launch_id: null, curve: null, lifecycle: "migrated" }),
    coin("1", { lifecycle: "migrated", curve: null }), pool];
  assert.deepEqual(savedCoinRows(keys, graduated).map(row => row.progress_bps), [null, 10_000, 10_000]);
  assert.deepEqual(savedCoinRows(new Set([launch.coin_type]), rows).map(row => row.symbol), ["1"]);
  assert.deepEqual(savedCoinRows(new Set(), rows), [], "signed out viewers never reuse cached rows");
});
