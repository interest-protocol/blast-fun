import assert from "node:assert/strict";
import test from "node:test";

import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import type { DiscoveryMetrics } from "@blast/core/modules/launchpad-discovery/rows.ts";

import {
  APP_HOME_DEFAULT_PREFS,
  APP_HOME_PREFS_COOKIE,
  NO_FILTERS,
  capNumber,
  NO_TAB_FILTER,
  activeFilters,
  changeText,
  appHomePrefsCookieLine,
  filterColumn,
  hotKeys,
  liveFigures,
  parseAppHomePrefs,
  quickAmountOf,
  quickBuyAction,
  withPay,
  withQuick,
  ringOf,
  type AppHomePrefs,
} from "./app-home-model.ts";
import type { LiveStat } from "./app-home-live.ts";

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
    ...APP_HOME_DEFAULT_PREFS, view: "grid", pay: "usdc", amount: "12.5", amounts: { sui: "3", usdc: "12.5" }, slippageBps: 300, tab: "following", lane: "graduated",
    trendingWindow: "24h", tabFilters: { ...APP_HOME_DEFAULT_PREFS.tabFilters, trending: { ranges: { mc: { min: "10K", max: "1.5M" } }, verified: false }, following: { ranges: {}, verified: true } },
    filters: { ...APP_HOME_DEFAULT_PREFS.filters, graduating: { ...NO_FILTERS, minProgress: 80 } },
    phone: { ...APP_HOME_DEFAULT_PREFS.phone, new: { rows: { win: "15", mcMin: "5000" }, known: true } }, sort: "gainers",
  };
  const line = appHomePrefsCookieLine(prefs, true);
  assert.match(line, new RegExp(`^${APP_HOME_PREFS_COOKIE.replace(".", "\\.")}=`));
  assert.match(line, /; Secure$/);
  const encoded = line.slice(APP_HOME_PREFS_COOKIE.length + 1, line.indexOf(";"));
  assert.deepEqual(parseAppHomePrefs(encoded), prefs);
  assert.deepEqual(parseAppHomePrefs(decodeURIComponent(encoded)), prefs);
  for (const bad of [undefined, "", "{", "%7B", "[]", "null"]) assert.deepEqual(parseAppHomePrefs(bad), APP_HOME_DEFAULT_PREFS, String(bad));
  const tampered = parseAppHomePrefs(JSON.stringify({ window: "7d", view: "table", pay: "usdc", amount: "0", filters: { new: { minHolders: 7 } } }));
  assert.equal("window" in tampered, false, "an old cookie's window is dropped: Launches is always the day");
  assert.equal(tampered.view, "list");
  assert.equal(tampered.amount, "5", "an invalid amount falls back to the pay coin's default");
  assert.equal(tampered.filters.new.minHolders, 0);
  const junk = parseAppHomePrefs(JSON.stringify({ slippageBps: 7, lane: "bonding", tab: "blast", trendingWindow: "7d", tabFilters: { trending: "x", posts: { verified: true } } }));
  assert.equal(junk.slippageBps, 100);
  assert.equal(parseAppHomePrefs(JSON.stringify({ slippageBps: 1_000 })).slippageBps, 500, "an old 10% choice keeps the top, 5%: quotes take no more");
  assert.equal(junk.lane, "new", "a lane that does not exist reads as New");
  assert.equal(junk.tab, "launches");
  assert.equal(junk.trendingWindow, "1h", "Trending answers 1 h and 24 h only");
  assert.deepEqual(junk.tabFilters, APP_HOME_DEFAULT_PREFS.tabFilters, "only list tabs have Filters");
});

test("quick buy: each pay coin keeps its own amount; switching coin brings it back", () => {
  const sui = withQuick(APP_HOME_DEFAULT_PREFS, { amount: "25", pay: "sui", slippageBps: 100 });
  const usdc = withQuick(withPay(sui, "usdc"), { amount: "50", pay: "usdc", slippageBps: 100 });
  assert.deepEqual(usdc.amounts, { sui: "25", usdc: "50" });
  assert.deepEqual([withPay(usdc, "sui").pay, withPay(usdc, "sui").amount], ["sui", "25"]);
  assert.equal(withPay(APP_HOME_DEFAULT_PREFS, "usdc").amount, "5", "a coin never set pays its default");
  const read = parseAppHomePrefs(JSON.stringify({ pay: "usdc", amount: "50", amounts: { sui: "25", usdc: "9" } }));
  assert.deepEqual(read.amounts, { sui: "25", usdc: "50" }, "the pay coin's amount wins over a stale copy");
  assert.deepEqual(parseAppHomePrefs(JSON.stringify({ amounts: { sui: "0", usdc: "x" } })).amounts, { sui: "1", usdc: "5" });
});

test("where the trader was comes back: grid on Graduated, Trending on 24 h, every tab", () => {
  // Jose, 2026-12-04: "if a user was on home on grid -> graduated the next time he logs in. he should be there".
  const back = (prefs: AppHomePrefs) => {
    const line = appHomePrefsCookieLine(prefs, false);
    return parseAppHomePrefs(line.slice(APP_HOME_PREFS_COOKIE.length + 1, line.indexOf(";")));
  };
  const graduated = back({ ...APP_HOME_DEFAULT_PREFS, view: "grid", lane: "graduated" });
  assert.deepEqual([graduated.view, graduated.lane], ["grid", "graduated"]);
  for (const tab of ["launches", "trending", "following", "posts"] as const) assert.equal(back({ ...APP_HOME_DEFAULT_PREFS, tab }).tab, tab);
  for (const lane of ["new", "graduating", "graduated"] as const) assert.equal(back({ ...APP_HOME_DEFAULT_PREFS, lane }).lane, lane);
  assert.equal(back({ ...APP_HOME_DEFAULT_PREFS, trendingWindow: "24h" }).trendingWindow, "24h");
  assert.equal(parseAppHomePrefs(undefined).lane, "new", "no cookie: Launches, New, as a list");
  assert.equal(parseAppHomePrefs(undefined).tab, "launches");
  assert.equal(parseAppHomePrefs(undefined).view, "list");
});

test("tab filters: typed boxes come back; junk and empty boxes are not stored", () => {
  const typed = {
    ...APP_HOME_DEFAULT_PREFS,
    tabFilters: { ...APP_HOME_DEFAULT_PREFS.tabFilters, launches: { ranges: { mc: { min: "50K" }, vol: {}, liq: { max: "x".repeat(5_000) } }, verified: true } },
  };
  const line = appHomePrefsCookieLine(typed, false);
  assert.ok(line.length < 1_000, "a pasted wall of text never reaches the cookie");
  const read = parseAppHomePrefs(line.slice(APP_HOME_PREFS_COOKIE.length + 1, line.indexOf(";")));
  assert.deepEqual(read.tabFilters.launches, { ranges: { mc: { min: "50K" } }, verified: true });
  assert.equal(read.tabFilters.trending, APP_HOME_DEFAULT_PREFS.tabFilters.trending);
  const cleared = { ...typed, tabFilters: { ...typed.tabFilters, launches: { ranges: { mc: {} }, verified: false } } };
  assert.equal(appHomePrefsCookieLine(cleared, false), appHomePrefsCookieLine(APP_HOME_DEFAULT_PREFS, false), "cleared boxes store the same cookie as none");
  const odd = parseAppHomePrefs(JSON.stringify({ tabFilters: { launches: { ranges: { "<x>": { min: "5" }, mc: { min: "5", mid: "7", max: 9 } }, verified: "yes" } } }));
  assert.deepEqual(odd.tabFilters.launches, { ranges: { mc: { min: "5" } }, verified: false });
});

test("every range end that filters during the visit comes back on the next, and nothing else is stored", () => {
  const ends = ["5K", " 1.2m ", "950", "999999999B", "123456789.123456", ".5M", "1000000000", "0.0000001", "5Q", "1e9", ""];
  for (const text of ends) {
    const prefs = { ...APP_HOME_DEFAULT_PREFS, tabFilters: { ...APP_HOME_DEFAULT_PREFS.tabFilters, launches: { ranges: { mc: { min: text } }, verified: false } } };
    const line = appHomePrefsCookieLine(prefs, false);
    const back = parseAppHomePrefs(line.slice(APP_HOME_PREFS_COOKIE.length + 1, line.indexOf(";"))).tabFilters.launches.ranges.mc?.min;
    assert.equal(capNumber(back), capNumber(text), JSON.stringify(text));
  }
});

test("a stored filter the board cannot show or answer is dropped, so it never empties a list unseen", () => {
  // `liq` is a real Trending range the popover hides and no read carries; `zzz` is any other well-formed id.
  const ranges = parseAppHomePrefs(JSON.stringify({ tabFilters: { trending: { ranges: { liq: { min: "5K" }, zzz: { max: "1M" }, vol: { min: "1K" } } } } }));
  assert.deepEqual(ranges.tabFilters.trending, { ranges: { vol: { min: "1K" } }, verified: false });
  const onlyUnknown = parseAppHomePrefs(JSON.stringify({ tabFilters: { launches: { ranges: { liq: { min: "5K" } } } } }));
  assert.equal(onlyUnknown.tabFilters.launches, NO_TAB_FILTER);
  // A lane chip's value is Any or a number: a word would fail every row's comparison.
  const chips = parseAppHomePrefs(JSON.stringify({ phone: { graduated: { rows: { mcMin: "abc", hold: "50", last: "any", prog: "1e9" } } } }));
  assert.deepEqual(chips.phone.graduated.rows, { hold: "50", last: "any" });
});

test("prefs back at the defaults remove the cookie; anything else keeps it a year", () => {
  assert.equal(appHomePrefsCookieLine(APP_HOME_DEFAULT_PREFS, true), `${APP_HOME_PREFS_COOKIE}=; Max-Age=0; Path=/; SameSite=Lax; Secure`);
  const back = { ...APP_HOME_DEFAULT_PREFS, lane: "graduated" as const };
  assert.match(appHomePrefsCookieLine(back, false), /; Max-Age=31536000; Path=\/; SameSite=Lax$/);
  assert.match(appHomePrefsCookieLine({ ...back, lane: "new" }, false), /=; Max-Age=0;/, "swiping back to New leaves no cookie");
});

test("lane: the cookie key ignores v1 cookies", () => {
  assert.equal(APP_HOME_PREFS_COOKIE, "blast.appHome.v2", "v1 cookies carried unchosen lanes; the key moved so they are not read");
  const odd = parseAppHomePrefs(JSON.stringify({ phone: { new: { rows: { win: "5", "<x>": "1", hold: { a: 1 } }, known: "yes" } }, sort: "drop table" }));
  assert.deepEqual(odd.phone.new, { rows: { win: "5" }, known: false });
  assert.equal(odd.sort, "trending");
});

test("quick amount: a comma decimal reads as a point", () => {
  assert.equal(quickAmountOf(" 2,5 "), "2.5");
  assert.equal(quickAmountOf("10"), "10");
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

test("live figures: a newer display price moves the market cap with it, also on a row without mobile_market", () => {
  const row = coin("a", { lifecycle: "migrated", price_as_of_ms: NOW - 60_000, live_inputs: { circulating_supply: "1000000000000000000", total_supply: "1000000000000000000", open_1h_usd: null, open_24h_usd: null, baselines_until_ms: NOW + 3_600_000 } });
  assert.equal(row.mobile_market, undefined);
  const live = liveFigures(row, { price: { coin_type: row.coin_type, usd_price: "0.00003", as_of_ms: NOW, checkpoint: 1 } as never });
  assert.equal(live.priceUsd, "0.00003");
  assert.equal(live.marketCapUsd, "30000.00");
});

test("ring: fills with progress, gold from 90 %, none once graduated", () => {
  assert.deepEqual(ringOf(null, "new"), { fill: 0, gold: false });
  assert.deepEqual(ringOf(4_250, "new"), { fill: 42.5, gold: false });
  assert.deepEqual(ringOf(9_000, "graduating"), { fill: 90, gold: true });
  assert.deepEqual(ringOf(12_000, "graduating"), { fill: 100, gold: true });
  assert.equal(ringOf(3_000, "graduated"), null, "a graduated row has no ring");
});

const stat = (over: Partial<LiveStat> = {}): LiveStat => ({
  checkpoint: 10, atMs: NOW, lifecycle: "live", marketCapUsd: "50000.00", changeBps: 900, holders: null, progressBps: 3_000, windows: {}, ...over,
});

test("live figures: a newer coin_stats frame drives cap, change and holders; a frame without holders keeps them", () => {
  const row = coin("a");
  const live = liveFigures(row, { stat: stat({ holders: 41 }), window: "24h" });
  assert.equal(live.marketCapUsd, "50000.00");
  assert.equal(live.priceUsd, "0.00005");
  assert.equal(live.changeBps, 900);
  assert.equal(live.changeWindow, "24h");
  assert.equal(live.holders, 41);
  assert.equal(liveFigures(row, { stat: stat() }).holders, 20, "no holders in the frame: the read's stay");
  assert.equal(liveFigures(row, { stat: stat({ atMs: NOW - 3_600_000 }) }).marketCapUsd, "20000.00", "an older frame never replaces a newer read");
});

test("change follows the picked window and names it; volume too", () => {
  const row = coin("a", { volume_usd: "12.00", live_inputs: { circulating_supply: "1000000000000000000", open_1h_usd: "0.00001" }, mobile_market: { market_cap_usd: null, change_1h_bps: 77 } });
  const windows = { "5m": { volumeUsd: "300.00", changeBps: 1_200 } };
  const five = liveFigures(row, { stat: stat({ windows }), window: "5m" });
  assert.deepEqual([five.changeBps, five.changeWindow, five.volumeUsd], [1_200, "5m", "300.00"]);
  const hour = liveFigures(row, { window: "1h" });
  assert.deepEqual([hour.changeBps, hour.changeWindow, hour.volumeUsd], [10_000, "1h", "12.00"], "1 h from the read's baseline and price");
  const noBase = liveFigures(coin("b", { mobile_market: { market_cap_usd: null, change_1h_bps: 77 } }), { window: "1h" });
  assert.deepEqual([noBase.changeBps, noBase.changeWindow], [77, "1h"]);
  const six = liveFigures(row, { window: "6h" });
  assert.deepEqual([six.changeBps, six.changeWindow], [100, "24h"], "without a 6 h figure the 24 h move shows, labelled 24h");
  assert.equal(changeText(1_200), "+12.0%");
  assert.equal(changeText(null), "—");
  assert.equal(changeText(-1_354), "\u221213.5%", "one decimal, a real minus");
  assert.equal(changeText(3), "0.0%");
  assert.equal(changeText(123_456), "+1235%");
});

test("⚡: every route names what it spends, in the coin it is paid in", () => {
  const quick = { amount: "2", pay: "sui", slippageBps: 300 } as const;
  const trade = { coin_type: "0xa::c::C", symbol: "A", name: "A", decimals: 9, icon_url: null, usd_price: null, presale_id: null };
  const sui = coin("a", { quote: { type: "0x2::sui::SUI", symbol: "SUI", decimals: 9 } });
  const usdc = coin("b", { quote: { type: "0xu::usdc::USDC", symbol: "USDC", decimals: 6 } });
  const other = coin("c", { quote: { type: "0xd::deep::DEEP", symbol: "DEEP", decimals: 6 } });
  assert.deepEqual(quickBuyAction(sui, "curve", trade, quick), { action: { side: "buy", coin: trade, amount: "2", slippageBps: 300 }, spend: { amount: "2", pay: "sui" } });
  assert.deepEqual(quickBuyAction(usdc, "curve", trade, quick), { action: { side: "buy", coin: trade, amount: "5", slippageBps: 300 }, spend: { amount: "5", pay: "usdc" } }, "a USDC curve spends USDC's default, never the SUI amount");
  assert.deepEqual(quickBuyAction(usdc, "swap", trade, quick), { action: { side: "buy", coin: trade, pay: "sui", amount: "2", slippageBps: 300 }, spend: { amount: "2", pay: "sui" } });
  assert.deepEqual(quickBuyAction(usdc, "join", trade, quick), { action: { side: "buy", coin: trade, pay: "usdc", amount: "5" }, spend: { amount: "5", pay: "usdc" } });
  assert.deepEqual(quickBuyAction(other, "curve", trade, quick), { action: { side: "buy", coin: trade }, spend: null }, "no quick amount for another quote coin");
  const saved = { ...quick, amounts: { sui: "2", usdc: "40" } } as const;
  assert.deepEqual(quickBuyAction(usdc, "curve", trade, saved).spend, { amount: "40", pay: "usdc" }, "a USDC curve spends USDC's own saved amount");
});
