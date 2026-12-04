import { APP_HOME_COLUMNS, type AppHomeCoin, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeV1Window, HomeWindow } from "@blast/core/modules/social/contracts/home.ts";
import { SOCIAL_TRADE_MAX_SLIPPAGE_BPS } from "@blast/core/modules/social/contracts/trades.ts";
import type { DiscoveryMetrics } from "@blast/core/modules/launchpad-discovery/rows.ts";
import type { DisplayPrice } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import type { HomeCoin } from "@blast/core/modules/social/contracts/home.ts";
import { NO_VALUE } from "@blast/core/web/format.ts";

import { coinAtPrice } from "../coin-home/live-market.ts";
import { homeCoinKey, type HomeBuyRoute } from "../coin-home/home-model.ts";
import type { TradeAction } from "../coins/swap-model.ts";
import type { LiveStat } from "./app-home-live.ts";

/**
 * The device's Home choices, kept in one cookie so the server paints the first frame as the reader
 * left it: the tab, the lane, the view, every filter and the quick buy (Jose, 2026-12-04: "if a user
 * was on home on grid -> graduated the next time he logs in. he should be there"). A visitor with no
 * cookie opens on Launches, New, as a list. v1 cookies (which held a lane nobody chose) are ignored.
 */
export const APP_HOME_PREFS_COOKIE = "blast.appHome.v2";
export const APP_HOME_PREFS_MAX_AGE_S = 365 * 24 * 3_600;

export type AppHomeView = "list" | "grid";
export type QuickPay = "sui" | "usdc";
/** Home's tabs, in the board's order: the launch board, Trending, the coins the people you follow trade, and Posts. */
export const APP_HOME_TABS = ["launches", "trending", "following", "posts"] as const;
export type AppHomeTab = (typeof APP_HOME_TABS)[number];


/** Trending's timeframes: the Home read answers 1 h and 24 h only. */
export const TRENDING_WINDOWS = ["1h", "24h"] as const satisfies readonly HomeV1Window[];
export type TrendingWindow = (typeof TRENDING_WINDOWS)[number];

/** The tabs with Filters: every list but Posts. */
export const FILTER_TABS = ["launches", "trending", "following"] as const;
export type FilterTab = (typeof FILTER_TABS)[number];

/**
 * The range boxes a tab's Filters offer and a Home read can answer: market cap and volume. A stored id
 * outside this list is dropped when read, because a range with no figure behind it fails every row
 * (`passesTabFilter`) and would empty the lists with no box or dot to show why (Trending's `liq` is one).
 */
export const TAB_RANGE_IDS = ["mc", "vol"] as const;

/** A tab's Filters as typed: its ranges by id (`TAB_RANGE_IDS`), each end as typed ("10K", "1M"), and the Verified switch. */
export type TabFilter = Readonly<{ ranges: Readonly<Record<string, Readonly<{ min?: string; max?: string }>>>; verified: boolean }>;
export const NO_TAB_FILTER: TabFilter = Object.freeze({ ranges: Object.freeze({}), verified: false });
const NO_TAB_FILTERS: Readonly<Record<FilterTab, TabFilter>> = Object.freeze({ launches: NO_TAB_FILTER, trending: NO_TAB_FILTER, following: NO_TAB_FILTER });

export type AppHomePrefs = Readonly<{
  view: AppHomeView;
  /** The one quick-buy amount every ⚡ spends, as typed (`"1"`, `"2.5"`), in `pay`. */
  amount: string;
  pay: QuickPay;
  /** Each pay coin's own amount (`amounts[pay]` is `amount`): switching coin brings its amount back. */
  amounts: Readonly<Record<QuickPay, string>>;
  /** The ⚡ buys' max slippage, in basis points. */
  slippageBps: number;
  /** The tab Home opens on. */
  tab: AppHomeTab;
  /** The lane Launches shows: the phone's one lane at a time, and the desktop grid's. */
  lane: AppHomeColumn;
  /** The phone's Filters sheet: each lane's chosen chips by row key (a row left out is Any) and Known dev. */
  phone: PhoneChoices;
  /** Trending's sort (`TRENDING_SORT`), on both boards. */
  sort: string;
  /** Trending's timeframe, on both boards. */
  trendingWindow: TrendingWindow;
  /** Each list tab's Filters (the desktop's ranges and Verified; the phone's Following Verified is the same switch). */
  tabFilters: Readonly<Record<FilterTab, TabFilter>>;
}>;

export type LaneChoice = Readonly<{ rows: Readonly<Record<string, string>>; known: boolean }>;
export type PhoneChoices = Readonly<Record<AppHomeColumn, LaneChoice>>;
export const NO_CHOICE: LaneChoice = Object.freeze({ rows: Object.freeze({}), known: false });
const NO_CHOICES: PhoneChoices = Object.freeze({ new: NO_CHOICE, graduating: NO_CHOICE, graduated: NO_CHOICE });

export const DEFAULT_QUICK_AMOUNT: Readonly<Record<QuickPay, string>> = Object.freeze({ sui: "1", usdc: "5" });

/** The quick-buy amount presets each board draws: the phone sheet's and the desktop popover's. */
export const QUICK_PRESETS: Readonly<Record<"phone" | "desktop", Readonly<Record<QuickPay, readonly string[]>>>> = Object.freeze({
  phone: Object.freeze({ sui: ["5", "10", "25", "50"], usdc: ["10", "25", "50", "100"] }),
  desktop: Object.freeze({ sui: ["1", "2", "5", "10"], usdc: ["5", "10", "25", "50"] }),
});

/** The ⚡ slippage menu, topped by the most a trade quote accepts (5%) (Jose, 2026-12-03). */
export const SLIPPAGE_CHOICES = [50, 100, 300, SOCIAL_TRADE_MAX_SLIPPAGE_BPS] as const;

/** Launches reads, ranks and moves over one window, the day (Jose, 2026-12-02: no window picker on Home). */
export const LAUNCHES_WINDOW: HomeWindow = "24h";

export const APP_HOME_DEFAULT_PREFS: AppHomePrefs = Object.freeze({
  view: "list",
  amount: DEFAULT_QUICK_AMOUNT.sui,
  pay: "sui",
  amounts: DEFAULT_QUICK_AMOUNT,
  slippageBps: 100,
  tab: "launches",
  lane: "new",
  phone: NO_CHOICES,
  sort: "trending",
  trendingWindow: "1h",
  tabFilters: NO_TAB_FILTERS,
});

/** Each lane's one-word title. */
export const LANE_WORD: Readonly<Record<AppHomeColumn, string>> = Object.freeze({ new: "New", graduating: "Graduating", graduated: "Graduated" });

/**
 * The lane chips Home can apply, by lane: the phone's Filters sheet shows only these, and the desktop
 * lane popover writes the same keys. Dev share, an hour's volume and top-10 share are left out until
 * the Home read carries them. Known dev is New's only.
 */
export const PHONE_FILTER_KEYS: Readonly<Record<AppHomeColumn, readonly string[]>> = Object.freeze({
  new: ["win", "mcMin", "mcMax", "hold"],
  graduating: ["prog", "mcMin", "mcMax", "hold"],
  graduated: ["mcMin", "mcMax", "hold", "last"],
});
const KNOWN_DEV_LANE: AppHomeColumn = "new";
const AMOUNT = /^(?=.*[1-9])\d{1,9}(\.\d{1,6})?$/;

function pick<T>(value: unknown, choices: readonly T[], fallback: T): T {
  return choices.includes(value as T) ? value as T : fallback;
}

/** Trending's sort is a short word (`"gainers"`); anything else reads as the default. */
const SORT = /^[a-z0-9]{1,12}$/i;
/**
 * A set lane chip's value: a whole number (`"5"`, `"25000"`; a desktop market cap of `1B` is
 * `"1000000000"`). Any is the chip left out.
 */
const CHIP_VALUE = /^\d{1,21}$/;

/**
 * A lane's choice as stored: only chips the lane offers (`PHONE_FILTER_KEYS`) with a number set, and
 * Known dev only on New. Anything else is dropped on read and on write, because a chip the sheet
 * cannot show would filter with no way to clear it, and a chip put back to Any would keep the cookie.
 */
function storedLaneChoice(column: AppHomeColumn, value: unknown): LaneChoice {
  if (typeof value !== "object" || value === null) return NO_CHOICE;
  const raw = value as Record<string, unknown>;
  const rows = typeof raw.rows === "object" && raw.rows !== null ? raw.rows as Record<string, unknown> : {};
  const kept = PHONE_FILTER_KEYS[column].flatMap((key) => typeof rows[key] === "string" && CHIP_VALUE.test(rows[key]) ? [[key, rows[key]]] : []);
  const known = column === KNOWN_DEV_LANE && raw.known === true;
  return kept.length === 0 && !known ? NO_CHOICE : { rows: Object.fromEntries(kept), known };
}

function choicesOf(value: unknown): PhoneChoices {
  const raw = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  return Object.fromEntries(APP_HOME_COLUMNS.map((column) => [column, storedLaneChoice(column, raw[column])])) as Record<AppHomeColumn, LaneChoice>;
}

/**
 * A dollar box's text: a number with an optional K, M or B ("10K", "1.5M"). The filters and the cookie
 * read this one grammar, so every end that filters during the visit comes back on the next; its
 * length bound keeps typed text from outgrowing the cookie.
 */
const DOLLAR_TEXT = /^(\d{1,12}(?:\.\d{0,6})?|\.\d{1,6})([KMB])?$/i;
const DOLLAR_SCALE: Readonly<Record<string, number>> = { K: 1e3, M: 1e6, B: 1e9 };

/** A dollar box's text in whole dollars ("5K" → 5000, "1.2M" → 1200000); null when it does not read. */
export function capNumber(text: string | undefined): number | null {
  const match = text ? DOLLAR_TEXT.exec(text.trim()) : null;
  if (!match) return null;
  return Math.round(Number(match[1]) * (match[2] ? DOLLAR_SCALE[match[2].toUpperCase()]! : 1));
}

const isRangeId = (id: string): boolean => (TAB_RANGE_IDS as readonly string[]).includes(id);

function tabFilterOf(value: unknown): TabFilter {
  if (typeof value !== "object" || value === null) return NO_TAB_FILTER;
  const raw = value as Record<string, unknown>;
  const rangesRaw = typeof raw.ranges === "object" && raw.ranges !== null ? raw.ranges as Record<string, unknown> : {};
  const ranges = Object.fromEntries(Object.entries(rangesRaw).flatMap(([id, ends]) => {
    if (!isRangeId(id) || typeof ends !== "object" || ends === null) return [];
    const kept = Object.entries(ends as Record<string, unknown>)
      .filter((end): end is ["min" | "max", string] => (end[0] === "min" || end[0] === "max") && typeof end[1] === "string" && capNumber(end[1]) !== null)
      .map(([end, text]) => [end, text.trim()]);
    return kept.length ? [[id, Object.fromEntries(kept)]] : [];
  }));
  const verified = raw.verified === true;
  return Object.keys(ranges).length === 0 && !verified ? NO_TAB_FILTER : { ranges, verified };
}

export function isQuickAmount(value: string): boolean {
  return AMOUNT.test(value);
}

/** The amount as typed, with a comma decimal (`2,5`) read as a point. */
export function quickAmountOf(typed: string): string {
  return typed.trim().replace(",", ".");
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
  const pay = pick(prefs.pay, ["sui", "usdc"] as const, "sui");
  const saved = (typeof prefs.amounts === "object" && prefs.amounts !== null ? prefs.amounts : {}) as Record<string, unknown>;
  const amountOf = (value: unknown, coin: QuickPay) => typeof value === "string" && isQuickAmount(value) ? value : DEFAULT_QUICK_AMOUNT[coin];
  const amount = amountOf(prefs.amount ?? saved[pay], pay);
  return {
    view: pick(prefs.view, ["list", "grid"] as const, "list"),
    pay,
    amount,
    amounts: { sui: pay === "sui" ? amount : amountOf(saved.sui, "sui"), usdc: pay === "usdc" ? amount : amountOf(saved.usdc, "usdc") },
    // A choice saved above today's top (the old 10%) keeps the most the menu offers.
    slippageBps: typeof prefs.slippageBps === "number" && prefs.slippageBps > SOCIAL_TRADE_MAX_SLIPPAGE_BPS
      ? SOCIAL_TRADE_MAX_SLIPPAGE_BPS
      : pick(prefs.slippageBps, SLIPPAGE_CHOICES, APP_HOME_DEFAULT_PREFS.slippageBps),
    tab: pick(prefs.tab, APP_HOME_TABS, "launches"),
    lane: pick(prefs.lane, APP_HOME_COLUMNS, "new"),
    phone: choicesOf(prefs.phone),
    sort: typeof prefs.sort === "string" && SORT.test(prefs.sort) ? prefs.sort : "trending",
    trendingWindow: pick(prefs.trendingWindow, TRENDING_WINDOWS, "1h"),
    tabFilters: tabFiltersOf(prefs.tabFilters),
  };
}

function tabFiltersOf(value: unknown): Readonly<Record<FilterTab, TabFilter>> {
  if (typeof value !== "object" || value === null) return NO_TAB_FILTERS;
  const raw = value as Record<string, unknown>;
  return Object.fromEntries(FILTER_TABS.map((tab) => [tab, tabFilterOf(raw[tab])])) as Record<FilterTab, TabFilter>;
}

/** The prefs with a new ⚡ amount, pay coin and slippage; the amount is also kept as that coin's own. */
export function withQuick(prefs: AppHomePrefs, next: QuickBuy): AppHomePrefs {
  return { ...prefs, amount: next.amount, pay: next.pay, slippageBps: next.slippageBps, amounts: { ...prefs.amounts, [next.pay]: next.amount } };
}

/** The prefs paying in `pay`, with that coin's own amount back. */
export function withPay(prefs: AppHomePrefs, pay: QuickPay): AppHomePrefs {
  return { ...prefs, pay, amount: prefs.amounts[pay] };
}

/**
 * One press's change, applied to newer prefs: every field the press changed (`before` → `after`,
 * down to a lane's chip or a range's end) takes the press's value, and every other field keeps
 * `base`'s. Another tab's newer choices (a quick-buy amount, a slippage) therefore survive a press
 * here, whatever this screen last showed.
 */
export function rebasePrefs(base: AppHomePrefs, before: AppHomePrefs, after: AppHomePrefs): AppHomePrefs {
  return rebased(base, before, after) as AppHomePrefs;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rebased(base: unknown, before: unknown, after: unknown): unknown {
  if (before === after) return base;
  if (!isRecord(before) || !isRecord(after) || !isRecord(base)) return JSON.stringify(before) === JSON.stringify(after) ? base : after;
  const out: Record<string, unknown> = { ...base };
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (key in after) out[key] = rebased(base[key], before[key], after[key]);
    else delete out[key];
  }
  return out;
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

/** The cookie's value: the prefs as JSON, URI-encoded. */
function appHomePrefsValue(prefs: AppHomePrefs): string {
  // Each lane keeps only chips it offers that are set, and only while one is.
  const phone = Object.fromEntries(APP_HOME_COLUMNS.flatMap((column) => {
    const choice = storedLaneChoice(column, prefs.phone[column]);
    return choice === NO_CHOICE ? [] : [[column, choice]];
  }));
  // A tab's Filters keep only the boxes that read as a number (so typed junk cannot outgrow the cookie), and only while one is set.
  const tabFilters = Object.fromEntries(FILTER_TABS.flatMap((tab) => {
    const filter = tabFilterOf(prefs.tabFilters[tab]);
    return filter === NO_TAB_FILTER ? [] : [[tab, filter]];
  }));
  return encodeURIComponent(JSON.stringify({
    view: prefs.view, amount: prefs.amount, pay: prefs.pay, amounts: prefs.amounts, slippageBps: prefs.slippageBps, tab: prefs.tab, lane: prefs.lane, phone,
    sort: prefs.sort, trendingWindow: prefs.trendingWindow, tabFilters,
  }));
}

const DEFAULT_PREFS_VALUE = appHomePrefsValue(APP_HOME_DEFAULT_PREFS);

const usd = (value: string | null): number => value === null ? 0 : Number(value);

/** The column's three busiest coins in the window, by priced volume; none without volume. */
export function hotKeys(rows: readonly AppHomeCoin[]): ReadonlySet<string> {
  return new Set(rows
    .filter((row) => usd(row.volume_usd) > 0)
    .toSorted((a, b) => usd(b.volume_usd) - usd(a.volume_usd))
    .slice(0, 3)
    .map(homeCoinKey));
}

/** A row's figures as shown: the read's, replaced by a newer live observation. */
export type LiveFigures = Readonly<{
  priceUsd: string | null;
  marketCapUsd: string | null;
  /** The move over `changeWindow` (the picked window when known, else 24 h), in basis points. */
  changeBps: number | null;
  changeWindow: HomeWindow;
  /** Priced volume in the picked window. */
  volumeUsd: string | null;
  holders: number | null;
  progressBps: number | null;
  asOfMs: number | null;
}>;

export type LiveInputs = Readonly<{
  /** A newer display price (graduated coins, `useHomePrices`). */
  price?: DisplayPrice;
  /** The bonding views' live page metrics for this launch (`useLiveDiscovery`). */
  metric?: DiscoveryMetrics;
  /** The bonding views' live progress for this launch. */
  progressBps?: number | null;
  /** The coin's newest `coin_stats` (`useHomeLive`). */
  stat?: LiveStat;
  /** The picked window: change and volume follow it. */
  window?: HomeWindow;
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
  return Number.isFinite(price) && price > 0 ? price.toPrecision(6).replace(/\.?0+$/, "") : null;
}

type Figures = Omit<LiveFigures, "changeWindow" | "volumeUsd">;

function withPrice(row: AppHomeCoin, figures: Figures, price: DisplayPrice | undefined): Figures {
  if (!price || price.as_of_ms <= (row.price_as_of_ms ?? 0)) return figures;
  // Only the price fields are read; the row's wider activity window does not matter here.
  const priced = coinAtPrice(row as unknown as HomeCoin, price);
  // The price moves the cap with it: a newer price must never stand beside the read's older cap.
  const marketCapUsd = priced.mobile_market?.market_cap_usd ?? capFromPrice(row, priced.price_usd) ?? figures.marketCapUsd;
  return { ...figures, priceUsd: priced.price_usd, marketCapUsd, changeBps: priced.change_24h_bps, asOfMs: price.as_of_ms };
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
  let next = figures;
  if (market && market.interval_end_ms > (figures.asOfMs ?? 0)) {
    const cap = market.market_cap_usd;
    next = {
      ...next,
      marketCapUsd: cap ?? next.marketCapUsd,
      priceUsd: (cap && priceFromCap(row, cap)) ?? next.priceUsd,
      changeBps: market.change_24h_bps === null ? next.changeBps : Number(market.change_24h_bps),
      asOfMs: market.interval_end_ms,
    };
  }
  const holders = metric?.holders;
  if (holders != null && (row.holders_as_of_ms === null || (market?.interval_end_ms ?? 0) >= row.holders_as_of_ms)) next = { ...next, holders };
  return next;
}

/** A `coin_stats` frame newer than what is shown replaces its numbers; holders stay when it has none. */
function withStat(row: AppHomeCoin, figures: Figures, stat: LiveStat | undefined): Figures {
  if (!stat) return figures;
  const progressBps = stat.progressBps ?? figures.progressBps;
  if (stat.atMs <= (figures.asOfMs ?? 0)) return { ...figures, progressBps };
  const cap = stat.marketCapUsd;
  return {
    priceUsd: (cap && priceFromCap(row, cap)) ?? figures.priceUsd,
    marketCapUsd: cap ?? figures.marketCapUsd,
    changeBps: stat.changeBps ?? figures.changeBps,
    holders: stat.holders ?? figures.holders,
    progressBps,
    asOfMs: stat.atMs,
  };
}

/** The move over the picked window: the stream's, else the read's 1 h baseline, else the 24 h move labelled 24h. */
function windowChange(row: AppHomeCoin, figures: Figures, live: LiveInputs): Readonly<{ changeBps: number | null; changeWindow: HomeWindow }> {
  const window = live.window ?? "24h";
  const streamed = live.stat?.windows[window]?.changeBps;
  if (streamed != null) return { changeBps: streamed, changeWindow: window };
  if (window === "1h") {
    const open = Number(row.live_inputs?.open_1h_usd ?? 0);
    const price = Number(figures.priceUsd ?? 0);
    if (open > 0 && price > 0) return { changeBps: Math.round((price / open - 1) * 10_000), changeWindow: "1h" };
    if (row.mobile_market?.change_1h_bps != null) return { changeBps: row.mobile_market.change_1h_bps, changeWindow: "1h" };
  }
  return { changeBps: figures.changeBps, changeWindow: "24h" };
}

/** Newest wins: a live figure replaces the read's only when it was observed after the read's own. */
export function liveFigures(row: AppHomeCoin, live: LiveInputs = {}): LiveFigures {
  let figures: Figures = {
    priceUsd: row.price_usd,
    marketCapUsd: row.market_cap_usd,
    changeBps: row.change_24h_bps,
    holders: row.holders,
    progressBps: row.progress_bps,
    asOfMs: row.price_as_of_ms,
  };
  figures = withMetric(row, withPrice(row, figures, live.price), live.metric);
  if (live.progressBps != null && row.progress_bps !== 10_000) figures = { ...figures, progressBps: live.progressBps };
  figures = withStat(row, figures, live.stat);
  const window = live.window;
  const volumeUsd = (window && live.stat?.windows[window]?.volumeUsd) ?? row.volume_usd;
  return { ...figures, ...windowChange(row, figures, live), volumeUsd };
}

/** A move to one decimal ("+6.0%", "−13.5%"); 100 % and over, whole ("+1235%"). Its window is said around it. */
export function changeText(bps: number | null): string {
  if (bps === null) return NO_VALUE;
  const pct = Math.abs(bps) / 100;
  const digits = pct >= 100 ? pct.toFixed(0) : pct.toFixed(1);
  if (Number(digits) === 0) return `${digits}%`;
  return `${bps > 0 ? "+" : "\u2212"}${digits}%`;
}

export type QuickBuy = Readonly<{
  amount: string;
  pay: QuickPay;
  slippageBps: number;
  /** Each pay coin's own amount; a buy paid in the other coin spends that coin's. Default amounts when absent. */
  amounts?: Readonly<Record<QuickPay, string>>;
}>;

/** What one ⚡ press spends: the amount and the wallet coin it is paid in. */
export type QuickSpend = Readonly<{ amount: string; pay: QuickPay }>;

const quickPayOf = (symbol: string): QuickPay | null => {
  const key = symbol.toLowerCase();
  return key === "sui" || key === "usdc" ? key : null;
};

/**
 * What ⚡ opens for a row's buy route, and what it spends. A swap spends the saved amount in the
 * saved coin. A curve or a sale is paid in its own quote coin: the saved amount when that is the
 * saved coin, else that coin's own saved amount (its default until set), so the pill always names
 * a real amount and coin.
 * `spend` null: a quote coin the wallet has no quick amount for; ⚡ then opens Buy empty.
 */
export function quickBuyAction(coin: AppHomeCoin, route: HomeBuyRoute, tradeCoin: TradeAction["coin"], quick: QuickBuy): Readonly<{ action: TradeAction; spend: QuickSpend | null }> {
  if (route === "swap") return { action: { side: "buy", coin: tradeCoin, pay: quick.pay, amount: quick.amount, slippageBps: quick.slippageBps }, spend: { amount: quick.amount, pay: quick.pay } };
  const pay = quickPayOf(coin.quote.symbol);
  if (pay === null) return { action: { side: "buy", coin: tradeCoin }, spend: null };
  const amount = pay === quick.pay ? quick.amount : quick.amounts?.[pay] ?? DEFAULT_QUICK_AMOUNT[pay];
  const action: TradeAction = route === "curve"
    ? { side: "buy", coin: tradeCoin, amount, slippageBps: quick.slippageBps }
    : { side: "buy", coin: tradeCoin, pay, amount };
  return { action, spend: { amount, pay } };
}

/** The ring's share of its path, 0–100, and its tier: gold from 90 % (the board's `data-t="4"`). None once graduated. */
export function ringOf(progressBps: number | null, column: AppHomeColumn): Readonly<{ fill: number; gold: boolean }> | null {
  if (column === "graduated") return null;
  const fill = Math.max(0, Math.min(100, (progressBps ?? 0) / 100));
  return { fill, gold: fill >= 90 };
}
