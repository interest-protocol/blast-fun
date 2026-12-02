import assert from "node:assert/strict";
import test from "node:test";

import type { HomeCoin, HomeTrader } from "@blast/core/modules/social/contracts/home.ts";

import { FOLLOWING_PAGE_CAP, followingColumn, followingNeedsMore, followingPools, followingRows, winningTraders } from "./app-home-following.ts";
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
  assert.equal(filling!.volume_usd, "0.00");
  assert.equal(done!.pool_key, null, "a graduated coin's numbers come from the price stream");
  assert.equal(done!.progress_bps, 10_000);
  assert.equal(done!.volume_usd, "1234.50");
  assert.equal(followingRows([coin("6", { mobile_market: undefined })])[0]!.market_cap_usd, null);
});

test("following pages: read on while too few rows qualify and more exist, never past the cap", () => {
  const read = (count: number, pages = 9) => Array.from({ length: count }, (_, index) => ({ page: index + 1, pages }));
  assert.equal(followingNeedsMore(0, 20, [], true), false, "nothing to follow before the first page");
  assert.equal(followingNeedsMore(3, 20, read(1), true), true, "a page of mostly presales reads the next");
  assert.equal(followingNeedsMore(3, 20, read(1), false), false, "a fetching or failed read waits, so a failed page never loops");
  assert.equal(followingNeedsMore(20, 20, read(1), true), false, "enough rows stop");
  assert.equal(followingNeedsMore(3, 20, read(2, 2), true), false, "the last page stops");
  assert.equal(followingNeedsMore(0, 20, read(FOLLOWING_PAGE_CAP), true), false, "the cap stops");
});

test("following column: filling under 40 % is New, past it or ready is Graduating, migrated is Graduated", () => {
  const [low, high, ready, migrated] = followingRows([
    coin("1"),
    coin("2", { curve: { lifecycle: "live", progress_bps: 4_000, quote_remaining: "1" } }),
    coin("3", { curve: { lifecycle: "migration_ready", progress_bps: 10_000, quote_remaining: "0" } }),
    coin("4", { lifecycle: "migrated", curve: null }),
  ]);
  assert.deepEqual([low, high, ready, migrated].map((row) => followingColumn(row!)), ["new", "graduating", "graduating", "graduated"]);
});

test("following pools: only rows in view, curves only, at most the board's cap", () => {
  const rows = followingRows(Array.from({ length: 30 }, (_, i) => coin(i.toString(16).padStart(2, "0"), { launch_id: `0x${i.toString(16).padStart(64, "0")}` })));
  assert.deepEqual(followingPools(rows, new Set()), []);
  const all = new Set(rows.map((row) => statKey(row.coin_type)));
  const pools = followingPools(rows, all);
  assert.equal(pools.length, 24);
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
