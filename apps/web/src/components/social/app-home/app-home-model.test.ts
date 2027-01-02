import assert from "node:assert/strict";
import { blastColumns, moveColumn } from "#web/components/blast-ui/blocks/home/desktop/table-columns.ts";
import test from "node:test";

import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import type { DiscoveryMetrics } from "@blast/core/modules/launchpad-discovery/rows.ts";
import { capNumber } from "#web/components/blast-ui/blocks/home/dollar-text.ts";

import {
  APP_HOME_DEFAULT_PREFS,
  APP_HOME_PREFS_COOKIE,
  NO_CHOICE,
  NO_TAB_FILTER,
  changeText,
  appHomePrefsCookieLine,
  FOLLOWING_UNAVAILABLE,
  followingWindow,
  withFollowingLink, withLaunchLink,
  TRENDING_WINDOWS,
  liveFigures,
  parseAppHomePrefs,
  quickBuyAction,
  ringOf,
  type AppHomePrefs,
} from "./app-home-model.ts";
import { laneStat, type LiveStat } from "./app-home-live.ts";
import { windowMove } from "./desktop/trending-rows.ts";
import { rankVolume } from "../coin-home/home-model.ts";

const NOW = 1_800_000_000_000;

function coin(key: string, over: Partial<Record<keyof AppHomeCoin, unknown>> = {}): AppHomeCoin {
  return {
    presale_id: null, coin_type: `0x${key}::c::C`, symbol: key.toUpperCase(), decimals: 9,
    market_cap_usd: "20000.00", volume_usd: "0.00", holders: 20, holders_as_of_ms: NOW - 60_000,
    progress_bps: 5_000, known_deployer: false, launched_ms: NOW - 60_000, last_trade_ms: NOW - 60_000,
    price_usd: "0.00002", price_as_of_ms: NOW - 60_000, change_24h_bps: 100,
    live_inputs: { circulating_supply: "1000000000000000000" },
    // The window's trade count, which decides whether a percentage means anything (`tradedIn`).
    activity: { window: "1h", scope: "pool", bought: [], sold: [], committed: [], events: 7, to_ms: NOW },
    ...over,
  } as unknown as AppHomeCoin;
}

test("prefs: a saved tape view keeps only the Top 10 preference", () => {
  const legacy = { ...APP_HOME_DEFAULT_PREFS, top: false, tape: true };
  assert.deepEqual(parseAppHomePrefs(JSON.stringify(legacy)), { ...APP_HOME_DEFAULT_PREFS, top: false });
  assert.doesNotMatch(decodeURIComponent(appHomePrefsCookieLine(legacy, false)), /"tape"/);
});

test("prefs: the Top 10 strip stays closed once the reader said so, and going back leaves no cookie", () => {
  const picked = { ...APP_HOME_DEFAULT_PREFS, top: false, live: "following" } as const;
  assert.deepEqual(parseAppHomePrefs(JSON.stringify(picked)), picked);
  assert.match(decodeURIComponent(appHomePrefsCookieLine(picked, false)), /"top":false,"live":"following"/);
  assert.match(appHomePrefsCookieLine({ ...APP_HOME_DEFAULT_PREFS, top: true }, false), /=; Max-Age=0/);
  assert.equal(parseAppHomePrefs(JSON.stringify({ ...picked, live: "mine" })).live, undefined);
  assert.equal("side" in parseAppHomePrefs(JSON.stringify({ ...picked, side: true })), false, "the side panel is a column now");
  // A cookie from when the strip started closed says nothing about it, so the strip opens.
  assert.equal(parseAppHomePrefs(JSON.stringify(APP_HOME_DEFAULT_PREFS)).top, undefined);
});

test("prefs: the cookie round-trips encoded (document.cookie) and decoded (the server's store), and so do they as they are; junk is the default", () => {
  const prefs: AppHomePrefs = {
    ...APP_HOME_DEFAULT_PREFS, view: "grid", tab: "trending", lane: "graduated",
    trendingWindow: "24h", tabFilters: { ...APP_HOME_DEFAULT_PREFS.tabFilters, trending: { ranges: { mc: { min: "10K", max: "1.5M" } } } }, following: true,
    phone: { ...APP_HOME_DEFAULT_PREFS.phone, new: { rows: { win: "15", mcMin: "5000" }, known: true } }, sort: "gainers", headerSort: "net", columns: ["movers", "graduating", "new", "live"], layout: "fit", hidden: { movers: ["graph", "buy"] }, focusHidden: { new: [], trending: ["graph", "details", "links"] }, phoneHidden: { new: ["links"] }, phoneFocusHidden: { new: [] },
    table: moveColumn(blastColumns(new Set(["mc", "vol"])), "vol", 0),
  };
  const line = appHomePrefsCookieLine(prefs, true);
  assert.match(line, new RegExp(`^${APP_HOME_PREFS_COOKIE.replace(".", "\\.")}=`));
  assert.match(line, /; Secure$/);
  const encoded = line.slice(APP_HOME_PREFS_COOKIE.length + 1, line.indexOf(";"));
  assert.deepEqual(parseAppHomePrefs(encoded), prefs);
  assert.deepEqual(parseAppHomePrefs(decodeURIComponent(encoded)), prefs);
  assert.deepEqual(parseAppHomePrefs(JSON.stringify(prefs)), prefs, "as the browser's history keeps them for Back from a coin");
  for (const bad of [undefined, "", "{", "%7B", "[]", "null"]) assert.deepEqual(parseAppHomePrefs(bad), APP_HOME_DEFAULT_PREFS, String(bad));
  const tampered = parseAppHomePrefs(JSON.stringify({ window: "7d", view: "table", filters: { new: { minHolders: 7 } } }));
  assert.equal("window" in tampered, false, "an old cookie's window is dropped: Launches is always the day");
  assert.equal(tampered.view, "list");
  assert.equal("filters" in tampered, false, "an old cookie's per-column filters (no control sets them) are dropped");
  const junk = parseAppHomePrefs(JSON.stringify({ lane: "bonding", tab: "blast", trendingWindow: "7d", tabFilters: { trending: "x", posts: { verified: true } } }));
  assert.deepEqual(parseAppHomePrefs(JSON.stringify({ columns: ["new", "new", "watchlist", "movers"] })).columns, ["new", "movers"], "columns are different lists this version knows");
  for (const columns of [[], ["watchlist"], ["new", "graduating", "graduated"], "movers"]) {
    assert.equal(parseAppHomePrefs(JSON.stringify({ columns })).columns, undefined, "none is left, or it is Blast's own order");
  }
  for (const layout of ["row", "grid", 2]) assert.equal("layout" in parseAppHomePrefs(JSON.stringify({ layout })), false, "one row is how it starts");
  assert.equal(parseAppHomePrefs(JSON.stringify({ headerSort: "newest" })).headerSort, null, "a chip word is never a header sort");
  assert.equal(junk.lane, "new", "a lane that does not exist reads as New");
  assert.equal(junk.tab, "launches");
  assert.equal(junk.trendingWindow, "24h", "an unsupported window falls back to 24 h");
  assert.deepEqual(junk.tabFilters, APP_HOME_DEFAULT_PREFS.tabFilters, "only list tabs have Filters");
});


test("where the trader was comes back: grid on Graduated, Trending on 24 h, every tab", () => {
  // Jose, 2026-12-04: "if a user was on home on grid -> graduated the next time he logs in. he should be there".
  const back = (prefs: AppHomePrefs) => {
    const line = appHomePrefsCookieLine(prefs, false);
    return parseAppHomePrefs(line.slice(APP_HOME_PREFS_COOKIE.length + 1, line.indexOf(";")));
  };
  const mine = back({ ...APP_HOME_DEFAULT_PREFS, tab: "trending", positions: true });
  assert.deepEqual([mine.positions, mine.following], [true, false], "Positions is kept apart from Following");
  assert.equal(back({ ...mine, following: true }).positions, true, "and both can be on");
  assert.equal(withFollowingLink(mine).positions, undefined);
  // A cookie from before 2027 with My coins on, which showed followed coins, opens Following.
  assert.equal(parseAppHomePrefs(JSON.stringify({ myCoins: true })).following, true);
  assert.equal(parseAppHomePrefs(JSON.stringify({ myCoins: ["private"] })).following, false);
  const graduated = back({ ...APP_HOME_DEFAULT_PREFS, view: "grid", lane: "graduated" });
  assert.deepEqual([graduated.view, graduated.lane], ["grid", "graduated"]);
  for (const tab of ["launches", "trending", "posts"] as const) assert.equal(back({ ...APP_HOME_DEFAULT_PREFS, tab }).tab, tab);
  for (const following of [true, false]) assert.equal(back({ ...APP_HOME_DEFAULT_PREFS, tab: "trending", following }).following, following);
  assert.equal(appHomePrefsCookieLine({ ...APP_HOME_DEFAULT_PREFS, following: false }, false), appHomePrefsCookieLine(APP_HOME_DEFAULT_PREFS, false),
    "the chip off stores nothing");
  for (const lane of ["new", "graduating", "graduated"] as const) assert.equal(back({ ...APP_HOME_DEFAULT_PREFS, lane }).lane, lane);
  // Every Trending window comes back on the next visit (Jose, 2026-12-08: 1m, 5m, 1h, 6h, 24h).
  for (const trendingWindow of ["1m", "5m", "1h", "6h", "24h"] as const) assert.equal(back({ ...APP_HOME_DEFAULT_PREFS, trendingWindow }).trendingWindow, trendingWindow);
  assert.equal(parseAppHomePrefs(undefined).lane, "new", "no cookie: Launches, New, as a list");
  assert.equal(parseAppHomePrefs(undefined).tab, "launches");
  assert.equal(parseAppHomePrefs(undefined).view, "list");
});

test("Launches' switches come back on the next visit, and a link opens its own over them", () => {
  const back = (prefs: AppHomePrefs) => {
    const line = appHomePrefsCookieLine(prefs, false);
    return parseAppHomePrefs(line.slice(APP_HOME_PREFS_COOKIE.length + 1, line.indexOf(";")));
  };
  const switches = ({ held = false, followed = false }: AppHomePrefs) => [held, followed];
  for (const [held, followed] of [[true, false], [false, true], [true, true]] as const) {
    assert.deepEqual(switches(back({ ...APP_HOME_DEFAULT_PREFS, held, followed })), [held, followed]);
  }
  assert.equal(appHomePrefsCookieLine({ ...APP_HOME_DEFAULT_PREFS, held: false, followed: false }, false), appHomePrefsCookieLine(APP_HOME_DEFAULT_PREFS, false), "both off stores nothing");
  assert.deepEqual(switches(parseAppHomePrefs(JSON.stringify({ held: ["0x2::coin::COIN"], followed: "1" }))), [false, false], "only the switch is read, never what it lists");
  const saved = { ...APP_HOME_DEFAULT_PREFS, held: true };
  const link = (query: string) => withLaunchLink(saved, (key) => new URLSearchParams(query).get(key));
  assert.equal(link(""), saved);
  assert.equal(link("positions=0"), saved);
  assert.deepEqual(switches(link("followBuys=1")), [false, true], "the link's board, not a mix of both");
  const linked = withLaunchLink({ ...saved, theses: "new" }, (key) => key === "followBuys" ? "1" : null);
  assert.equal(JSON.stringify(parseAppHomePrefs(JSON.stringify(linked))), JSON.stringify(linked), "Back puts a linked board back without a change to save");
});

test("the Following tab saved before 2026-12-09 opens as Trending with its Following chip on", () => {
  const old = parseAppHomePrefs(JSON.stringify({ tab: "following", tabFilters: { following: { ranges: {}, verified: true } } }));
  assert.deepEqual([old.tab, old.following, old.tabFilters], ["trending", true, APP_HOME_DEFAULT_PREFS.tabFilters]);
  assert.equal(parseAppHomePrefs(JSON.stringify({ tab: "posts", following: true })).following, true, "the chip is kept while another tab is open");
  assert.equal(parseAppHomePrefs(JSON.stringify({ following: "yes" })).following, false);
});

test("tab filters: typed boxes come back; junk and empty boxes are not stored", () => {
  const typed = {
    ...APP_HOME_DEFAULT_PREFS,
    tabFilters: { ...APP_HOME_DEFAULT_PREFS.tabFilters, trending: { ranges: { mc: { min: "50K", max: "9".repeat(5_000) }, vol: {} } } },
  };
  const line = appHomePrefsCookieLine(typed, false);
  assert.ok(line.length < 1_000, "a pasted wall of digits in a shown box never reaches the cookie");
  const read = parseAppHomePrefs(line.slice(APP_HOME_PREFS_COOKIE.length + 1, line.indexOf(";")));
  assert.deepEqual(read.tabFilters.trending, { ranges: { mc: { min: "50K" } } });
  const cleared = { ...typed, tabFilters: { ...typed.tabFilters, trending: { ranges: { mc: {} } } } };
  assert.equal(appHomePrefsCookieLine(cleared, false), appHomePrefsCookieLine(APP_HOME_DEFAULT_PREFS, false), "cleared boxes store the same cookie as none");
  const odd = parseAppHomePrefs(JSON.stringify({ tabFilters: { trending: { ranges: { "<x>": { min: "5" }, mc: { min: "5", mid: "7", max: 9 } }, verified: "yes" } } }));
  assert.deepEqual(odd.tabFilters.trending, { ranges: { mc: { min: "5" } } });
});

test("dollar boxes read K, M and B, up to twelve whole digits", () => {
  assert.equal(capNumber("5K"), 5000);
  assert.equal(capNumber(" 1.2m "), 1_200_000);
  assert.equal(capNumber("950"), 950);
  assert.equal(capNumber("1000000000"), 1e9, "a plain ten-digit cap filters (Trending runs past $10B)");
  assert.equal(capNumber("999999999999"), 999_999_999_999);
  assert.equal(capNumber("1000000000000"), null);
  assert.equal(capNumber("5Q"), null);
  assert.equal(capNumber(""), null);
});

test("every range end that filters during the visit comes back on the next; an end that does not filter is not stored", () => {
  const reads = ["5K", " 1.2m ", "950", "999999999999B", "123456789.123456", ".5M", "1000000000"];
  const junk = ["0.0000001", "1000000000000", "9".repeat(5_000), "5Q", "1e9", "abc"];
  const stored = (text: string) => {
    const prefs = { ...APP_HOME_DEFAULT_PREFS, tabFilters: { ...APP_HOME_DEFAULT_PREFS.tabFilters, trending: { ranges: { mc: { min: text } } } } };
    const line = appHomePrefsCookieLine(prefs, false);
    return parseAppHomePrefs(line.slice(APP_HOME_PREFS_COOKIE.length + 1, line.indexOf(";"))).tabFilters.trending.ranges.mc?.min;
  };
  for (const text of reads) {
    assert.notEqual(capNumber(text), null, text);
    assert.equal(stored(text), text.trim(), text);
  }
  for (const text of junk) {
    assert.equal(capNumber(text), null, text.slice(0, 20));
    assert.equal(stored(text), undefined, text.slice(0, 20));
  }
});

test("a stored filter the board cannot show or answer is dropped, so it never empties a list unseen", () => {
  // `fees` and `zzz` are well-formed ids no control shows.
  const ranges = parseAppHomePrefs(JSON.stringify({ tabFilters: { trending: { ranges: { fees: { min: "5K" }, zzz: { max: "1M" }, vol: { min: "1K" } } } } }));
  assert.deepEqual(ranges.tabFilters.trending, { ranges: { vol: { min: "1K" } } });
  const onlyUnknown = parseAppHomePrefs(JSON.stringify({ tabFilters: { trending: { ranges: { fees: { min: "5K" } } } } }));
  assert.equal(onlyUnknown.tabFilters.trending, NO_TAB_FILTER);
  // Filters a tab no longer offers: Launches' tab-row Filters (2026-12-08), a Verified on Trending, and
  // the Following tab's Verified switch (2026-12-09). A cookie saved before still holds them; none may keep filtering.
  const retired = parseAppHomePrefs(JSON.stringify({ tabFilters: {
    launches: { ranges: { mc: { min: "50K" } }, verified: true },
    trending: { verified: true },
    following: { ranges: { mc: { min: "5K" }, vol: { max: "1M" } }, verified: true },
  } }));
  assert.deepEqual(retired.tabFilters, { trending: NO_TAB_FILTER });
  // A lane keeps only the chips its sheet shows, set to a whole number: a word fails every row, and a
  // chip the sheet hides (Bonding's top 10, New's dev share) cannot be cleared. Verified is on every lane.
  const chips = parseAppHomePrefs(JSON.stringify({ phone: {
    graduated: { rows: { mcMin: "abc", hold: "50", last: "any", prog: "90" }, known: true },
    graduating: { rows: { last: "60", top10: "20" } },
    new: { rows: { dev: "5", win: "15" } },
  } }));
  assert.deepEqual(chips.phone.graduated, { rows: { hold: "50" }, known: true });
  assert.equal(chips.phone.graduating, NO_CHOICE);
  assert.deepEqual(chips.phone.new, { rows: { win: "15" }, known: false });
});

test("a saved inverted cap range keeps its minimum and unrelated filters", () => {
  const prefs = parseAppHomePrefs(JSON.stringify({ phone: {
    new: { rows: { mcMin: "100000", mcMax: "10000", win: "15" }, known: true },
  } }));
  assert.deepEqual(prefs.phone.new, { rows: { mcMin: "100000", win: "15" }, known: true });
});

test("a lane chip put back to Any leaves no cookie behind", () => {
  // Launches → Filters → Holders 10+, then Any: the sheet stores the row as "any".
  const any = { ...APP_HOME_DEFAULT_PREFS, phone: { ...APP_HOME_DEFAULT_PREFS.phone, new: { rows: { hold: "any", mcMin: "any" }, known: false } } };
  assert.match(appHomePrefsCookieLine(any, false), /=; Max-Age=0;/);
  const hidden = { ...APP_HOME_DEFAULT_PREFS, phone: { ...APP_HOME_DEFAULT_PREFS.phone, graduating: { rows: { top10: "20" }, known: false } } };
  assert.match(appHomePrefsCookieLine(hidden, false), /=; Max-Age=0;/, "nor does a chip the sheet cannot show");
  const set = { ...APP_HOME_DEFAULT_PREFS, phone: { ...APP_HOME_DEFAULT_PREFS.phone, new: { rows: { hold: "10", mcMin: "any" }, known: false } } };
  const line = appHomePrefsCookieLine(set, false);
  assert.deepEqual(parseAppHomePrefs(line.slice(APP_HOME_PREFS_COOKIE.length + 1, line.indexOf(";"))).phone.new, { rows: { hold: "10" }, known: false });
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

test("live figures: a price worked out from the cap keeps its size, whole or tiny", () => {
  const priced = (circulating: string, marketCapUsd: string) => liveFigures(
    coin("a", { live_inputs: { circulating_supply: circulating, total_supply: circulating, open_1h_usd: null, open_24h_usd: null, baselines_until_ms: NOW + 3_600_000 } }),
    { stat: stat({ atMs: NOW + 1, marketCapUsd }) }).priceUsd;
  assert.deepEqual(["100000.00", "123450.00"].map((cap) => Number(priced("1000000000", cap))), [100_000, 123_450]);
  assert.equal(Number(priced("1000000000000000000000000", "2.50")), 2.5e-15);
});

test("live figures: a coin with no trade in a day is quiet, whatever a stream says of its move; unknown is never quiet", () => {
  const day = { window: "24h", scope: "pool", bought: [], sold: [], committed: [], events: 0, to_ms: NOW } as unknown as AppHomeCoin["activity"];
  const old = NOW - 2 * 86_400_000;
  const quiet = coin("q", { venue: "blast_curve", activity: day, last_trade_ms: old, change_24h_bps: -130 });
  const said = (...input: Parameters<typeof liveFigures>) => {
    const figures = liveFigures(...input);
    return [figures.quiet, figures.changeBps];
  };
  assert.deepEqual(said(quiet), [true, -130], "the read's drift");
  const streamed = stat({ atMs: NOW + 1, changeBps: -140, windows: { "24h": { volumeUsd: "0.00", changeBps: -150 } } });
  assert.deepEqual(said(quiet, { stat: streamed, window: "24h", nowMs: NOW }), [true, -150], "a market frame is not a trade");
  assert.deepEqual(said({ ...quiet, activity: { ...day, window: "1h" } }, { window: "1h", nowMs: NOW }), [true, -130], "nor is the 1 h move");
  const bought = stat({ atMs: NOW + 1, changeBps: -140, windows: { "24h": { volumeUsd: "12.00", changeBps: -150 } }, tapeTrades: { "24h": { buys: 1, sells: 0, atMs: NOW + 1 } } });
  assert.deepEqual(said(quiet, { stat: bought, window: "24h", nowMs: NOW + 1 }), [undefined, -150], "a streamed buy ends the quiet day at once, before any read");
  const dexQuiet = coin("z", { venue: "cetus", activity: day, last_trade_ms: null, dex_swaps: { count: 0 }, change_24h_bps: -130 });
  assert.deepEqual(said(dexQuiet), [true, -130], "a day's DEX read with no swap");
  const dexUnknown = coin("d", { venue: "cetus", activity: day, last_trade_ms: old, change_24h_bps: 729 });
  assert.deepEqual(said(dexUnknown), [undefined, 729], "no DEX read: its swaps may be missing from the trade time");
  const traded = coin("t", { venue: "blast_curve", activity: day, last_trade_ms: NOW - 3_600_000, change_24h_bps: 420 });
  assert.deepEqual(said(traded), [undefined, 420]);
});

test("ring: fills with progress, gold from 90 %, none once graduated", () => {
  assert.deepEqual(ringOf(null, "new"), { fill: 0, gold: false });
  assert.deepEqual(ringOf(4_250, "new"), { fill: 42.5, gold: false });
  assert.deepEqual(ringOf(9_000, "graduating"), { fill: 90, gold: true });
  assert.deepEqual(ringOf(12_000, "graduating"), { fill: 100, gold: true });
  assert.equal(ringOf(3_000, "graduated"), null, "a graduated row has no ring");
});

const stat = (over: Partial<LiveStat> = {}): LiveStat => ({
  checkpoint: 10, atMs: NOW, lifecycle: "live", marketCapUsd: "50000.00", changeBps: 900, holders: null, holdersAtMs: over.holders == null ? null : over.atMs ?? NOW, progressBps: 3_000, windows: {}, ...over,
});

test("on a socket-only graduated row a price without supply cannot undo a pool update", () => {
  const row = coin("a", { venue: "cetus", lifecycle: "migrated", price_usd: null, live_inputs: undefined,
    market_cap_usd: "148000.00", change_24h_bps: 380, progress_bps: 10_000 });
  const pool = stat({ atMs: NOW, lifecycle: "migrated", marketCapUsd: "177600.00", changeBps: 2_380, holders: 323 });
  const price = { coin_type: row.coin_type, usd_price: "0.000178", as_of_ms: NOW + 1_000 };
  const withoutPrice = liveFigures(row, { window: "24h", stat: pool });
  assert.equal(withoutPrice.marketCapUsd, "177600.00");
  for (const as_of_ms of [NOW - 1_000, NOW, NOW + 1_000]) {
    const live = liveFigures(row, { window: "24h", price: { ...price, as_of_ms }, stat: pool });
    assert.deepEqual([live.priceUsd, live.marketCapUsd, live.changeBps, live.holders], [price.usd_price, "177600.00", 2_380, 323]);
  }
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

test("live figures use the newest holder observation independently of price", () => {
  const freshHolders = coin("a", { price_as_of_ms: NOW - 2_000, holders_as_of_ms: NOW });
  const between = stat({ atMs: NOW - 1_000, holders: 0 });
  const fromNewerTrade = liveFigures(freshHolders, { stat: between });
  assert.equal(fromNewerTrade.marketCapUsd, "50000.00");
  assert.equal(fromNewerTrade.holders, 20);

  const freshPrice = coin("a", { price_as_of_ms: NOW, holders_as_of_ms: NOW - 2_000 });
  const fromNewerHolderCount = liveFigures(freshPrice, { stat: between });
  assert.equal(fromNewerHolderCount.marketCapUsd, "20000.00");
  assert.equal(fromNewerHolderCount.holders, 0);

  const metric = { holders: 33, market: { interval_end_ms: NOW } } as DiscoveryMetrics;
  assert.equal(liveFigures(freshPrice, { metric, stat: between }).holders, 33);
  assert.equal(liveFigures(freshHolders, { stat: stat({ atMs: NOW + 1_000, holders: 18, holdersAtMs: NOW - 2_000 }) }).holders, 20);
  const laneStat = stat({ atMs: NOW + 1_000, holders: 18, holdersAtMs: null });
  assert.equal(liveFigures(freshHolders, { stat: laneStat }).holders, 20, "a lane count without its own timestamp cannot supersede the read");
  assert.equal(liveFigures({ ...freshHolders, holders: null, holders_as_of_ms: null }, { stat: laneStat }).holders, 18);
});

test("an HTTP refresh clears a missed holder reset until a newer observation arrives", () => {
  const row = coin("a", {
    holders: null, holders_as_of_ms: null, holder_observation: { holders: null, as_of_ms: NOW, market_checkpoint: 50 },
  });
  assert.equal(liveFigures(row, { stat: stat({ holders: 22, holdersAtMs: NOW, holdersCheckpoint: 50 }) }).holders, null);
  assert.equal(liveFigures(row, { stat: stat({ holders: 22, holdersAtMs: NOW - 1 }) }).holders, null);
  assert.equal(liveFigures(row, { stat: stat({ holders: 23, holdersAtMs: NOW + 1, holdersCheckpoint: 49 }) }).holders, null);
  const reinstalled = liveFigures(row, { stat: stat({ holders: 0, holdersAtMs: NOW, holdersCheckpoint: 51 }) });
  assert.deepEqual([reinstalled.holders, reinstalled.holderChange], [0, undefined]);
  const recentInstall = coin("a", { holder_observation: { holders: 0, as_of_ms: NOW, market_checkpoint: 50 } });
  const corrected = liveFigures(recentInstall, { stat: stat({ holders: 23, holdersAtMs: NOW - 1 }) });
  assert.deepEqual([corrected.holders, corrected.holderChange], [0, undefined]);
});

test("the newer holder baseline wins when the HTTP and socket checkpoints tie", () => {
  const baseline = { holders: 50, holders_at_start: 45, market_checkpoint: 50, as_of_ms: NOW, valid_until_ms: NOW + 1000 };
  const row = coin("a", { holder_baseline_5m: baseline });
  const older = { ...baseline, holders_at_start: 40, as_of_ms: NOW - 200, valid_until_ms: NOW - 1 };
  const newer = { ...baseline, holders_at_start: 48, as_of_ms: NOW + 1 };
  assert.deepEqual(liveFigures(row, { stat: stat({ holderBaseline5m: older }) }).holderChange, { count: 5, expiresAtMs: NOW + 1000 });
  assert.deepEqual(liveFigures(row, { stat: stat({ holderBaseline5m: newer }) }).holderChange, { count: 2, expiresAtMs: NOW + 1000 });
});

test("recent holder change uses committed counts and stops at the next baseline boundary", () => {
  const snapshot = { holders: 20, holders_at_start: 17, market_checkpoint: 50, as_of_ms: NOW, valid_until_ms: NOW + 1000 };
  const row = coin("a", { holder_baseline_5m: snapshot });
  const holders = (live?: LiveStat) => {
    const value = liveFigures(row, { stat: live });
    return [value.holders, value.holderChange?.count];
  };
  assert.deepEqual(holders(), [20, 3]);
  assert.deepEqual(holders(stat({ holders: 99, holdersAtMs: null })), [20, 3]);
  assert.deepEqual(holders(stat({ holders: 21, holdersAtMs: NOW - 1 })), [20, 3]);
  assert.deepEqual(holders(stat({ holders: 16, holdersAtMs: NOW + 1 })), [16, -1]);
  assert.deepEqual(holders(stat({ holders: 16, holdersAtMs: NOW, holdersCheckpoint: 51 })), [16, -1]);
  assert.deepEqual(holders(stat({ holders: 16, holdersAtMs: NOW, holdersCheckpoint: 50 })), [20, 3]);
  assert.deepEqual(holders(stat({ holders: 16, holdersAtMs: NOW + 1, holdersCheckpoint: 49 })), [20, 3]);
  assert.deepEqual(holders(stat({ holders: 17, holdersAtMs: NOW + 1 })), [17, undefined]);
  assert.deepEqual(holders(stat({ holders: 22, holdersAtMs: NOW + 1000 })), [22, undefined]);
  assert.deepEqual(holders(stat({ holders: null, holdersAtMs: NOW, holdersCheckpoint: 51 })), [null, undefined]);
  assert.deepEqual(holders(stat({ holders: 21, holdersAtMs: NOW + 1, holdersSinceCheckpoint: 51 })), [21, undefined]);
});

test("change follows the picked window and names it; volume too", () => {
  const row = coin("a", { dex_volume: { usd: "12.00", usd_complete: true }, live_inputs: { circulating_supply: "1000000000000000000", open_1h_usd: "0.00001", baselines_until_ms: NOW + 1 }, mobile_market: { market_cap_usd: null, change_1h_bps: 77 } });
  const windows = { "5m": { volumeUsd: "300.00", changeBps: 1_200 } };
  const five = liveFigures(row, { stat: stat({ windows }), window: "5m" });
  assert.deepEqual([five.changeBps, five.changeWindow, five.volume.usd], [1_200, "5m", "300.00"]);
  // A bare frame total (no buckets) is a snapshot: a same-window DEX read outranks it; an exact roll does not.
  const dexRow = { ...row, activity: { ...row.activity, window: "5m" as const }, dex_volume: { ...row.dex_volume!, usd: "40.00" } };
  assert.equal(liveFigures(dexRow, { stat: stat({ windows }), window: "5m", nowMs: NOW }).volume.usd, "40.00");
  assert.equal(liveFigures(dexRow, { stat: stat({ windows: { "5m": { ...windows["5m"], rolled: true, buckets: [[NOW + 60_000, "300.00"]] } } }), window: "5m", nowMs: NOW }).volume.usd, "300.00");
  // A newer frame's change-only block: the move is current at the frame's time while the volume keeps its own.
  const changed = stat({ atMs: NOW + 5_000, windows: { "5m": { ...windows["5m"], atMs: NOW, changeBps: 900, changeAtMs: NOW + 5_000 } } });
  assert.deepEqual([liveFigures(row, { stat: changed, window: "5m" }).changeBps, liveFigures(row, { stat: changed, window: "5m" }).changeWindow], [900, "5m"]);
  // A tab that misses hints' rollover push still ages the window by the last trade's span the stat carries.
  const rolling = stat({ windows: { "5m": { ...windows["5m"], untilMs: NOW + 60_000 } } });
  assert.equal(liveFigures(row, { stat: rolling, window: "5m", nowMs: NOW + 60_000 }).volume.text, "$300", "the last minute still counts at its end");
  assert.equal(liveFigures(row, { stat: rolling, window: "5m", nowMs: NOW + 60_001 }).volume.text, null, "past it the window traded nothing");
  const hour = liveFigures(row, { window: "1h" });
  assert.deepEqual([hour.changeBps, hour.changeWindow, hour.volume.usd], [10_000, "1h", "12.00"], "1 h from the read's baseline and price");
  const stale = stat({ atMs: NOW - 120_000, windows: { "1h": { changeBps: 0, volumeUsd: "0.00" } } });
  const hourWithStaleStats = liveFigures(row, { window: "1h", stat: stale });
  assert.equal(hourWithStaleStats.changeBps, 10_000, "an older flat frame cannot erase the newer read's hour move");
  assert.equal(hourWithStaleStats.volume.usd, "12.00");
  const metric = { market: { market_cap_usd: "30000.00", change_24h_bps: "250", interval_end_ms: NOW } } as unknown as DiscoveryMetrics;
  const between = stat({ atMs: NOW - 1_000, windows: { "1h": { changeBps: 0, volumeUsd: "0.00" } } });
  assert.equal(liveFigures(row, { window: "1h", metric, stat: between }).changeBps, 20_000, "a newer display price also wins over a flat frame");
  const noBase = liveFigures(coin("b", { mobile_market: { market_cap_usd: null, change_1h_bps: 77 } }), { window: "1h" });
  assert.deepEqual([noBase.changeBps, noBase.changeWindow], [77, "1h"]);
  const six = liveFigures(row, { window: "6h" });
  assert.deepEqual([six.changeBps, six.changeWindow], [100, "24h"], "without a 6 h figure the 24 h move shows, labelled 24h");
  assert.equal(changeText(1_200), "+12.0%");
  assert.equal(changeText(null), "");
  assert.equal(changeText(-1_354), "\u221213.5%", "one decimal, a real minus");
  assert.equal(changeText(0), "0.0%", "only no move at all reads flat");
  assert.equal(changeText(3), "+<0.1%", "a real move under 0.1% keeps its sign");
  assert.equal(changeText(-9), "\u2212<0.1%", "never cut to a flat 0.0%");
  assert.equal(changeText(123_456), "+1234%", "whole from 100%, cut down");
  assert.equal(changeText(9_999), "+99.9%", "never rounded up to 100%");
  assert.equal(changeText(999_999), "+9999%", "the longest whole step, just under 10K");
  assert.equal(changeText(1_299_999), "+12K%", "a five-figure move in K, cut down");
  assert.equal(changeText(-999_999_900), "\u22129.9M%", "a seven-figure move in M, never rounded up to 10M");
  assert.equal(changeText(25_000_000_000), "+250M%");
});

test("the 5m and 6h moves compare the live price with the open their read measured, while that read is recent", () => {
  for (const [window, spanMs, holdMs] of [["5m", 5 * 60_000, 60_000], ["6h", 6 * 3_600_000, 120_000]] as const) {
    const row = coin("a", { lifecycle: "migrated", price_usd: "0.00001", price_as_of_ms: NOW - spanMs, activity: { ...coin("a").activity, window, from_ms: NOW - spanMs, to_ms: NOW },
      live_inputs: { open_1h_usd: "0.00005", open_window_usd: "0.00001", baselines_until_ms: NOW + 60_000 } });
    const move = (as_of_ms: number, picked: "5m" | "6h" = window, usd_price = "0.00002") => {
      const figures = liveFigures(row, { window: picked, price: { coin_type: row.coin_type, usd_price, as_of_ms }, nowMs: as_of_ms });
      return [figures.changeBps, figures.changeWindow];
    };
    assert.deepEqual(move(NOW + 1_000), [10_000, window]);
    assert.deepEqual(move(NOW + 1_000, window, "0.0000099995"), [-1, window], "the smallest fall is a fall, never flat");
    assert.deepEqual(move(NOW + holdMs - 1), [10_000, window], "until the next read can land");
    assert.equal(move(NOW + holdMs)[1], "24h", "an old open is no longer this window's");
    assert.equal(liveFigures(row, { window, nowMs: NOW + 1_000 }).changeWindow, "24h", "a price from before the window says nothing about it");
    assert.equal(move(NOW + 1_000, window === "5m" ? "6h" : "5m")[1], "24h", "rows kept from another window lend it nothing");
    const young = { ...row, price_as_of_ms: NOW, live_inputs: { ...row.live_inputs!, open_window_usd: null } };
    assert.equal(liveFigures(young, { window, nowMs: NOW + 1_000 }).changeWindow, "24h", "a coin younger than the window has no open");
  }
});

test("the hour's move holds until the read with its next baseline can land, then never uses the expired one", () => {
  const row = coin("a", { lifecycle: "migrated", live_inputs: { open_1h_usd: "0.00001", baselines_until_ms: NOW },
    mobile_market: { market_cap_usd: null, change_1h_bps: 77 } });
  const retained = stat({ atMs: NOW - 1_000, windows: { "1h": { changeBps: 0, volumeUsd: "0.00" } } });
  const move = (as_of_ms: number, nowMs?: number) => {
    const figures = liveFigures(row, { window: "1h", price: { coin_type: row.coin_type, usd_price: "0.00002", as_of_ms }, stat: retained, nowMs });
    return [figures.changeBps, figures.changeWindow];
  };
  assert.deepEqual(move(NOW + 119_999), [10_000, "1h"], "the column never empties at the five-minute mark");
  assert.deepEqual(move(NOW + 120_000), [100, "24h"]);
  // A quote inside the hold, then silence: the screen's clock ends it, not the next quote.
  assert.deepEqual(move(NOW + 19_000, NOW + 20_000), [10_000, "1h"]);
  assert.deepEqual(move(NOW + 19_000, NOW + 121_000), [100, "24h"]);
  assert.deepEqual(move(NOW - 500, NOW + 119_999), [10_000, "1h"]);
  assert.equal(move(NOW - 500, NOW + 121_000)[1], "24h", "nor does a price from inside the hour outlive it");
});

test("a display price without a baseline keeps the independently reported daily move", () => {
  const row = coin("a", { lifecycle: "migrated", live_inputs: {
    circulating_supply: "1000000000000000000", open_24h_usd: null, baselines_until_ms: NOW + 60_000,
  } });
  const comparison = stat({ atMs: NOW, windows: { "24h": { changeBps: 3_330, volumeUsd: "20" } } });
  const price = { coin_type: row.coin_type, usd_price: "0.000024", as_of_ms: NOW + 1_000 };
  const figures = liveFigures(row, { window: "24h", price, stat: comparison });
  assert.deepEqual([figures.changeBps, figures.changeWindow, figures.priceUsd], [3_330, "24h", "0.000024"]);
});

test("a 1m or 5m cell rolls by the stream past a read that still counts the trades", () => {
  // The read counted $500 in the last minute; the stream's newer frame holds that trade in one slice until NOW + 30 s.
  const row = coin("a", { dex_volume: { usd: "500.00", usd_complete: true }, activity: { window: "1m", scope: "pool", bought: [], sold: [], committed: [], events: 1, to_ms: NOW } });
  const flow = { volumeUsd: "500.00", changeBps: 0, atMs: NOW + 1_000, untilMs: NOW + 30_000, buckets: [[NOW + 30_000, "500.00"]] as const };
  const live = (nowMs: number, windows: LiveStat["windows"] = { "1m": flow }) => liveFigures(row, { stat: stat({ atMs: NOW + 1_000, windows }), window: "1m", nowMs }).volume;
  assert.equal(live(NOW + 10_000).text, "$500", "still in the window");
  assert.deepEqual([live(NOW + 30_001).text, live(NOW + 30_001).label], [null, "No trades in the last 1 minute"], "rolled out: the read's $500 is stale");
  const traded = { ...flow, volumeUsd: "800.00", untilMs: NOW + 50_000, buckets: [[NOW + 30_000, "500.00"], [NOW + 50_000, "300.00"]] as const };
  assert.equal(live(NOW + 40_000, { "1m": traded }).text, "$300", "the newer trade counts and the older one has left");
  // An older frame than the read keeps the read's figure.
  assert.equal(liveFigures(row, { stat: stat({ atMs: NOW - 1_000, windows: { "1m": { ...flow, atMs: NOW - 1_000 } } }), window: "1m", nowMs: NOW + 30_001 }).volume.text, "$500");
  // A priced trade leaves while an unpriced one stays: the sum is unknown, never the read's old $500.
  const unpriced = { ...flow, untilMs: NOW + 50_000, buckets: [[NOW + 30_000, "500.00"], [NOW + 50_000, null]] as const };
  assert.deepEqual([live(NOW + 40_000, { "1m": unpriced }).text, live(NOW + 40_000, { "1m": unpriced }).label], [null, "1m volume unavailable"]);
  // A $0 trade still in the window is a trade: "$0", never "No trades".
  const zeroTrade = { ...flow, volumeUsd: "0", rolled: true as const, untilMs: NOW + 50_000, buckets: [[NOW + 50_000, "0"]] as const };
  assert.deepEqual([live(NOW + 40_000, { "1m": zeroTrade }).text, live(NOW + 50_001, { "1m": zeroTrade }).label], ["$0", "No trades in the last 1 minute"]);
  assert.equal(live(NOW + 40_000, { "1m": { ...zeroTrade, volumeUsd: "0.00", buckets: [[NOW + 50_000, "0.00"]] as const } }).text, "$0", "a priced zero written with cents");
  // Once the roll empties the window, the frame's own trade tally (counted before) no longer proves a trade.
  const tallied = (nowMs: number) => liveFigures(row, { stat: stat({ atMs: NOW + 1_000, windows: { "1m": flow }, tapeTrades: { "1m": { buys: 2, sells: 1, atMs: NOW + 1_000 } } }), window: "1m", nowMs });
  assert.deepEqual([tallied(NOW + 10_000).liveTradeWindow, tallied(NOW + 10_000).tapeTrades?.buys], ["1m", 2]);
  assert.deepEqual([tallied(NOW + 30_001).liveTradeWindow, tallied(NOW + 30_001).tapeTrades], [null, undefined], "no move beside \"No trades\"");
  // While the feed is down, the clock proves nothing: the polled read stands.
  assert.equal(liveFigures(row, { stat: stat({ atMs: NOW + 1_000, windows: { "1m": flow } }), window: "1m", nowMs: NOW + 30_001, feedLive: false }).volume.text, "$500");
  // 1h keeps the read ahead of the stream, as before.
  const hourRow = coin("b", { dex_volume: { usd: "12.00", usd_complete: true } });
  assert.equal(liveFigures(hourRow, { stat: stat({ windows: { "1h": { volumeUsd: "99.00", changeBps: 0, atMs: NOW + 1 } } }), window: "1h" }).volume.text, "$12");
});

test("volume distinguishes a ranking placeholder, a covered zero and a partial sum", () => {
  const row = coin("a");
  assert.equal(liveFigures(row, { window: "1h" }).volume.text, null);
  const zero = coin("b", { dex_volume: { usd: "0", usd_complete: true } });
  assert.equal(liveFigures(zero, { window: "1h" }).volume.text, "$0");
  const partial = coin("c", { dex_volume: { usd: "3.08", usd_complete: false } });
  assert.equal(liveFigures(partial, { window: "1h" }).volume.text, "$3");
  const pool = stat({ windows: { "1h": { volumeUsd: "2.01", changeBps: null } } });
  assert.equal(liveFigures(partial, { window: "1h", stat: pool }).volume.text, "$3", "single-pool figures cannot replace the wider total");
  assert.equal(liveFigures(row, { window: "1h", stat: pool }).volume.label, "1h volume: $2 (priced tracked trades)", "a pool's sum is a priced subtotal");
  assert.equal(liveFigures(partial, { window: "24h" }).volume.text, null, "an hourly sum cannot stand in for the day");
});

test("the 24h stream uses the volume sample's own checkpoint and preserves coverage", () => {
  const row = coin("a", { activity: { ...coin("a").activity, window: "24h" }, dex_volume: { usd: "500", usd_complete: true },
    dex_swaps: { scope: "cetus_bluefin", count: 16, to_ms: NOW - 100, market_checkpoint: 50 } });
  const dayVolume = { usd: "723.45", complete: false, checkpoint: 51, atMs: NOW };
  const flow = stat({ checkpoint: 100, atMs: NOW + 100, dayVolume });
  const live = liveFigures(row, { window: "24h", stat: flow });
  assert.equal(live.volume.text, "$723");
  assert.equal(live.liveTradeWindow, "24h");
  assert.equal(live.dexTrades, 16, "volume does not invent a trade count");
  for (const old of [{ ...dayVolume, checkpoint: 49 }, { ...dayVolume, atMs: NOW - 200 }]) {
    const stale = liveFigures(row, { window: "24h", stat: { ...flow, dayVolume: old } });
    assert.equal(stale.volume.text, "$500");
    assert.equal(stale.liveTradeWindow, null);
  }
  assert.equal(liveFigures(row, { window: "1h", stat: flow }).volume.text, null);
  const zero = liveFigures(row, { window: "24h", stat: { ...flow, dayVolume: { ...dayVolume, usd: "0", complete: true } } });
  assert.equal(zero.volume.text, "$0");
  assert.equal(zero.liveTradeWindow, null);
  const belowCent = liveFigures(row, { window: "24h", stat: { ...flow, dayVolume: { ...dayVolume, usd: "0.004", complete: true } } });
  assert.equal(belowCent.volume.text, "<$1");
  assert.equal(belowCent.liveTradeWindow, "24h");
  const curve = coin("a", { activity: { ...coin("a").activity, window: "24h", to_ms: NOW - 100 },
    live_inputs: { price_checkpoint: 52 } });
  assert.equal(liveFigures(curve, { window: "24h", stat: flow }).volume.text, "$723", "a price-only checkpoint cannot fence a curve volume");
  const socialOnly = { ...curve, activity: { ...curve.activity, to_ms: NOW + 1 } };
  assert.equal(liveFigures(socialOnly, { window: "24h", stat: flow }).volume.text, "$723", "a newer social summary has no indexed volume of its own");
});

test("joining a lane cannot put a previous day back on a filling curve", () => {
  const snapshot = coin("a", { venue: "blast_curve", lifecycle: "migrated", curve: { lifecycle: "live" }, price_as_of_ms: NOW - 8_000, change_24h_bps: -526,
    activity: { ...coin("a").activity, window: "24h", bought: [{ usd: "64.61", usd_complete: true, atoms: "1" }] } });
  const held = { k: 50, t: NOW - 8_000, l: "live" as const, c: -526, h: 4, m: "20000", p: 500,
    w: { "24h": ["64.61", -2377] as [string, number] } };
  const joined = laneStat({ ...held, dv: ["320.87", true, 50, NOW - 67_614_157] })!;
  const figures = liveFigures(snapshot, { window: "24h", stat: joined, nowMs: NOW });
  assert.equal(figures.volume.text, "$65");
  assert.equal(figures.changeBps, -526);
  const moved = { ...joined, lifecycle: "migrated" as const };
  assert.equal(liveFigures(snapshot, { window: "24h", stat: moved }).volume.usd, "320.87", "the stream can see migration first");
  const updated = laneStat({ ...held, c: 0, t: NOW + 100, dv: ["67.89", true, 51, NOW + 100] })!;
  const after = liveFigures(snapshot, { window: "24h", stat: updated, nowMs: NOW + 100 });
  assert.deepEqual([after.changeBps, after.volume.usd], [0, "67.89"]);
  const migrated = coin("a", { venue: "cetus", lifecycle: "migrated", activity: snapshot.activity });
  assert.equal(liveFigures(migrated, { window: "24h", stat: joined }).volume.usd, "320.87", "a curve subtotal cannot replace a DEX observation");
});

test("a stale positive curve sample cannot make a quiet day look active", () => {
  const row = coin("b", { venue: "blast_curve", lifecycle: "live", last_trade_ms: NOW - 100_000_000,
    activity: { ...coin("b").activity, window: "24h", events: 0 } });
  const flow = stat({ dayVolume: { usd: "676.49", complete: true, checkpoint: 33, atMs: NOW - 103_125_258 } });
  const figures = liveFigures(row, { window: "24h", stat: flow, nowMs: NOW });
  assert.deepEqual([figures.volume.usd, figures.liveTradeWindow, figures.quiet], [null, null, true]);
});

test("HTTP can advance the presale clock without wiping the socket's confirmed DEX count", () => {
  const row = coin("a", { dex_volume: { usd: "500", usd_complete: true }, live_inputs: { price_checkpoint: 50 } });
  const rank = { window: "1h", clockMs: NOW - 100, dexClockMs: NOW - 200, marketCheckpoint: 50, metrics: {
    key: row.coin_type, coin_type: row.coin_type, symbol: row.symbol, name: "Coin A", lifecycle: "migrated", venue: "cetus",
    icon_url: null, score: 1, volume_usd: "600", volume_complete: true, volume_below_cent: false, volume_source: "dex_volume",
    activity_events: 7, participants: 3, trade_scope: "cetus_bluefin", trades: 12, traders: null,
  } } as const;
  const sameMarket = liveFigures(row, { window: "1h", rank });
  assert.equal(sameMarket.volume.text, "$600");
  assert.equal(sameMarket.dexTrades, 12);
  const belowCent = liveFigures(row, { window: "1h", rank: { ...rank, metrics: { ...rank.metrics, volume_usd: "0.004", volume_below_cent: true } } });
  assert.equal(belowCent.volume.text, "<$1", "a ranked volume under a cent reads as every volume under a dollar does");
  const unread = rankVolume({ ...rank.metrics, volume_source: "activity", volume_usd: null, volume_complete: false }, "1h");
  assert.deepEqual([unread.text, unread.label], [null, "1h volume unavailable"], "a null volume is unknown, never 'still being priced'");
  const olderRank = liveFigures(row, { window: "1h", rank: { ...rank, marketCheckpoint: 49 } });
  assert.equal(olderRank.volume.text, "$500");
  assert.equal(olderRank.dexTrades, 12);
  assert.equal(liveFigures(row, { window: "24h", rank }).dexTrades, null);
  const covered = { ...row, dex_swaps: { scope: "cetus_bluefin" as const, count: 16, to_ms: NOW - 150, market_checkpoint: 50 } };
  const newerRead = liveFigures(covered, { window: "1h", rank });
  assert.deepEqual([newerRead.dexTrades, newerRead.volume.text], [16, "$500"]);
  const earlierInterval = liveFigures(covered, { window: "1h", rank: { ...rank, marketCheckpoint: 51 } });
  assert.deepEqual([earlierInterval.dexTrades, earlierInterval.volume.text], [16, "$500"], "a higher checkpoint does not move the window endpoint backward");
  const newerRank = liveFigures(covered, { window: "1h", rank: { ...rank, marketCheckpoint: 51, dexClockMs: NOW } });
  assert.deepEqual([newerRank.dexTrades, newerRank.volume.text], [12, "$600"]);
  const splitAtSameCut = { ...rank, dexClockMs: covered.dex_swaps.to_ms, metrics: {
    ...rank.metrics, trades: 16, trade_sides: { buys: 10, sells: 6 },
  } };
  const joined = liveFigures(covered, { window: "1h", rank: splitAtSameCut });
  assert.deepEqual([joined.dexTrades, joined.dexTradeSides, joined.volume.text], [16, { buys: 10, sells: 6 }, "$500"]);
  const differentCount = { ...splitAtSameCut, metrics: { ...splitAtSameCut.metrics, trades: 12, trade_sides: { buys: 10, sells: 2 } } };
  assert.equal(liveFigures(covered, { window: "1h", rank: differentCount }).dexTradeSides, undefined);
  const daily = { ...covered, activity: { ...covered.activity, window: "24h" as const } };
  assert.equal(liveFigures(daily, { window: "24h", rank }).dexTrades, 16);
  const dailyRank = liveFigures(daily, { window: "24h", rank: { ...rank, window: "24h", marketCheckpoint: 51, dexClockMs: NOW } });
  assert.deepEqual([dailyRank.dexTrades, dailyRank.volume.window, dailyRank.volume.label], [12, "24h", "24h volume: $600"]);
  const withLiveVolume = liveFigures(daily, {
    window: "24h",
    rank: { ...rank, window: "24h", marketCheckpoint: 51, dexClockMs: NOW },
    stat: stat({ atMs: NOW + 100, checkpoint: 52, dayVolume: { usd: "723", complete: true, checkpoint: 52, atMs: NOW + 100 } }),
  });
  assert.deepEqual([withLiveVolume.dexTrades, withLiveVolume.volume.label], [12, "24h volume: $723"]);
  assert.equal(liveFigures({ ...daily, dex_swaps: { ...daily.dex_swaps, count: 0 } }, { window: "24h" }).dexTrades, 0);
  assert.equal(liveFigures({ ...daily, dex_swaps: { ...daily.dex_swaps, count: null } }, { window: "24h" }).dexTrades, null);
});

test("Quick Buy spends the selected currency and amount on each Home route", () => {
  const trade = { coin_type: "0xa::c::C", symbol: "A", name: "A", decimals: 9, icon_url: null, usd_price: null, presale_id: null };
  for (const [pay, amount] of [["usdc", "4"], ["sui", "2"]] as const) {
    for (const route of ["curve", "swap", "join"] as const) {
      const result = quickBuyAction(route, trade, { pay, amount, slippageBps: 300 });
      assert.deepEqual(result.spend, { pay, amount });
      assert.equal(result.action.pay, pay);
      assert.equal(result.action.amount, amount);
    }
  }
});

test("live figures: on the 24 h read, a DEX coin's 1 h move shows from the stream, even when the frame predates the read's clock", () => {
  // A tracked DEX coin as the day read sends it: its swaps are not indexed, so the read proves no trade in any window.
  const day = { window: "24h", scope: "pool", bought: [], sold: [], committed: [], events: 0, buyers: 0, sellers: 0, from_ms: NOW - 86_400_000, to_ms: NOW };
  const dex = coin("d", { lifecycle: "migrated", venue: "cetus", last_trade_ms: null, change_24h_bps: 545, live_inputs: undefined, activity: day });
  // Its last frame came 3 s before the read's clock (the read refreshes every 10 s; a quiet pool sends no new frame).
  const at = NOW - 3_000;
  const flow = (volumeUsd: string, changeBps: number) => ({ volumeUsd, changeBps, atMs: at });
  const streamed = stat({ atMs: at, changeBps: 545, windows: { "5m": flow("40.00", 20), "1h": flow("1234.00", 170), "24h": flow("99000.00", 545) } });
  const nowMs = NOW + 1_000;
  const hour = liveFigures(dex, { stat: streamed, window: "1h", nowMs });
  assert.equal(windowMove(dex, hour, "1h", nowMs), 170);
  assert.equal(windowMove(dex, liveFigures(dex, { stat: streamed, window: "24h", nowMs }), "24h", nowMs), 545);
  // A frame whose trades may all have left the hour proves nothing for it.
  const old = NOW - 2 * 3_600_000;
  const stale = stat({ atMs: old, changeBps: 545, windows: { "5m": { volumeUsd: "40.00", changeBps: 20, atMs: old }, "1h": { volumeUsd: "1234.00", changeBps: 170, atMs: old } } });
  assert.equal(windowMove(dex, liveFigures(dex, { stat: stale, window: "1h", nowMs }), "1h", nowMs), null);
  // A 5 min tally proves the hour while it ends more than 56 min ago (5 min plus the 60 s slack inside it); the hour's own tally only for 60 s.
  // The move itself then comes from the read's 1 h open, as the day read sends it for tracked DEX coins (0.00001 to 0.00002).
  const based = coin("d", { lifecycle: "migrated", venue: "cetus", last_trade_ms: null, change_24h_bps: 545, activity: day, live_inputs: { circulating_supply: "1000000000000000000", open_1h_usd: "0.00001", baselines_until_ms: NOW + 3_600_000 } });
  const edge = nowMs - 56 * 60_000;
  const tallied = (atMs: number, window: "5m" | "1h") => stat({ atMs, changeBps: 545, windows: { [window]: { volumeUsd: "40.00", changeBps: 170, atMs } } });
  const moveAt = (each: ReturnType<typeof stat>) => windowMove(based, liveFigures(based, { stat: each, window: "1h", nowMs }), "1h", nowMs);
  assert.equal(moveAt(tallied(nowMs - 20 * 60_000, "5m")), 10_000, "a 20 min old 5 min tally");
  assert.equal(moveAt(tallied(edge + 1, "5m")), 10_000);
  assert.equal(moveAt(tallied(edge, "5m")), null);
  assert.equal(moveAt(tallied(nowMs - 59_000, "1h")), 170, "the stream's own hour, newer than the read's price");
  // Here the frame is as old as the read's price, so the stream's 1 h move still applies: only the missing trade proof makes it null.
  assert.equal(moveAt(tallied(nowMs - 61_000, "1h")), null);
  // A tally the frame carried over without dating it proves nothing.
  assert.equal(moveAt(stat({ atMs: nowMs - 1_000, changeBps: 545, windows: { "5m": { volumeUsd: "40.00", changeBps: 170 } } })), null);
});

test("live figures: on the 24 h read, a DEX coin with no stream proves its hour by its dated 5 min volume", () => {
  // A tracked DEX coin has no Blast pool, so no stream stats: the day read and the day rank are all it has.
  const day = { window: "24h", scope: "pool", bought: [], sold: [], committed: [], events: 0, buyers: 0, sellers: 0, from_ms: NOW - 86_400_000, to_ms: NOW };
  const dex = coin("d", {
    lifecycle: "migrated", venue: "cetus", last_trade_ms: null, change_24h_bps: 545, activity: day,
    live_inputs: { circulating_supply: "1000000000000000000", open_1h_usd: "0.00001", baselines_until_ms: NOW + 180_000 },
  });
  const nowMs = NOW + 1_000;
  const hour = (live: Parameters<typeof liveFigures>[1]) => windowMove(dex, liveFigures(dex, { ...live, window: "1h", nowMs }), "1h", nowMs);
  assert.equal(hour({}), null, "nothing proves a trade in the hour");
  // The day rank's 5 min volume, cut at the DEX clock: its trades lie in the last 5 min, inside the hour.
  const metrics = { volume_usd: "1350000", volume_complete: false, trades: 37_783, trade_sides: null };
  const rank = (usd: string | null, asOfMs: number) => ({ window: "24h" as const, clockMs: NOW, dexClockMs: asOfMs, marketCheckpoint: 60,
    metrics: { ...metrics, volume_5m: { usd, usd_complete: false, market_checkpoint: 60, as_of_ms: asOfMs } } } as unknown as NonNullable<Parameters<typeof liveFigures>[1]>["rank"]);
  assert.equal(hour({ rank: rank("4500.00", NOW - 300) }), 10_000, "0.00002 against the hour's open of 0.00001");
  // The read's own 5 min volume counts the same way.
  const read = coin("d", { ...dex, volume_5m: { usd: "4500.00", usd_complete: false, market_checkpoint: 60, as_of_ms: NOW - 300 } });
  assert.equal(windowMove(read, liveFigures(read, { window: "1h", nowMs }), "1h", nowMs), 10_000);
  // No volume in those 5 min, or 5 min that may have left the hour, prove nothing.
  assert.equal(hour({ rank: rank("0", NOW - 300) }), null);
  assert.equal(hour({ rank: rank(null, NOW - 300) }), null);
  assert.equal(hour({ rank: rank("4500.00", nowMs - 56 * 60_000) }), null);
  assert.equal(hour({ rank: rank("4500.00", nowMs - 56 * 60_000 + 1) }), 10_000);
  // A coin whose day read counted no swaps shows its move once 5 min of volume cut after that read proves a trade.
  const quietDay = coin("d", { ...dex, dex_swaps: { scope: "cetus_bluefin", count: 0, market_checkpoint: 50, to_ms: NOW - 2_000 } });
  const quietHour = (live: Parameters<typeof liveFigures>[1]) => windowMove(quietDay, liveFigures(quietDay, { ...live, window: "1h", nowMs }), "1h", nowMs);
  assert.equal(quietHour({ rank: rank("4500.00", NOW - 3_000) }), null, "volume cut before the quiet read is that read's own");
  assert.equal(quietHour({ rank: rank("4500.00", NOW - 300) }), 10_000, "the first trade after a quiet day");
  assert.equal(quietHour({ rank: rank("4500.00", NOW - 2_000) }), null, "volume cut at the read's own clock is the read's");
  // A stream's own 5 min volume counts the same way.
  const streamed = stat({ atMs: NOW - 300, recentVolume: { usd: "4500.00", complete: false, checkpoint: 60, atMs: NOW - 300 } });
  assert.notEqual(quietHour({ stat: streamed }), null, "the move shows (from the stream's own newer price)");
  // A curve's quiet day skips tiny trades, which 5 min volume counts: that volume does not end it.
  const curve = coin("c", { ...quietDay, venue: "blast_curve", lifecycle: "bonding" });
  assert.equal(windowMove(curve, liveFigures(curve, { window: "1h", nowMs, rank: rank("0.05", NOW - 300) }), "1h", nowMs), null);
  // Nor does it prove a curve's hour: a curve that last traded 3 h ago, with dust in the last 5 min, shows no 1 h move.
  const traded = coin("c", { ...curve, last_trade_ms: NOW - 3 * 3_600_000, dex_swaps: undefined });
  assert.equal(windowMove(traded, liveFigures(traded, { window: "1h", nowMs, rank: rank("0.05", NOW - 300) }), "1h", nowMs), null);
});

test("Following reads the smallest of its windows (1h, 24h) that covers the Trending pick", () => {
  assert.deepEqual(TRENDING_WINDOWS.map(followingWindow), ["1h", "1h", "1h", "24h", "24h"]);
  assert.deepEqual(FOLLOWING_UNAVAILABLE, ["1m", "5m", "6h"]);
});

test("an explicit removal blanks a migrated row's dollar figures without dropping its holders", () => {
  const row = coin("a", { lifecycle: "migrated" });
  const live = liveFigures(row, { price: null, stat: stat({ holders: 41 }) });
  assert.deepEqual([live.priceUsd, live.marketCapUsd, live.changeBps, live.holders], [null, null, null, 41]);
  const recovered = liveFigures(row, { price: { coin_type: row.coin_type, usd_price: "0.00003", as_of_ms: NOW - 70_000, fresh_until_ms: NOW + 100 } });
  assert.equal(recovered.priceUsd, "0.00003");
});

test("Trending uses the minute read before a stream arrives and keeps the daily figure independent", () => {
  const row = coin("minute", {
    venue: "cetus", lifecycle: "migrated", price_as_of_ms: NOW - 2_000, last_trade_ms: null,
    activity: { ...coin("minute").activity, events: 0, window: "1m", from_ms: NOW - 60_000 },
    mobile_market: { change_1m_bps: -125, change_1h_bps: 40, market_cap_usd: "20000.00" },
    dex_swaps: { scope: "cetus_bluefin", count: 6, market_checkpoint: 50, to_ms: NOW },
  });
  const minute = { window: "1m", nowMs: NOW } as const;
  const figures = liveFigures(row, minute);
  assert.equal(windowMove(row, figures, "1m", NOW), -125);
  assert.equal(windowMove(row, liveFigures(row, { window: "24h" }), "24h", NOW), 100);
  const updated = stat({ atMs: NOW, windows: { "1m": { volumeUsd: "5", changeBps: 0, atMs: NOW } } });
  assert.equal(windowMove(row, liveFigures(row, { ...minute, stat: updated }), "1m", NOW), 0);
  const quiet = { ...row, dex_swaps: { ...row.dex_swaps!, count: 0 } };
  assert.equal(windowMove(quiet, liveFigures(quiet, minute), "1m", NOW), null);
  assert.equal(liveFigures(row, { ...minute, nowMs: NOW + 60_000 }).changeWindow, "24h");
  const price = { coin_type: row.coin_type, usd_price: "0.00003", as_of_ms: NOW };
  assert.equal(liveFigures(row, { ...minute, price }).changeWindow, "24h");
  const early = { ...row, price_as_of_ms: NOW - 59_000, last_trade_ms: NOW };
  assert.equal(liveFigures(early, { ...minute, nowMs: NOW + 1_000 }).changeWindow, "24h");
});
