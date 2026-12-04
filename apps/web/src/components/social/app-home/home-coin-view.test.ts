import assert from "node:assert/strict";
import test from "node:test";

import type { AppHomeCoin, AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";

import { NO_CHOICE, liveFigures, type LaneChoice } from "./app-home-model.ts";
import { changeView, homeCoinView, phoneFilter } from "./home-coin-view.ts";

const NOW = 1_800_000_000_000;

function coin(key: string, over: Partial<Record<keyof AppHomeCoin, unknown>> = {}): AppHomeCoin {
  return {
    presale_id: null, coin_type: `0x${key}::c::C`, symbol: key.toUpperCase(), name: `${key} coin`, decimals: 9, icon_url: null,
    market_cap_usd: "20000.00", volume_usd: "0.00", holders: 20, holders_as_of_ms: NOW - 60_000,
    progress_bps: 5_000, known_deployer: false, launched_ms: NOW - 120_000, last_trade_ms: NOW - 60_000,
    price_usd: "0.00002", price_as_of_ms: NOW - 60_000, change_24h_bps: 180, spark: [], verified_team: false,
    links: { x: "https://x.com/a", website: null, telegram: "https://t.me/a" },
    live_inputs: { circulating_supply: "1000000000000000000" },
    // The window's own counts. A row that traded is the ordinary case; `events: 0` is the coin
    // whose dollar price only moved because SUI did.
    activity: { scope: "pool", window: "24h", from_ms: NOW - 86_400_000, to_ms: NOW, participants: 3, events: 7, buyers: 2, sellers: 1, backers: 0, claimers: 0, bought: [], sold: [] },
    ...over,
  } as unknown as AppHomeCoin;
}

test("view: a bonding coin with a price but no cap yet shows price × live supply; links and change in the board's words", () => {
  const unpriced = coin("a", { market_cap_usd: null, price_usd: "0.0000094" });
  const view = homeCoinView(unpriced, liveFigures(unpriced), { column: "new", hot: true, nowMs: NOW });
  assert.equal(view.marketCap, "$9.4K", "1B supply × $0.0000094");
  assert.deepEqual(view.change, { text: "+1.8%", dir: "up" });
  assert.deepEqual(view.links, { x: "https://x.com/a", telegram: "https://t.me/a" }, "a missing link is dropped, website is `web`");
  assert.equal(view.age, "2m");
  assert.equal(view.progress, 50);
  assert.equal(view.address, unpriced.coin_type);
  const fresh = coin("b", { market_cap_usd: null, price_usd: null, change_24h_bps: null });
  const blank = homeCoinView(fresh, liveFigures(fresh), { column: "graduated", hot: false, nowMs: NOW });
  assert.equal(blank.marketCap, null, "no price, no cap: never a dash");
  assert.equal(blank.change, null);
  assert.equal(blank.progress, null, "graduated has no curve");
  assert.deepEqual(changeView(0), { text: "0.0%", dir: "flat" }, "zero is neutral");
  assert.deepEqual(changeView(-600), { text: "−6.0%", dir: "down" });
});

test("view: a coin nobody traded shows no percentage, whatever the dollar price did", () => {
  const still = (over: Record<string, unknown> = {}) => coin("c", { activity: { scope: "pool", window: "24h", from_ms: NOW - 86_400_000, to_ms: NOW, participants: 0, events: 0, buyers: 0, sellers: 0, backers: 0, claimers: 0, bought: [], sold: [] }, ...over });
  const quiet = still();
  assert.equal(homeCoinView(quiet, liveFigures(quiet), { column: "new", hot: false, nowMs: NOW }).change, null,
    "the server quotes the move in dollars, so an untraded curve reads as SUI's day, not its own");
  // A trade since the read: live volume says so before the next board read does.
  const traded = still();
  const live = { ...liveFigures(traded), volumeUsd: "120.00" };
  assert.deepEqual(homeCoinView(traded, live, { column: "new", hot: false, nowMs: NOW }).change, { text: "+1.8%", dir: "up" });
});

test("filters: each lane applies only its own chips on the shown figures; Any keeps every row", () => {
  const rows = [
    coin("young", { launched_ms: NOW - 5 * 60_000, market_cap_usd: "8000.00", holders: 40 }),
    coin("old", { launched_ms: NOW - 3 * 3_600_000, market_cap_usd: "90000.00", holders: 5, known_deployer: true }),
    coin("unpriced", { market_cap_usd: null, price_usd: null }),
  ];
  const keys = (out: readonly AppHomeCoin[]) => out.map((row) => row.symbol);
  const pick = (choice: LaneChoice, column: AppHomeColumn = "new") => keys(phoneFilter(rows, column, choice, NOW, liveFigures));
  assert.deepEqual(pick(NO_CHOICE), ["YOUNG", "OLD", "UNPRICED"]);
  assert.deepEqual(pick({ rows: { win: "15" }, known: false }), ["YOUNG", "UNPRICED"]);
  assert.deepEqual(pick({ rows: { mcMin: "5000", mcMax: "10000" }, known: false }), ["YOUNG"], "an unpriced coin never passes a cap bound");
  assert.deepEqual(pick({ rows: { hold: "10" }, known: true }), [], "known deployer and holders combine");
  assert.deepEqual(pick({ rows: { prog: "90" }, known: false }), ["YOUNG", "OLD", "UNPRICED"], "New has no progress chip: ignored");
});
