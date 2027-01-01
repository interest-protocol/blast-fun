import { APP_HOME_COLUMNS, APP_HOME_LAUNCHES_WINDOW, quietForDay, type AppHomeCoin, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_DEFAULT_WINDOW, HOME_TRENDING_WINDOWS, HOME_WINDOW_MS, type HomeTrendingWindow, type HomeV1Window } from "@blast/core/modules/social/contracts/home.ts";
import { HOME_ROLLING_WINDOWS, rolledHomeLaneTrades, rolledHomeLaneVolume } from "@blast/core/modules/social/contracts/home-lanes.ts";
import type { DiscoveryMetrics } from "@blast/core/modules/launchpad-discovery/rows.ts";
import type { DisplayPrice } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import { changeBps } from "@blast/core/modules/social/prices/change.ts";
import type { HomeCoin } from "@blast/core/modules/social/contracts/home.ts";
import { columnsText, savedTable, type OwnColumns } from "#web/components/blast-ui/blocks/home/desktop/table-columns.ts";
import { COLUMN_LAYOUTS, COLUMN_WORD, partsText, savedColumns, savedParts, startParts, type ColumnLayout, type HiddenParts, type LaunchColumn } from "#web/components/blast-ui/blocks/home/launch-columns.ts";
import type { RecentHolderChange } from "#web/components/blast-ui/blocks/home/holder-count-text.ts";
import { capNumber } from "#web/components/blast-ui/blocks/home/dollar-text.ts";
import { DEFAULT_QUICK_AMOUNT, SLIPPAGE_CHOICES, type QuickPay } from "#web/components/blast-ui/preset-prefs.ts";

import { coinAtPrice } from "../coin-home/live-market.ts";
import { marketVolume, noTradesVolume, rankVolume, volumeFigure, type HomeBuyRoute, type MarketVolume } from "../coin-home/home-model.ts";
import type { HomeRankRow } from "../coin-home/use-home-rank.ts";
import type { TradeAction } from "../coins/swap-model.ts";
import { currentProgress, newerVolume, recentVolumeOf, type LiveStat, type TapeTrades } from "./app-home-live.ts";
import { traderHealthOf, type TraderHealth } from "./trader-stats.ts";

/**
 * The device's Home choices, kept in one cookie so the server paints the first frame as the reader
 * left it: the tab, the lane, the view, every filter and the quick buy (Jose, 2026-12-04: "if a user
 * was on home on grid -> graduated the next time he logs in. he should be there"). A visitor with no
 * cookie opens on Launches, New, as a list. v1 cookies (which held a lane nobody chose) are ignored.
 */
export const APP_HOME_PREFS_COOKIE = "blast.appHome.v2";
export const APP_HOME_PREFS_MAX_AGE_S = 365 * 24 * 3_600;

export type AppHomeView = "list" | "grid";
/**
 * Home's tabs, in the board's order: the launch board, Trending and Posts. The coins the traders you
 * follow bought are Trending's Following filter (`AppHomePrefs.following`), not a tab of their own
 * (Jose, 2026-12-08).
 */
export const APP_HOME_TABS = ["launches", "trending", "posts"] as const;
export type AppHomeTab = (typeof APP_HOME_TABS)[number];

/** Trending's timeframes (Jose, 2026-12-08): 1m, 5m, 1h, 6h and 24h. Launches stays on the day (`LAUNCHES_WINDOW`). */
export const TRENDING_WINDOWS = HOME_TRENDING_WINDOWS;
export type TrendingWindow = HomeTrendingWindow;

/**
 * The window the Following list reads for a Trending pick: the smallest Following window (1h, 24h) that covers it.
 * The Following read's request is a partner contract with those two windows only; the pick itself stays saved.
 */
export function followingWindow(window: TrendingWindow): HomeV1Window {
  return window === "6h" || window === "24h" ? "24h" : "1h";
}

/** The Trending picks the Following list has no window of its own for: shown, but not pickable while it is on. */
export const FOLLOWING_UNAVAILABLE: readonly TrendingWindow[] = TRENDING_WINDOWS.filter((window) => followingWindow(window) !== window);

/**
 * The tabs with a tabs-row Filters: Trending. Launches filters inside each lane (`phone`), so a
 * Launches tab filter saved before 2026-12-08 is dropped when read and never filters, and so is the
 * old Following tab's.
 */
export const FILTER_TABS = ["trending"] as const;
export type FilterTab = (typeof FILTER_TABS)[number];

/**
 * What each tab's Filters offer, and so what a saved filter may hold: Trending its market cap, volume
 * and liquidity ranges, and its age (the most minutes since a launch). Anything else stored (the old Following tab's Verified
 * switch included) is dropped when read, because a filter with no control behind it would empty
 * the list with no box or dot to show why.
 */
const TAB_FILTER_RANGES: Readonly<Record<FilterTab, readonly string[]>> = {
  trending: ["mc", "vol", "liq", "age"],
};

/** A tab's Filters as typed: its ranges by id (`TAB_FILTER_RANGES`), each end as typed ("10K", "1M"). */
export type TabFilter = Readonly<{ ranges: Readonly<Record<string, Readonly<{ min?: string; max?: string }>>> }>;
export const NO_TAB_FILTER: TabFilter = Object.freeze({ ranges: Object.freeze({}) });
export const NO_TAB_FILTERS: Readonly<Record<FilterTab, TabFilter>> = Object.freeze({ trending: NO_TAB_FILTER });

/** Whose trades Live lists: everyone's, or the ones by the people and on the coins the viewer follows. */
export const LIVE_BY = ["all", "following"] as const;
export type LiveBy = (typeof LIVE_BY)[number];

export type AppHomePrefs = Readonly<{
  focus?: boolean;
  /** The Top 10 strip. Open until the reader closes it, so only a close is kept. */
  top?: boolean;
  /** Whose trades that panel's Live lists, once the reader picked. */
  live?: LiveBy;
  /** The desktop's Launches columns, left to right, once the reader changed one; left out, Blast's own three. */
  columns?: readonly LaunchColumn[];
  /** How four columns or more are laid out; one row that scrolls sideways when it is left out. */
  layout?: Exclude<ColumnLayout, "row">;
  /** What a computer's lists leave out of their rows in Standard, and in Focus, which starts with less. A phone has its own. */
  hidden?: HiddenParts;
  focusHidden?: HiddenParts;
  phoneHidden?: HiddenParts;
  phoneFocusHidden?: HiddenParts;
  /** The desktop's Trending table, once the reader changed its columns; left out, Blast's own. */
  table?: OwnColumns;
  view: AppHomeView;
  /** The tab Home opens on. */
  tab: AppHomeTab;
  /** The lane Launches shows: the phone's one lane at a time, and the desktop grid's. */
  lane: AppHomeColumn;
  /** The phone's Filters sheet: each lane's chosen chips by row key (a row left out is Any) and Verified. */
  phone: PhoneChoices;
  /** Trending's list (`TRENDING_LISTS`), or its Sort (`TRENDING_SORTS`), on both boards and both views. */
  sort: string;
  /**
   * A List header's own sort (Volume, Trades, Net, Top 10, Dev) over the chip's, in the List only;
   * null uses the chip. Kept apart so a header press never loses the chip Grid and the phone show.
   */
  headerSort: string | null;
  /** Trending's timeframe, on both boards. */
  trendingWindow: TrendingWindow;
  /** Trending's Filters (its ranges). */
  tabFilters: Readonly<Record<FilterTab, TabFilter>>;
  /** Trending's Following chip: only the coins you follow and the coins people you follow bought, on both boards and both views. */
  following: boolean;
  /** Trending's Positions chip: only the coins in this wallet. Only the choice is saved on the device. */
  positions?: boolean;
  /** Launches' Positions and Following switches. Like `positions`, only the choice is saved, never what it lists. */
  held?: boolean;
  followed?: boolean;
  /** The Theses tab's order; Top when it is left out. */
  theses?: ThesisOrder;
  /** The Theses tab without the trades between them. */
  thesesOnly?: true;
}>;

/**
 * A lane's choice: its chips by row key, and `known`, the lane's Verified switch (verified teams only;
 * stored under its first name, New's "Known dev", so a saved switch survives). Every lane offers it.
 */
export type LaneChoice = Readonly<{ rows: Readonly<Record<string, string>>; known: boolean }>;
export type PhoneChoices = Readonly<Record<AppHomeColumn, LaneChoice>>;
export const NO_CHOICE: LaneChoice = Object.freeze({ rows: Object.freeze({}), known: false });
const NO_CHOICES: PhoneChoices = Object.freeze({ new: NO_CHOICE, graduating: NO_CHOICE, graduated: NO_CHOICE });

export { DEFAULT_QUICK_AMOUNT, SLIPPAGE_CHOICES };
export type { QuickPay };

/** Which theses Home lists: the best, the newest, or the ones by people the viewer follows. */
export const THESIS_ORDERS = ["top", "new", "following"] as const;
export type ThesisOrder = (typeof THESIS_ORDERS)[number];

/** Launches reads, ranks and moves over one window, the day (Jose, 2026-12-02: no window picker on Home). */
export const LAUNCHES_WINDOW = APP_HOME_LAUNCHES_WINDOW;

export const APP_HOME_DEFAULT_PREFS: AppHomePrefs = Object.freeze({
  view: "list",
  tab: "launches",
  lane: "new",
  phone: NO_CHOICES,
  sort: "trending",
  headerSort: null,
  trendingWindow: "24h",
  tabFilters: NO_TAB_FILTERS,
  following: false,
});

/** Each lane's one-word title. */
export const LANE_WORD: Readonly<Record<AppHomeColumn, string>> = COLUMN_WORD;

export const LANE_EMPTY_WORD: Readonly<Record<AppHomeColumn, string>> = {
  new: "No new launches",
  graduating: "No bonding coins",
  graduated: "No graduated coins",
};

/**
 * The lane chips Home can apply, by lane: the phone's Filters sheet shows only these, and the desktop
 * lane popover writes the same keys. Dev share and top-10 share are left out until the read filters by them.
 */
export const PHONE_FILTER_KEYS: Readonly<Record<AppHomeColumn, readonly string[]>> = Object.freeze({
  new: ["win", "mcMin", "mcMax", "vol", "liq", "hold"],
  graduating: ["prog", "win", "mcMin", "mcMax", "vol", "liq", "hold"],
  graduated: ["win", "mcMin", "mcMax", "vol", "liq", "hold", "last"],
});

function pick<T>(value: unknown, choices: readonly T[], fallback: T): T {
  return choices.includes(value as T) ? value as T : fallback;
}

/** Trending's sort is a short word (`"gainers"`); anything else reads as the default. */
const SORT = /^[a-z0-9]{1,12}$/i;
/** The List headers that sort without a Filters chip (Market cap has one, but only for Trending itself); any other word in `headerSort` is ignored. */
const HEADER_ONLY_SORTS: ReadonlySet<string> = new Set(["volume", "marketCap", "tx", "net", "top10", "dev"]);
/**
 * A set lane chip's value: a whole number (`"5"`, `"25000"`; a desktop market cap of `1B` is
 * `"1000000000"`). Any is the chip left out.
 */
const CHIP_VALUE = /^\d{1,21}$/;

/**
 * A lane's choice as stored: only the rows the phone sheet has for the lane (`PHONE_FILTER_KEYS`), each
 * set to a whole number, and the lane's Verified switch (`known`). Any other key and
 * any value that is not a number are dropped on read and on write: a row the sheet does not have would
 * filter with no way to clear it, and a row put back to Any would keep the cookie. A number the row has
 * no chip for (a desktop preset, a typed market cap) is kept; the sheet shows it as a chip of its own.
 */
function storedLaneChoice(column: AppHomeColumn, value: unknown): LaneChoice {
  if (typeof value !== "object" || value === null) return NO_CHOICE;
  const raw = value as Record<string, unknown>;
  const rows = typeof raw.rows === "object" && raw.rows !== null ? raw.rows as Record<string, unknown> : {};
  const kept = PHONE_FILTER_KEYS[column].flatMap((key) => typeof rows[key] === "string" && CHIP_VALUE.test(rows[key]) ? [[key, rows[key]]] : []);
  const known = raw.known === true;
  if (!kept.length && !known) return NO_CHOICE;
  const bounds = Object.fromEntries(kept);
  // Older clients could save an impossible range. Keep its lower bound and other filters.
  if (Number(bounds.mcMin) > Number(bounds.mcMax)) delete bounds.mcMax;
  return { rows: bounds, known };
}

function choicesOf(value: unknown): PhoneChoices {
  const raw = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  return Object.fromEntries(APP_HOME_COLUMNS.map((column) => [column, storedLaneChoice(column, raw[column])])) as Record<AppHomeColumn, LaneChoice>;
}

function tabFilterOf(tab: FilterTab, value: unknown): TabFilter {
  if (typeof value !== "object" || value === null) return NO_TAB_FILTER;
  const raw = value as Record<string, unknown>;
  const allowed = new Set(TAB_FILTER_RANGES[tab]);
  const rangesRaw = typeof raw.ranges === "object" && raw.ranges !== null ? raw.ranges as Record<string, unknown> : {};
  const ranges = Object.fromEntries(Object.entries(rangesRaw).flatMap(([id, ends]) => {
    if (!allowed.has(id) || typeof ends !== "object" || ends === null) return [];
    const kept = Object.entries(ends as Record<string, unknown>)
      .filter((end): end is ["min" | "max", string] => (end[0] === "min" || end[0] === "max") && typeof end[1] === "string" && capNumber(end[1]) !== null)
      .map(([end, text]) => [end, text.trim()]);
    return kept.length ? [[id, Object.fromEntries(kept)]] : [];
  }));
  return Object.keys(ranges).length === 0 ? NO_TAB_FILTER : { ranges };
}

/** The query keys and value of the old Following tab's links: `/?tab=following`, and V1's `/?src=following`. */
export const FOLLOWING_LINK_KEYS = ["tab", "src"] as const;

/** Whether a Home URL's query is an old Following link. */
export function isFollowingLink(param: (key: (typeof FOLLOWING_LINK_KEYS)[number]) => unknown): boolean {
  return FOLLOWING_LINK_KEYS.some((key) => param(key) === "following");
}

/** Prefs as an old Following link opens them: Trending with the Following chip on. */
export function withFollowingLink(prefs: AppHomePrefs): AppHomePrefs {
  return asSaved({ ...prefs, tab: "trending", following: true, positions: false });
}

/** The query keys Launches' Positions and Following switches write, so a Home link can carry them. */
export const LAUNCH_FILTER_KEYS = { held: "positions", followed: "followBuys" } as const;

export function launchFilterUrl(href: string, held: boolean, followed: boolean): URL {
  const url = new URL(href);
  for (const [key, active] of [[LAUNCH_FILTER_KEYS.held, held], [LAUNCH_FILTER_KEYS.followed, followed]] as const) {
    if (active) url.searchParams.set(key, "1");
    else url.searchParams.delete(key);
  }
  return url;
}

/** Prefs in the shape the cookie gives them back, so opening a link is never taken for a choice to save. */
const asSaved = (prefs: AppHomePrefs) => parseAppHomePrefs(appHomePrefsValue(prefs));

export function withLaunchSwitches(prefs: AppHomePrefs, held: boolean, followed: boolean): AppHomePrefs {
  return asSaved({ ...prefs, held, followed });
}

/** Prefs as a link with Launches' switches opens them; a link without them leaves the saved ones. */
export function withLaunchLink(prefs: AppHomePrefs, param: (key: (typeof LAUNCH_FILTER_KEYS)[keyof typeof LAUNCH_FILTER_KEYS]) => unknown): AppHomePrefs {
  const on = (key: keyof typeof LAUNCH_FILTER_KEYS) => [param(LAUNCH_FILTER_KEYS[key])].flat()[0] === "1";
  const held = on("held");
  const followed = on("followed");
  return held || followed ? withLaunchSwitches(prefs, held, followed) : prefs;
}

/** The cookie back as choices; anything unreadable is the default, never an error. */
export function parseAppHomePrefs(value: string | null | undefined): AppHomePrefs {
  if (!value) return APP_HOME_DEFAULT_PREFS;
  let raw: unknown;
  try {
    // The server's cookie store hands the value back decoded; `document.cookie` does not.
    raw = JSON.parse(value.startsWith("{") ? value : decodeURIComponent(value));
  } catch {
    return APP_HOME_DEFAULT_PREFS;
  }
  if (typeof raw !== "object" || raw === null) return APP_HOME_DEFAULT_PREFS;
  const prefs = raw as Record<string, unknown>;
  return {
    ...(prefs.focus === true && { focus: true }),
    ...(prefs.top === false && { top: false }),
    ...livePref(prefs.live),
    ...columnsPref(prefs.columns),
    ...layoutPref(prefs.layout),
    ...hiddenPref("hidden", savedParts(prefs.hidden)),
    ...hiddenPref("focusHidden", savedParts(prefs.focusHidden, startParts(true))),
    ...hiddenPref("phoneHidden", savedParts(prefs.phoneHidden)),
    ...hiddenPref("phoneFocusHidden", savedParts(prefs.phoneFocusHidden, startParts(true))),
    ...tablePref(savedTable(prefs.table)),
    view: pick(prefs.view, ["list", "grid"] as const, "list"),
    // The Following tab (before 2026-12-09) is Trending with its Following chip on.
    tab: prefs.tab === "following" ? "trending" : pick(prefs.tab, APP_HOME_TABS, "launches"),
    lane: pick(prefs.lane, APP_HOME_COLUMNS, "new"),
    phone: choicesOf(prefs.phone),
    sort: typeof prefs.sort === "string" && SORT.test(prefs.sort) ? prefs.sort : "trending",
    headerSort: typeof prefs.headerSort === "string" && HEADER_ONLY_SORTS.has(prefs.headerSort) ? prefs.headerSort : null,
    trendingWindow: pick(prefs.trendingWindow, TRENDING_WINDOWS, APP_HOME_DEFAULT_PREFS.trendingWindow),
    tabFilters: tabFiltersOf(prefs.tabFilters),
    // My coins (before 2027) showed the coins you follow, which Following holds too.
    following: prefs.following === true || prefs.tab === "following" || prefs.myCoins === true,
    ...(prefs.positions === true && { positions: true }),
    ...(prefs.held === true && { held: true }),
    ...(prefs.followed === true && { followed: true }),
    ...savedOrder(pick(prefs.theses, THESIS_ORDERS, "top")),
    ...(prefs.thesesOnly === true && { thesesOnly: true }),
  };
}

/** How Home is set up, whatever its lists show. */
const SETUP = ["focus", "top", "live", "columns", "layout", "hidden", "focusHidden", "phoneHidden", "phoneFocusHidden", "table"] as const;

/** A return in the browser's history brings back what the lists showed there. How Home is set up stays as it is now: another account can have changed it since. */
export const returnedPrefs = (saved: AppHomePrefs, now: AppHomePrefs): AppHomePrefs =>
  parseAppHomePrefs(JSON.stringify({ ...saved, ...Object.fromEntries(SETUP.map((key) => [key, now[key]])) }));

/** Blast's own order is the default, which the cookie leaves out. */
const livePref = (value: unknown): Pick<AppHomePrefs, "live"> => {
  const live = LIVE_BY.find((by) => by === value);
  return live ? { live } : {};
};

function columnsPref(value: unknown): Pick<AppHomePrefs, "columns"> {
  const columns = savedColumns(value);
  return columns ? { columns } : {};
}

export function layoutPref(value: unknown): Pick<AppHomePrefs, "layout"> {
  const layout = pick(value, COLUMN_LAYOUTS, "row");
  return layout === "row" ? {} : { layout };
}

/** Which of them a screen reads and writes. */
export const partsPref = (phone: boolean, focus = false) => phone ? focus ? "phoneFocusHidden" : "phoneHidden" : focus ? "focusHidden" : "hidden";
type PartsPref = ReturnType<typeof partsPref>;

const hiddenPref = (pref: PartsPref, hidden: HiddenParts | null): Pick<AppHomePrefs, PartsPref> => hidden ? { [pref]: hidden } : {};

const tablePref = (table: OwnColumns | null): Pick<AppHomePrefs, "table"> => table ? { table } : {};

/** Top is the default, which the cookie leaves out. */
const savedOrder = (theses: ThesisOrder = "top") => theses === "top" ? {} : { theses };

function tabFiltersOf(value: unknown): Readonly<Record<FilterTab, TabFilter>> {
  if (typeof value !== "object" || value === null) return NO_TAB_FILTERS;
  const raw = value as Record<string, unknown>;
  return Object.fromEntries(FILTER_TABS.map((tab) => [tab, tabFilterOf(tab, raw[tab])])) as Record<FilterTab, TabFilter>;
}


/**
 * The Set-Cookie line for the prefs. Only what differs from the default is stored, so the cookie stays
 * small, and prefs back at the defaults remove the cookie (`Max-Age=0`): a visitor who swipes to
 * Graduated and back to New carries no cookie, so pages with a shared copy keep serving it to them
 * (`isAnonymousPageRequest` sends any cookie holder to the per-visit page).
 */
export function appHomePrefsCookieLine(prefs: AppHomePrefs, secure: boolean): string {
  const flags = `; Path=/; SameSite=Lax${secure ? "; Secure" : ""}`;
  const value = appHomePrefsValue(prefs);
  return value === DEFAULT_PREFS_VALUE
    ? `${APP_HOME_PREFS_COOKIE}=; Max-Age=0${flags}`
    : `${APP_HOME_PREFS_COOKIE}=${value}; Max-Age=${APP_HOME_PREFS_MAX_AGE_S}${flags}`;
}

/**
 * The cookie's value: the prefs as JSON, URI-encoded. Equal prefs give equal text because every prefs
 * object comes from one construction path (the parser, the defaults, the controller's setters).
 */
function appHomePrefsValue(prefs: AppHomePrefs): string {
  // Each lane keeps only the rows the phone sheet has, set to a number, and only while one is.
  const phone = Object.fromEntries(APP_HOME_COLUMNS.flatMap((column) => {
    const choice = storedLaneChoice(column, prefs.phone[column]);
    return choice === NO_CHOICE ? [] : [[column, choice]];
  }));
  // A tab's Filters keep only the boxes that read as a number (so typed junk cannot outgrow the cookie), and only while one is set.
  const tabFilters = Object.fromEntries(FILTER_TABS.flatMap((tab) => {
    const filter = tabFilterOf(tab, prefs.tabFilters[tab]);
    return filter === NO_TAB_FILTER ? [] : [[tab, filter]];
  }));
  return encodeURIComponent(JSON.stringify({
    ...(prefs.focus && { focus: true }),
    ...(prefs.top === false && { top: false }),
    ...livePref(prefs.live),
    ...columnsPref(prefs.columns),
    ...layoutPref(prefs.layout),
    ...(prefs.hidden && { hidden: partsText(prefs.hidden) }),
    ...(prefs.focusHidden && { focusHidden: partsText(prefs.focusHidden) }),
    ...(prefs.phoneHidden && { phoneHidden: partsText(prefs.phoneHidden) }),
    ...(prefs.phoneFocusHidden && { phoneFocusHidden: partsText(prefs.phoneFocusHidden) }),
    ...(prefs.table && { table: columnsText(prefs.table) }),
    view: prefs.view, tab: prefs.tab, lane: prefs.lane, phone,
    sort: prefs.sort, ...(prefs.headerSort === null ? {} : { headerSort: prefs.headerSort }), trendingWindow: prefs.trendingWindow, tabFilters,
    ...(prefs.following && { following: true }), ...(prefs.positions && { positions: true }),
    ...(prefs.held && { held: true }), ...(prefs.followed && { followed: true }),
    ...savedOrder(prefs.theses), ...(prefs.thesesOnly && { thesesOnly: true }),
  }));
}

const DEFAULT_PREFS_VALUE = appHomePrefsValue(APP_HOME_DEFAULT_PREFS);

/** A row's figures as shown: the read's, replaced by a newer live observation. */
export type LiveFigures = Readonly<{
  priceUsd: string | null;
  marketCapUsd: string | null;
  /** The move over `changeWindow` (the picked window when known, else 24 h), in basis points. */
  changeBps: number | null;
  changeWindow: HomeTrendingWindow;
  /** Nobody traded it for a day: its USD price only followed its quote, so it shows no move, and its line is the last one seen. */
  quiet?: true;
  /** A full day's read of its curve counted no trade: a known zero, where a gap in the read is not. */
  untraded?: true;
  volume: MarketVolume;
  /** Every trade in the selected window (curve trades plus Cetus and Bluefin swaps), when DEX coverage exists for it. */
  dexTrades: number | null;
  dexAsOfMs: number | null;
  dexTradeSides?: NonNullable<AppHomeCoin["dex_swaps"]>["sides"];
  tapeTrades?: TapeTrades;
  /** The buys and sells of the very slices a rolled `volume` sums, none included. */
  rolledTrades?: Readonly<{ buys: number; sells: number }>;
  /** Positive trade volume observed in the stream’s exact window, separate from ranking volume. */
  liveTradeWindow: HomeTrendingWindow | null;
  holders: number | null;
  /** When `holders` was counted, so a screen with a second read of the coin can keep the newer count. */
  holdersAtMs?: number;
  holdersCheckpoint?: number;
  /** The live feed proves a trade at or after this time; 0 when it counted none. */
  tradedSinceMs?: number;
  holderChange?: RecentHolderChange;
  recentVolume?: LiveStat["recentVolume"];
  progressBps: number | null;
  asOfMs: number | null;
  /** When the price itself was observed. A later figure without one moves `asOfMs` alone. */
  priceAtMs: number | null;
  /** `priceAtMs` is only the latest the price can be from (`capUndated`), so it never takes the place of a dated one elsewhere. */
  priceUndated?: true | undefined;
  /** Holder health and money flow (`traderHealthOf`); empty until the feed carries them. */
  health?: TraderHealth;
}>;

export type LiveInputs = Readonly<{
  /** A newer display price (graduated coins, `useHomePrices`). */
  price?: DisplayPrice | null;
  /** The bonding views' live page metrics for this launch (`useLiveDiscovery`). */
  metric?: DiscoveryMetrics;
  /** The bonding views' live progress for this launch. */
  progressBps?: number | null;
  /** The coin's newest `coin_stats` (`useHomeLive`). */
  stat?: LiveStat;
  /** The picked window: change and volume follow it. */
  window?: HomeTrendingWindow;
  /** False while the live feed is stale or down: held holder shares then say they are old. */
  feedLive?: boolean;
  nowMs?: number;
  rank?: Readonly<{ window: TrendingWindow; clockMs: number; dexClockMs: number | null; marketCheckpoint: number; metrics: HomeRankRow }>;
}>;

/** The coin's circulating supply in whole tokens; null when the read has none. */
function circulatingTokens(row: AppHomeCoin): number | null {
  const supply = row.live_inputs?.circulating_supply;
  return supply && supply !== "0" ? Number(supply) / 10 ** row.decimals : null;
}

function priceFromCap(row: AppHomeCoin, capUsd: string): string | null {
  const tokens = circulatingTokens(row);
  if (tokens === null) return null;
  const price = Number(capUsd) / tokens;
  return Number.isFinite(price) && price > 0 ? String(Number(price.toPrecision(6))) : null;
}

type Figures = Readonly<{ /** The day's move did not come with the market cap, so no other one may stand in for it. */ moveApart?: true }> & Omit<LiveFigures, "changeWindow" | "volume" | "dexTrades" | "dexAsOfMs" | "dexTradeSides" | "liveTradeWindow" | "holders" | "tapeTrades" | "rolledTrades">;

function withPrice(row: AppHomeCoin, figures: Figures, price: DisplayPrice | null | undefined): Figures {
  if (!price || (price.fresh_until_ms === undefined && price.as_of_ms <= (row.price_as_of_ms ?? 0))) return figures;
  // Only the price fields are read; the row's wider activity window does not matter here.
  const priced = coinAtPrice(row as unknown as HomeCoin, price);
  // The price moves the cap with it: a newer price must never stand beside the read's older cap.
  const marketCapUsd = priced.mobile_market?.market_cap_usd ?? capFromPrice(row, priced.price_usd) ?? figures.marketCapUsd;
  return { ...figures, priceUsd: priced.price_usd, marketCapUsd, changeBps: priced.change_24h_bps, asOfMs: price.as_of_ms, priceAtMs: price.as_of_ms };
}

/** Circulating supply at `priceUsd`, to the cent; null without a supply or a price. */
function capFromPrice(row: AppHomeCoin, priceUsd: string | null): string | null {
  const tokens = circulatingTokens(row);
  if (tokens === null || priceUsd === null) return null;
  const cap = Number(priceUsd) * tokens;
  return Number.isFinite(cap) && cap > 0 ? cap.toFixed(2) : null;
}

function withMetric(row: AppHomeCoin, figures: Figures, metric: DiscoveryMetrics | undefined): Figures {
  const market = metric?.market;
  if (!market || market.interval_end_ms <= (figures.asOfMs ?? 0)) return figures;
  const cap = market.market_cap_usd;
  return {
    ...figures,
    marketCapUsd: cap ?? figures.marketCapUsd,
    ...pricedByCap(row, figures, cap, market.interval_end_ms),
    changeBps: market.change_24h_bps === null ? figures.changeBps : Number(market.change_24h_bps),
    asOfMs: market.interval_end_ms,
  };
}

/** The price a market cap observed at `atMs` gives, else the one known, with its own time. */
function pricedByCap(row: AppHomeCoin, { priceUsd, priceAtMs }: Figures, capUsd: string | null | undefined, atMs: number, capUndated?: true): Pick<Figures, "priceUsd" | "priceAtMs" | "priceUndated"> {
  const price = capUsd ? priceFromCap(row, capUsd) : null;
  return price === null ? { priceUsd, priceAtMs } : { priceUsd: price, priceAtMs: atMs, ...(capUndated && { priceUndated: true }) };
}

/** A newer `coin_stats` frame updates the price-based figures. */
function withStat(row: AppHomeCoin, figures: Figures, stat: LiveStat | undefined, nowMs = 0): Figures {
  if (!stat) return figures;
  const progressBps = currentProgress(row, stat, figures.progressBps);
  if (stat.atMs <= (figures.asOfMs ?? 0)) return { ...figures, progressBps };
  // The cap and the move are each as old as they say, and only a newer one takes the place of what is shown.
  const readAt = figures.asOfMs ?? 0;
  const [capAt, moveAt] = [stat.capAtMs ?? stat.atMs, stat.changeAtMs ?? stat.atMs];
  const gone = capAt > readAt && stat.capGone;
  const cap = capAt > readAt ? stat.marketCapUsd : null;
  // A stat with a day window answers for its move: unknown there is unknown, not the older read's.
  const moved = moveAt > readAt && (stat.windows["24h"] !== undefined || stat.changeBps !== null);
  const next: Figures = {
    ...pricedByCap(row, figures, cap, capAt, stat.capUndated),
    ...(gone && { priceUsd: null }),
    marketCapUsd: gone ? null : cap ?? figures.marketCapUsd,
    changeBps: moved ? stat.changeBps : figures.changeBps,
    progressBps,
    asOfMs: stat.atMs,
  };
  const shownAt = cap === null ? readAt : capAt;
  if (next.marketCapUsd === null || next.changeBps === null || shownAt === (moved ? moveAt : readAt)) return next;
  return { ...next, changeBps: next.priceAtMs === shownAt ? moveSinceDayOpen(row, next, nowMs) : null, moveApart: true };
}

/** The day's move at the price shown, as the coin's header measures it: from the exact opening price, and only for a price from inside that day. */
function moveSinceDayOpen(row: AppHomeCoin, { priceUsd, priceAtMs }: Figures, nowMs: number): number | null {
  const inputs = row.live_inputs;
  if (!inputs?.open_24h_usd || row.change_24h_bps === null || priceAtMs === null) return null;
  const from = row.change_24h_from_ms ?? row.activity.to_ms - HOME_WINDOW_MS["24h"];
  const until = Math.min((row.change_24h_from_ms ?? Infinity) + HOME_WINDOW_MS["24h"], inputs.open_24h_until_ms ?? inputs.baselines_until_ms);
  return priceAtMs >= from && Math.max(priceAtMs, nowMs) < until + OPEN_GRACE_MS ? changeBps(priceUsd, inputs.open_24h_usd) : null;
}

/** The read's close must still be the displayed price and inside the rolling minute. */
function minuteMove(row: AppHomeCoin, figures: Figures, live: LiveInputs) {
  const close = row.price_as_of_ms;
  const end = Math.max(row.activity.to_ms, live.nowMs ?? 0);
  if (row.activity.window !== "1m" || close === null || close <= end - 60_000 || close > row.activity.to_ms) return null;
  if (figures.priceUsd === null || figures.priceUsd !== row.price_usd) return null;
  if (!row.live_inputs && live.price && live.price.as_of_ms > close && live.price.usd_price !== row.price_usd) return null;
  return row.mobile_market?.change_1m_bps;
}

/** A window's open is replaced by the next read. The one that brings a new hour's open was seen to land 87 seconds late. */
const OPEN_GRACE_MS = 120_000;
/** In a 5m window two late minutes could turn a fall into a rise. Trending reads every 30 seconds, so one minute is enough. */
const SHORT_OPEN_GRACE_MS = 60_000;

/**
 * The move over a 5m or 6h window from the price it opened at. Only a price from inside the window counts, and only
 * while the read that measured the open is recent enough to call it that window's.
 */
function moveSinceOpen(row: AppHomeCoin, figures: Figures, window: HomeTrendingWindow, nowMs: number): number | null {
  const { activity } = row;
  const pricedAt = figures.priceAtMs ?? 0;
  const until = activity.to_ms + (window === "5m" ? SHORT_OPEN_GRACE_MS : OPEN_GRACE_MS);
  const current = activity.window === window && pricedAt > activity.from_ms && Math.max(pricedAt, nowMs) < until;
  return current ? changeBps(figures.priceUsd, row.live_inputs?.open_window_usd ?? null) : null;
}

type WindowChange = Pick<LiveFigures, "changeBps" | "changeWindow">;

/** The move over the picked window: the stream's, else the read's (`readChange`). */
function windowChange(row: AppHomeCoin, figures: Figures, live: LiveInputs): WindowChange {
  const window = live.window ?? "24h";
  if (window === "24h" && figures.moveApart) return { changeBps: figures.changeBps, changeWindow: window };
  const withoutDayComparison = window === "24h" && figures.changeBps === null;
  const latest = withoutDayComparison ? row.activity.to_ms : figures.asOfMs ?? 0;
  // A standalone price can update while the rolling feed still owns the latest daily comparison.
  const streamed = streamedChange(live.stat, window, latest);
  const withdrawn = streamed === null && live.stat?.windows[window]?.withdrawn;
  return streamed == null && !withdrawn ? readChange(row, figures, live, window) : { changeBps: streamed ?? null, changeWindow: window };
}

/** The read's comparison for the picked window, else the 24 h move labelled 24h. */
function readChange(row: AppHomeCoin, figures: Figures, live: LiveInputs, window: HomeTrendingWindow): WindowChange {
  const minute = window === "1m" ? minuteMove(row, figures, live) : null;
  if (minute != null) return { changeBps: minute, changeWindow: "1m" };
  const until = row.live_inputs?.baselines_until_ms;
  const hourIsCurrent = until === undefined ? figures.asOfMs === row.price_as_of_ms
    : figures.asOfMs !== null && Math.max(figures.asOfMs, live.nowMs ?? 0) < until + OPEN_GRACE_MS;
  if (window === "1h" && hourIsCurrent) {
    const hour = changeBps(figures.priceUsd, row.live_inputs?.open_1h_usd ?? null) ?? row.mobile_market?.change_1h_bps;
    if (hour != null) return { changeBps: hour, changeWindow: "1h" };
  }
  const opened = moveSinceOpen(row, figures, window, live.nowMs ?? 0);
  if (opened !== null) return { changeBps: opened, changeWindow: window };
  return { changeBps: figures.changeBps, changeWindow: "24h" };
}

/** A checkpointed read already includes holder history through its watermark. */
function hasNewerHolders(stat: LiveStat | undefined, read: { as_of_ms: number; market_checkpoint: number }): stat is LiveStat & { holdersAtMs: number } {
  if (stat?.holdersAtMs == null || stat.holdersAtMs < read.as_of_ms) return false;
  return stat.holdersCheckpoint === undefined
    ? stat.holdersAtMs > read.as_of_ms
    : stat.holdersCheckpoint > read.market_checkpoint;
}

/** Compare holder observations independently of prices. */
function holdersOf(row: AppHomeCoin, { metric, stat }: LiveInputs): DatedHolders {
  const observation = row.holder_observation;
  if (observation) {
    return hasNewerHolders(stat, observation) ? datedHolders(stat.holders, stat.holdersAtMs, stat.holdersCheckpoint)
      : datedHolders(observation.holders, observation.as_of_ms, observation.market_checkpoint);
  }
  const readAt = row.holders_as_of_ms ?? 0;
  const metricAt = metric?.market?.interval_end_ms ?? 0;
  const hasMetric = metric?.holders != null && metricAt >= readAt;
  const newestAt = hasMetric ? metricAt : readAt;
  // Only an individually dated observation can replace a dated count.
  if (stat && (stat.holdersAtMs ?? 0) > newestAt) return datedHolders(stat.holders, stat.holdersAtMs, stat.holdersCheckpoint);
  if (stat?.holders != null && newestAt === 0) return datedHolders(stat.holders, null);
  return datedHolders(hasMetric ? metric.holders ?? null : row.holders, newestAt);
}

type DatedHolders = Pick<LiveFigures, "holders" | "holdersAtMs" | "holdersCheckpoint">;

/** A holder count and when it was counted; an undated one says only the count. */
function datedHolders(holders: number | null, atMs: number | null, checkpoint?: number): DatedHolders {
  return { holders, ...(atMs && { holdersAtMs: atMs }), ...(checkpoint !== undefined && { holdersCheckpoint: checkpoint }) };
}

function holderFigures(row: AppHomeCoin, live: LiveInputs): DatedHolders & Pick<LiveFigures, "holderChange"> {
  const stat = live.stat;
  const indexed = row.holder_baseline_5m;
  const streamed = stat?.holderBaseline5m;
  const snapshot = streamed && (!indexed || streamed.market_checkpoint > indexed.market_checkpoint ||
    (streamed.market_checkpoint === indexed.market_checkpoint && streamed.as_of_ms >= indexed.as_of_ms)) ? streamed : indexed;
  if (!snapshot || (row.holder_observation && row.holder_observation.market_checkpoint >= snapshot.market_checkpoint)) {
    return holdersOf(row, live);
  }
  const newer = hasNewerHolders(stat, snapshot);
  const holders = newer ? stat.holders : snapshot.holders;
  const observedAt = newer ? stat.holdersAtMs : snapshot.as_of_ms;
  const counted = datedHolders(holders, observedAt, newer ? stat.holdersCheckpoint : snapshot.market_checkpoint);
  if (holders === null || (newer && (stat.holdersSinceCheckpoint ?? 0) > snapshot.market_checkpoint)) return counted;
  const count = holders - snapshot.holders_at_start;
  return {
    ...counted,
    ...(count !== 0 && observedAt < snapshot.valid_until_ms && {
      holderChange: { count, expiresAtMs: snapshot.valid_until_ms },
    }),
  };
}

function marketFigures(row: AppHomeCoin, live: LiveInputs) {
  let figures: Figures = {
    priceUsd: row.price_usd,
    marketCapUsd: row.market_cap_usd,
    changeBps: row.change_24h_bps,
    progressBps: row.progress_bps,
    asOfMs: row.price_as_of_ms,
    priceAtMs: row.price_as_of_ms,
  };
  // Socket-only rows lack supply and baselines. Their quote updates price independently
  // and must not date the old lane cap and move ahead of a newer pool observation.
  const quoted = withPrice(row, figures, live.price);
  const priceOnly = !row.live_inputs && quoted !== figures;
  figures = withMetric(row, priceOnly ? figures : quoted, live.metric);
  if (live.progressBps != null && row.progress_bps !== 10_000) figures = { ...figures, progressBps: live.progressBps };
  figures = withStat(row, figures, live.stat, live.nowMs);
  const change = windowChange(row, figures, live);
  if (priceOnly) figures = { ...figures, priceUsd: quoted.priceUsd, priceAtMs: quoted.priceAtMs, priceUndated: undefined, asOfMs: Math.max(quoted.asOfMs ?? 0, figures.asOfMs ?? 0) };
  if (live.price === null && row.lifecycle === "migrated") {
    return { ...figures, ...change, priceUsd: null, marketCapUsd: null, asOfMs: null, priceAtMs: null, changeBps: null };
  }
  return { ...figures, ...change };
}

/** Newest wins: a live figure replaces the read's only when it was observed after the read's own. */
export function liveFigures(row: AppHomeCoin, live: LiveInputs = {}): LiveFigures {
  const figures = marketFigures(row, live);
  const recentRead = newerVolume(recentVolumeOf(row.volume_5m), recentVolumeOf(live.rank?.metrics.volume_5m));
  const recentVolume = newerVolume(recentRead, live.stat?.recentVolume);
  // The dollar move of a coin quiet for a day is its quote's drift, so it is never shown, ranked or drawn as its line.
  // The first trade after a quiet day makes the move its own at once and for a day: a newer count of trades in a window inside
  // the day (DEX swaps or the tape) proves it, or a trade the read missed (`tradedAfterRead`).
  const since = tradedAfterRead(row, live, recentVolume);
  const volume = windowVolume(row, live, recentVolume, since);
  const clock = Math.max(row.activity.to_ms, live.nowMs ?? 0);
  const traded = (volume.dexTrades ?? 0) > 0 || (volume.tapeTrades?.buys ?? 0) + (volume.tapeTrades?.sells ?? 0) > 0
    || (since > 0 && since > clock - HOME_WINDOW_MS["24h"]);
  const quiet = !traded && quietForDay(row, clock);
  const day = live.stat?.dayVolume;
  // A newer partial sum leaves trades out, so its zero is not one.
  const unpriced = day !== undefined && !day.complete && day.atMs > row.activity.to_ms;
  const valued = Number(volume.volume.usd ?? 0) > 0 || volume.liveTradeWindow !== null;
  const untraded = quiet && volume.volume.window === "24h" && !valued && !unpriced && countedNoCurveTrade(row);
  const health = traderHealthOf(live.stat, live.window ?? HOME_DEFAULT_WINDOW, live.nowMs, live.feedLive === false, row);
  return {
    ...figures, ...(quiet && { quiet }), ...holderFigures(row, live),
    ...volume, ...(untraded && { volume: volumeFigure("24h", { usd: "0", usd_complete: true }, row.activity.scope), untraded }),
    recentVolume, health,
  };
}

/**
 * The earliest the newest trade the read missed can be; 0 without proof of one. A later count holds such a trade when
 * its window starts after the read, or when the read's own trades have left the day by then (`quietForDay`). A count
 * says when it was taken, never when that trade landed. The live count lapses after a minute (`currentTapeTrades`); this
 * stands. A curve's volume proves nothing: it holds the trades under a cent that its trade time skips.
 */
function tradedAfterRead(row: AppHomeCoin, live: LiveInputs, recentVolume: LiveStat["recentVolume"]): number {
  const isCurve = row.venue === "blast_curve";
  const readEnd = !isCurve && row.dex_swaps ? row.dex_swaps.to_ms : row.activity.to_ms;
  const proof = (atMs: number, window: HomeTrendingWindow) => {
    const start = atMs - HOME_WINDOW_MS[window];
    if (start >= readEnd) return start;
    return atMs > readEnd && quietForDay(row, atMs) ? readEnd : 0;
  };
  const { tapeTrades, tradedSinceMs = 0 } = live.stat ?? {};
  const proofs = HOME_TRENDING_WINDOWS.map((window) => {
    const trades = tapeTrades?.[window];
    return trades && trades.buys + trades.sells > 0 ? proof(trades.atMs, window) : 0;
  });
  if (tradedSinceMs >= readEnd) proofs.push(tradedSinceMs);
  if (!isCurve) {
    const dayVolume = currentDayVolume(row, live, "24h", row.dex_swaps);
    if (dayVolume && Number(dayVolume.usd ?? 0) > 0) proofs.push(proof(dayVolume.atMs, "24h"));
    if (recentVolume && Number(recentVolume.usd ?? 0) > 0) proofs.push(proof(recentVolume.atMs, "5m"));
  }
  return Math.max(...proofs);
}

/** Only a dated read of the whole pool over the whole day can say nobody traded: a row from the lanes has neither. */
function countedNoCurveTrade(row: AppHomeCoin): boolean {
  const { activity } = row;
  return row.venue === "blast_curve" && (row.curve?.lifecycle ?? row.lifecycle) !== "migrated"
    && activity.scope === "pool" && activity.window === "24h" && activity.events === 0
    // A trade under a cent is no event, but its coins are in the sums.
    && activity.bought.length + activity.sold.length === 0
    && activity.to_ms - activity.from_ms >= HOME_WINDOW_MS["24h"];
}

function rankHasNewerDexRead(rank: LiveInputs["rank"], read: AppHomeCoin["dex_swaps"]): rank is NonNullable<LiveInputs["rank"]> {
  if (!rank || rank.dexClockMs === null) return false;
  if (!read) return true;
  if (rank.marketCheckpoint < read.market_checkpoint || rank.dexClockMs < read.to_ms) return false;
  return rank.marketCheckpoint > read.market_checkpoint || rank.dexClockMs > read.to_ms;
}

/** A quiet or disconnected pool can hold its last tape tally without advancing its window. */
const TAPE_TRADES_FRESH_MS = 60_000;

function currentTapeTrades(row: AppHomeCoin, live: LiveInputs, window: HomeTrendingWindow): TapeTrades | undefined {
  const tape = live.stat?.tapeTrades?.[window];
  if (!tape || (row.last_trade_ms ?? 0) > tape.atMs) return undefined;
  const nowMs = Math.max(row.activity.to_ms, live.nowMs ?? 0);
  return nowMs - tape.atMs < TAPE_TRADES_FRESH_MS ? tape : undefined;
}

/** The count of the slices a rolled volume sums, so the two are of the same trades. */
function rolledTradesOf(flow: LiveStat["windows"][HomeTrendingWindow], nowMs: number | undefined) {
  return flow?.rolled && flow.buckets ? rolledHomeLaneTrades(flow.buckets, nowMs ?? flow.atMs ?? 0) : null;
}

/** The rank's own figures while they are of the same activity as the read's and no older. */
function activityRank(row: AppHomeCoin, rank: LiveInputs["rank"]): HomeRankRow | null {
  return rank && rank.clockMs >= row.activity.to_ms && rank.metrics.volume_source === "activity" ? rank.metrics : null;
}

/** Whether a rank's day is as new as the stream's and as complete. */
function rankCovers(rank: NonNullable<LiveInputs["rank"]>, day: LiveStat["dayVolume"]): boolean {
  return !day || (rank.dexClockMs !== null && rank.marketCheckpoint >= day.checkpoint && rank.dexClockMs >= day.atMs
    && (rank.metrics.volume_complete || !day.complete));
}

function windowVolume(row: AppHomeCoin, live: LiveInputs, recentVolume: LiveStat["recentVolume"], sinceRead: number): Pick<LiveFigures, "volume" | "dexTrades" | "dexAsOfMs" | "dexTradeSides" | "liveTradeWindow" | "tapeTrades" | "rolledTrades" | "tradedSinceMs"> {
  const window = live.window ?? HOME_DEFAULT_WINDOW;
  const rank = live.rank?.window === window ? live.rank : undefined;
  const sameWindow = row.activity.window === window;
  const dexRead = sameWindow ? row.dex_swaps : undefined;
  const hasDexRead = sameWindow && row.dex_volume !== undefined;
  const dayVolume = currentDayVolume(row, live, window, dexRead);
  const currentFlow = windowFlow(live.stat, window, row.activity.to_ms, live.nowMs);
  const newerDexRank = rankHasNewerDexRead(rank, dexRead) ? rank : undefined;
  const dexRank = dexRead ? newerDexRank : rankForLegacyVolume(rank, row, hasDexRead);
  const ranked = dexRank?.metrics.volume_source === "dex_volume" && rankCovers(dexRank, dayVolume) ? dexRank : undefined;
  const feedLive = live.feedLive !== false;
  const volume = ranked
    ? rankVolume(ranked.metrics, window)
    : activityWindowVolume(row, window, { rank: activityRank(row, rank), currentFlow, dayVolume, hasDexRead, sameWindow, feedLive, nowMs: live.nowMs });
  // The stream's exact roll emptied a 1m or 5m window: the frame's trade tallies predate that and prove nothing now.
  const emptied = rolledEmpty(currentFlow, live.nowMs);
  const tape = emptied ? undefined : currentTapeTrades(row, live, window);
  const rolledTrades = ranked || !feedLive ? null : rolledTradesOf(currentFlow, live.nowMs);
  const provenVolume = row.venue === "blast_curve" ? undefined : recentVolume;
  const traded = !emptied && ((tape && tape.buys + tape.sells > 0)
    || tradedIn(live.stat, provenVolume, window, Math.max(row.activity.to_ms, live.nowMs ?? 0), sinceRead));
  const dex = dexSwapFigures(dexRead, rank, newerDexRank);
  return {
    volume,
    ...dex,
    tradedSinceMs: Math.max(sinceRead, live.stat?.tradedSinceMs ?? 0, tradedSince(live.stat, provenVolume, "24h"), countedSince(dex, live.stat?.dayVolume, window)),
    tapeTrades: tape,
    ...(rolledTrades && { rolledTrades }),
    liveTradeWindow: traded || Number(currentFlow?.volumeUsd ?? 0) > 0 || Number(dayVolume?.usd ?? 0) > 0 ? window : null,
  };
}

/**
 * Whether a dated tally proves a trade in `window` by the screen clock. A window's tally counted at T with
 * a trade (volume, or buys and sells) proves one in [T − its length, T], which lies inside `window` while
 * T − its length > now − `window` − 60 s (the slack the tape has). So a 5 min tally minutes old still
 * proves the hour, whatever the read's clock. On a read of another window (Trending's second column) a
 * DEX coin has no count of its own for the picked window: the stream's tallies, or for a coin with no
 * Blast pool the 5 min volume its read or rank carries, are its only proof. A curve's 5 min volume counts
 * trades its trade time skips as tiny, so it proves nothing for a curve. `sinceRead`, a trade
 * the read missed, has no slack: a fresh count may already say it left the window.
 */
function tradedIn(stat: LiveStat | undefined, recent: LiveStat["recentVolume"], window: HomeTrendingWindow, nowMs: number, sinceRead: number): boolean {
  const start = nowMs - HOME_WINDOW_MS[window];
  const since = tradedSince(stat, recent, window);
  return (since > 0 && since > start - TAPE_TRADES_FRESH_MS) || (sinceRead > 0 && sinceRead > start);
}

/** The latest time a dated tally of `window` or shorter proves a trade at or after; 0 when none counted one. */
function tradedSince(stat: LiveStat | undefined, recent: LiveStat["recentVolume"], window: HomeTrendingWindow): number {
  const starts = HOME_TRENDING_WINDOWS.filter((each) => HOME_WINDOW_MS[each] <= HOME_WINDOW_MS[window]).flatMap((each) => {
    const flow = stat?.windows[each];
    const tape = stat?.tapeTrades?.[each];
    return [
      // A lane frame can carry an older window over without its own date, so only a dated tally counts.
      flow?.atMs != null && Number(flow.volumeUsd ?? 0) > 0 ? flow.atMs - HOME_WINDOW_MS[each] : 0,
      tape && tape.buys + tape.sells > 0 ? tape.atMs - HOME_WINDOW_MS[each] : 0,
    ];
  });
  return Math.max(recent && Number(recent.usd ?? 0) > 0 ? recent.atMs - HOME_WINDOW_MS["5m"] : 0, ...starts);
}

/** As `tradedSince`, from the window's DEX count and the stream's day volume. */
function countedSince(dex: Pick<LiveFigures, "dexTrades" | "dexAsOfMs">, day: LiveStat["dayVolume"], window: HomeTrendingWindow): number {
  return Math.max(
    dex.dexTrades && dex.dexAsOfMs !== null ? dex.dexAsOfMs - HOME_WINDOW_MS[window] : 0,
    day && Number(day.usd ?? 0) > 0 ? day.atMs - HOME_WINDOW_MS["24h"] : 0,
  );
}

function dexSwapFigures(
  read: AppHomeCoin["dex_swaps"],
  rank: LiveInputs["rank"],
  newerRank: LiveInputs["rank"],
): Pick<LiveFigures, "dexTrades" | "dexAsOfMs" | "dexTradeSides"> {
  const hasSameCutSplit = read && !read.sides && rank?.metrics.trade_sides
    && rank.marketCheckpoint === read.market_checkpoint && rank.dexClockMs === read.to_ms && rank.metrics.trades === read.count;
  const source = newerRank ?? (hasSameCutSplit ? rank : undefined);
  if (source) {
    return { dexTrades: source.metrics.trades, dexAsOfMs: source.dexClockMs, dexTradeSides: source.metrics.trade_sides };
  }
  return { dexTrades: read?.count ?? null, dexAsOfMs: read?.to_ms ?? null, dexTradeSides: read?.sides };
}

/** The stream's move over `window` when observed at or after `observedAt`: a change-only block dates the move, not the volume. */
function streamedChange(stat: LiveStat | undefined, window: HomeTrendingWindow, observedAt: number): number | null | undefined {
  const flow = stat?.windows[window];
  return flow && (flow.changeAtMs ?? flow.atMs ?? stat?.atMs ?? -1) >= observedAt ? flow.changeBps : undefined;
}

/**
 * The stream's numbers for `window` when observed at or after `observedAt`. No frame comes as trades leave a short
 * window, so a rolling one rolls on by the screen clock: its buckets' sum as each leaves, and past its last trade's
 * span nothing, pushed or not.
 */
function windowFlow(stat: LiveStat | undefined, window: HomeTrendingWindow, observedAt: number, nowMs: number | undefined) {
  const flow = stat?.windows[window];
  if (!flow || (flow.atMs ?? stat?.atMs ?? -1) < observedAt) return undefined;
  if (nowMs === undefined) return flow;
  if (flow.untilMs !== undefined && nowMs > flow.untilMs) return { ...flow, volumeUsd: "0", rolled: true as const };
  if (!flow.buckets) return flow;
  const volumeUsd = rolledHomeLaneVolume(flow.buckets, nowMs);
  return volumeUsd === flow.volumeUsd ? flow : { ...flow, volumeUsd, rolled: true as const };
}

function currentDayVolume(row: AppHomeCoin, live: LiveInputs, window: HomeTrendingWindow, dexRead: AppHomeCoin["dex_swaps"]) {
  const volume = live.stat?.dayVolume;
  if (window !== "24h" || !volume) return undefined;
  // Before migration the whole market is the curve. A newer full-day pool read
  // covers it, unlike a followed account, another timeframe or a single DEX pool.
  if (!dexRead && row.dex_volume === undefined) {
    const curveDay = row.venue === "blast_curve" && (row.curve?.lifecycle ?? row.lifecycle) !== "migrated"
      && live.stat?.lifecycle !== "migrated" && row.activity.scope === "pool" && row.activity.window === window;
    return curveDay && row.activity.to_ms > volume.atMs ? undefined : volume;
  }
  const checkpoint = dexRead?.market_checkpoint ?? (row.dex_volume !== undefined ? row.live_inputs?.price_checkpoint : undefined);
  const observedAt = dexRead?.to_ms ?? row.activity.to_ms;
  return volume.checkpoint >= (checkpoint ?? 0) && volume.atMs >= observedAt ? volume : undefined;
}

function rankForLegacyVolume(rank: LiveInputs["rank"], row: AppHomeCoin, hasDexVolume: boolean): LiveInputs["rank"] {
  if (!rank || rank.dexClockMs === null) return undefined;
  if (!hasDexVolume) return rank;
  const checkpoint = row.live_inputs?.price_checkpoint;
  const current = checkpoint === undefined ? rank.dexClockMs >= row.activity.to_ms : rank.marketCheckpoint >= checkpoint;
  return current ? rank : undefined;
}

function activityWindowVolume(row: AppHomeCoin, window: HomeTrendingWindow, sources: Readonly<{
  rank: HomeRankRow | null;
  currentFlow: LiveStat["windows"][HomeTrendingWindow];
  dayVolume: LiveStat["dayVolume"];
  hasDexRead: boolean;
  sameWindow: boolean;
  /** False while the coin's feed is stale or down: the clock alone then proves nothing about its window. */
  feedLive: boolean;
  nowMs: number | undefined;
}>): MarketVolume {
  const { rank, currentFlow, dayVolume, hasDexRead, sameWindow, feedLive, nowMs } = sources;
  if (dayVolume) {
    return volumeFigure(window, { usd: dayVolume.usd, usd_complete: dayVolume.complete });
  }
  // A 1m or 5m window rolls by the screen clock: the stream's roll, newer than the read by `windowFlow`, beats a
  // read that still counts trades which have since left the window (no rank socket re-orders these windows).
  // While the feed is down, trades may land unseen, so the polled read wins over the clock's roll.
  const rolling = (HOME_ROLLING_WINDOWS as readonly string[]).includes(window);
  if (!rolling && hasDexRead) return marketVolume(row);
  if (!rolling && rank) return rankVolume(rank, window);
  const streamed = feedLive ? streamedVolume(window, currentFlow, nowMs) : undefined;
  // Only an exact roll displaces the indexed read; a bare frame total is a snapshot and ranks below it.
  if (streamed && (currentFlow?.rolled || !hasDexRead)) return streamed;
  if (hasDexRead) return marketVolume(row);
  if (rank) return rankVolume(rank, window);
  return sameWindow ? marketVolume(row) : volumeFigure(window, null);
}

/** The stream's exact roll has emptied the window: a zero with no slice left to leave (`untilMs` passed or none). */
function rolledEmpty(flow: LiveStat["windows"][HomeTrendingWindow], nowMs: number | undefined): boolean {
  if (!flow?.rolled || flow.volumeUsd == null || Number(flow.volumeUsd) !== 0) return false;
  return flow.untilMs === undefined || (nowMs !== undefined && nowMs > flow.untilMs);
}

/**
 * The stream's figure for a window: none, a known zero once its exact roll emptied it, an unknown sum once the roll
 * left only unpriced trades in it, else its pool sum.
 */
function streamedVolume(window: HomeTrendingWindow, flow: LiveStat["windows"][HomeTrendingWindow], nowMs: number | undefined): MarketVolume | undefined {
  // The stream's exact roll emptied the window: no trade in it, a known zero, never a sum "still being priced".
  if (rolledEmpty(flow, nowMs)) return noTradesVolume(window);
  // A slice still to leave holds a trade, even one worth $0 ("0" or "0.00").
  if (flow?.rolled && flow.volumeUsd != null && Number(flow.volumeUsd) === 0) return volumeFigure(window, { usd: "0", usd_complete: true }, "pool");
  if (flow?.volumeUsd != null) return volumeFigure(window, { usd: flow.volumeUsd, usd_complete: flow.priced === true }, "pool");
  // The roll is newer than any read: an older read's sum would bring back trades that have left the window.
  if (flow?.rolled) return volumeFigure(window, null);
  return undefined;
}

/**
 * A move to one decimal ("+6.0%", "−13.5%"); 100 % and over, whole ("+1234%"); 10,000 % and over, in K or M.
 * Every step is cut down, never rounded up: 99.96 % reads "+99.9%", not "+100.0%". A real move under 0.1 % keeps
 * its sign as "+<0.1%" or "−<0.1%", so it never reads as flat; only no move at all is "0.0%". Its window is said around it.
 */
export function changeText(bps: number | null): string {
  if (bps === null) return "";
  const tenths = Math.floor(Math.abs(bps) / 10);
  const whole = Math.floor(tenths / 10);
  const digits = whole >= 1e6 ? `${whole < 1e7 ? Math.floor(whole / 1e5) / 10 : Math.floor(whole / 1e6)}M`
    : whole >= 1e4 ? `${Math.floor(whole / 1e3)}K`
    : whole >= 100 ? `${whole}` : tenths === 0 ? "<0.1" : `${whole}.${tenths % 10}`;
  if (bps === 0) return "0.0%";
  return `${bps > 0 ? "+" : "\u2212"}${digits}%`;
}

export type QuickBuy = Readonly<{
  amount: string;
  pay: QuickPay;
  slippageBps: number;
  /** Saved amount to restore when the user switches currency. */
  amounts?: Readonly<Record<QuickPay, string>>;
  /** The trader hides balances, so a ⚡ says dots for what the wallet holds. */
  balancesHidden?: boolean;
}>;

/** What one ⚡ press spends: the amount and the wallet coin it is paid in. */
export type QuickSpend = Readonly<{ amount: string; pay: QuickPay }>;

/** Every Home quick trade uses the selected amount and wallet currency. */
export function quickBuyAction(route: HomeBuyRoute, coin: TradeAction["coin"], quick: QuickBuy): Readonly<{ action: TradeAction; spend: QuickSpend }> {
  const { pay, amount, slippageBps } = quick;
  return { action: { side: "buy", coin, pay, amount, ...(route === "join" ? {} : { slippageBps }) }, spend: { pay, amount } };
}

/** The ring's share of its path, 0–100, and its tier: gold from 90 % (the board's `data-t="4"`). None once graduated. */
export function ringOf(progressBps: number | null, column: AppHomeColumn): Readonly<{ fill: number; gold: boolean }> | null {
  if (column === "graduated") return null;
  const fill = Math.max(0, Math.min(100, (progressBps ?? 0) / 100));
  return { fill, gold: fill >= 90 };
}

/** Search, portfolio, filters and rows read the same immutable coins. Scope
 * reuse to one set of prices, source health and clock, never just a symbol. */
export function memoizeFigures(project: (coin: AppHomeCoin) => LiveFigures) {
  const cache = new WeakMap<AppHomeCoin, LiveFigures>();
  return (coin: AppHomeCoin): LiveFigures => {
    const known = cache.get(coin);
    if (known) return known;
    const figures = project(coin);
    cache.set(coin, figures);
    return figures;
  };
}
