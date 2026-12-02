import assert from "node:assert/strict";
import test from "node:test";

import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import type { DiscoveryMetrics } from "@blast/core/modules/launchpad-discovery/rows.ts";

import {
  APP_HOME_DEFAULT_PREFS,
  APP_HOME_PREFS_COOKIE,
  NO_FILTERS,
  activeFilters,
  appHomePrefsCookieLine,
  arrivals,
  columnKeys,
  filterColumn,
  hotKeys,
  liveFigures,
  parseAppHomePrefs,
  ringOf,
  type AppHomePrefs,
} from "./app-home-model.ts";

const NOW = 1_800_000_000_000;

function coin(key: string, over: Partial<Record<keyof AppHomeCoin, unknown>> = {}): AppHomeCoin {
  return {
    presale_id: null, coin_type: `0x${key}::c::C`, symbol: key.toUpperCase(), decimals: 9,
    market_cap_usd: "20000.00", volume_usd: "0.00", holders: 20, holders_as_of_ms: NOW - 60_000,
    progress_bps: 5_000, known_deployer: false, launched_ms: NOW - 60_000, last_trade_ms: NOW - 60_000,
    price_usd: "0.00002", price_as_of_ms: NOW - 60_000, change_24h_bps: 100,
    live_inputs: { circulating_supply: "1000000000000000000" },
    ...over,
  } as unknown as AppHomeCoin;
}

test("prefs: the cookie round-trips encoded (document.cookie) and decoded (the server's store); junk is the default", () => {
  const prefs: AppHomePrefs = {
    ...APP_HOME_DEFAULT_PREFS, window: "5m", view: "grid", pay: "usdc", amount: "12.5",
    filters: { ...APP_HOME_DEFAULT_PREFS.filters, graduating: { ...NO_FILTERS, minProgress: 80 } },
  };
  const line = appHomePrefsCookieLine(prefs, true);
  assert.match(line, new RegExp(`^${APP_HOME_PREFS_COOKIE.replace(".", "\\.")}=`));
  assert.match(line, /; Secure$/);
  const encoded = line.slice(APP_HOME_PREFS_COOKIE.length + 1, line.indexOf(";"));
  assert.deepEqual(parseAppHomePrefs(encoded), prefs);
  assert.deepEqual(parseAppHomePrefs(decodeURIComponent(encoded)), prefs);
  for (const bad of [undefined, "", "{", "%7B", "[]", "null"]) assert.deepEqual(parseAppHomePrefs(bad), APP_HOME_DEFAULT_PREFS, String(bad));
  const tampered = parseAppHomePrefs(JSON.stringify({ window: "7d", view: "table", pay: "usdc", amount: "0", filters: { new: { minHolders: 7 } } }));
  assert.equal(tampered.window, "1h");
  assert.equal(tampered.view, "list");
  assert.equal(tampered.amount, "5", "an invalid amount falls back to the pay coin's default");
  assert.equal(tampered.filters.new.minHolders, 0);
});

test("filters: each column applies only its own fields; counts what differs", () => {
  const rows = [coin("a", { market_cap_usd: "5000.00", progress_bps: 9_500 }), coin("b", { known_deployer: true, launched_ms: NOW - 7_200_000 })];
  assert.deepEqual(filterColumn(rows, "new", { ...NO_FILTERS, minMarketCap: 10_000 }, NOW).map((row) => row.symbol), ["B"]);
  assert.deepEqual(filterColumn(rows, "new", { ...NO_FILTERS, within: "1h" }, NOW).map((row) => row.symbol), ["A"]);
  assert.deepEqual(filterColumn(rows, "new", { ...NO_FILTERS, knownDeployer: true }, NOW).map((row) => row.symbol), ["B"]);
  assert.deepEqual(filterColumn(rows, "graduating", { ...NO_FILTERS, minProgress: 90 }, NOW).map((row) => row.symbol), ["A"]);
  assert.equal(filterColumn(rows, "graduated", { ...NO_FILTERS, knownDeployer: true, minProgress: 90 }, NOW).length, 2, "fields a column lacks never filter it");
  assert.equal(activeFilters({ ...NO_FILTERS, minVolume: 1_000, knownDeployer: true }), 2);
});

test("HOT is the column's top three by priced volume, never a coin without volume", () => {
  const rows = [coin("a", { volume_usd: "10.00" }), coin("b", { volume_usd: "500.00" }), coin("c"), coin("d", { volume_usd: "40.00" }), coin("e", { volume_usd: "90.00" })];
  assert.deepEqual([...hotKeys(rows)].sort(), [rows[1], rows[3], rows[4]].map((row) => row.coin_type).sort());
  assert.equal(hotKeys([coin("z")]).size, 0);
});

test("arrivals: only the same window read again names a column with a new coin", () => {
  const before = columnKeys({ new: [coin("a")], graduating: [coin("b")], graduated: [] });
  assert.deepEqual(arrivals(null, before), []);
  assert.deepEqual(arrivals(before, before), []);
  const after = columnKeys({ new: [coin("x"), coin("a")], graduating: [], graduated: [coin("g")] });
  assert.deepEqual(arrivals(before, after), ["new", "graduated"]);
});

test("live figures: a newer discovery observation replaces the read's; an older one never does", () => {
  const row = coin("a");
  const newer = { holders: 33, market: { market_cap_usd: "40000.00", change_24h_bps: "250", interval_end_ms: NOW } } as unknown as DiscoveryMetrics;
  const live = liveFigures(row, { metric: newer, progressBps: 6_100 });
  assert.equal(live.marketCapUsd, "40000.00");
  assert.equal(live.priceUsd, "0.00004");
  assert.equal(live.changeBps, 250);
  assert.equal(live.holders, 33);
  assert.equal(live.progressBps, 6_100);
  assert.equal(live.asOfMs, NOW);
  const older = { holders: 1, market: { market_cap_usd: "1.00", change_24h_bps: "1", interval_end_ms: NOW - 3_600_000 } } as unknown as DiscoveryMetrics;
  const kept = liveFigures(row, { metric: older });
  assert.equal(kept.marketCapUsd, "20000.00");
  assert.equal(kept.holders, 20);
  assert.equal(liveFigures(coin("g", { progress_bps: 10_000 }), { progressBps: 9_000 }).progressBps, 10_000, "a graduated curve stays whole");
});

test("ring: fills with progress, gold from 90 %, whole and plain once graduated", () => {
  assert.deepEqual(ringOf(null, "new"), { fill: 0, gold: false });
  assert.deepEqual(ringOf(4_250, "new"), { fill: 42.5, gold: false });
  assert.deepEqual(ringOf(9_000, "graduating"), { fill: 90, gold: true });
  assert.deepEqual(ringOf(12_000, "graduating"), { fill: 100, gold: true });
  assert.deepEqual(ringOf(3_000, "graduated"), { fill: 100, gold: false });
});
