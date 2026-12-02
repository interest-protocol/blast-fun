import { APP_HOME_COLUMNS, APP_HOME_DEFAULT_WINDOW, type AppHomeCoin, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_WINDOWS, type HomeWindow } from "@blast/core/modules/social/contracts/home.ts";
import type { DiscoveryMetrics } from "@blast/core/modules/launchpad-discovery/rows.ts";
import type { DisplayPrice } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import type { HomeCoin } from "@blast/core/modules/social/contracts/home.ts";
import { NO_VALUE } from "@blast/core/web/format.ts";

import { coinAtPrice } from "../coin-home/live-market.ts";
import { homeCoinKey, type HomeBuyRoute } from "../coin-home/home-model.ts";
import type { TradeAction } from "../coins/swap-model.ts";
import type { LiveStat } from "./app-home-live.ts";

/** The device's Home choices, kept in one cookie so the server paints the first frame as the reader left it. */
export const APP_HOME_PREFS_COOKIE = "blast.appHome.v1";
export const APP_HOME_PREFS_MAX_AGE_S = 365 * 24 * 3_600;

export type AppHomeView = "list" | "grid";
export type QuickPay = "sui" | "usdc";
/** Home's word tabs: the launch board, and the coins the people you follow trade. */
export const APP_HOME_TABS = ["launches", "following"] as const;
export type AppHomeTab = (typeof APP_HOME_TABS)[number];

/** Each column's own filters; every field is a floor or a span, `0` or `"any"` meaning no filter. */
export type ColumnFilters = Readonly<{
  /** New: launched within. Graduated: last trade within. */
  within: "any" | "5m" | "1h" | "6h" | "24h";
  minMarketCap: number;
  minVolume: number;
  minHolders: number;
  /** Graduating only: progress floor in percent. */
  minProgress: number;
  knownDeployer: boolean;
}>;

export type AppHomePrefs = Readonly<{
  window: HomeWindow;
  view: AppHomeView;
  /** The one quick-buy amount every ⚡ spends, as typed (`"1"`, `"2.5"`), in `pay`. */
  amount: string;
  pay: QuickPay;
  /** The ⚡ buys' max slippage, in basis points. */
  slippageBps: number;
  /** The lane a phone shows. */
  lane: AppHomeColumn;
  /** The word tab Home opens on. */
  tab: AppHomeTab;
  filters: Readonly<Record<AppHomeColumn, ColumnFilters>>;
}>;

export const NO_FILTERS: ColumnFilters = Object.freeze({ within: "any", minMarketCap: 0, minVolume: 0, minHolders: 0, minProgress: 0, knownDeployer: false });

export const DEFAULT_QUICK_AMOUNT: Readonly<Record<QuickPay, string>> = Object.freeze({ sui: "1", usdc: "5" });

export const SLIPPAGE_CHOICES = [50, 100, 300, 1_000] as const;

export const APP_HOME_DEFAULT_PREFS: AppHomePrefs = Object.freeze({
  window: APP_HOME_DEFAULT_WINDOW,
  view: "list",
  amount: DEFAULT_QUICK_AMOUNT.sui,
  pay: "sui",
  slippageBps: 100,
  lane: "new",
  tab: "launches",
  filters: Object.freeze({ new: NO_FILTERS, graduating: NO_FILTERS, graduated: NO_FILTERS }),
});

export const WITHIN_CHOICES = ["any", "5m", "1h", "6h", "24h"] as const;
export const MARKET_CAP_CHOICES = [0, 10_000, 50_000, 100_000, 1_000_000] as const;
export const VOLUME_CHOICES = [0, 1_000, 10_000, 100_000] as const;
export const HOLDER_CHOICES = [0, 10, 50, 100, 500] as const;
export const PROGRESS_CHOICES = [0, 60, 80, 90] as const;

/** Which filters a column offers (the plan's per-column list, minus the holder-health ones the read does not carry yet). */
export const COLUMN_FILTER_FIELDS: Readonly<Record<AppHomeColumn, readonly (keyof ColumnFilters)[]>> = Object.freeze({
  new: ["within", "minMarketCap", "minHolders", "knownDeployer"],
  graduating: ["minProgress", "minMarketCap", "minVolume", "minHolders"],
  graduated: ["minMarketCap", "minVolume", "minHolders", "within"],
});

const WITHIN_MS: Readonly<Record<ColumnFilters["within"], number>> = { any: Infinity, "5m": 300_000, "1h": 3_600_000, "6h": 21_600_000, "24h": 86_400_000 };
const AMOUNT = /^(?=.*[1-9])\d{1,9}(\.\d{1,6})?$/;

function pick<T>(value: unknown, choices: readonly T[], fallback: T): T {
  return choices.includes(value as T) ? value as T : fallback;
}

function filtersOf(value: unknown): ColumnFilters {
  if (typeof value !== "object" || value === null) return NO_FILTERS;
  const raw = value as Record<string, unknown>;
  return {
    within: pick(raw.within, WITHIN_CHOICES, "any"),
    minMarketCap: pick(raw.minMarketCap, MARKET_CAP_CHOICES, 0),
    minVolume: pick(raw.minVolume, VOLUME_CHOICES, 0),
    minHolders: pick(raw.minHolders, HOLDER_CHOICES, 0),
    minProgress: pick(raw.minProgress, PROGRESS_CHOICES, 0),
    knownDeployer: raw.knownDeployer === true,
  };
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
  const filters = (typeof prefs.filters === "object" && prefs.filters !== null ? prefs.filters : {}) as Record<string, unknown>;
  return {
    window: pick(prefs.window, HOME_WINDOWS, APP_HOME_DEFAULT_WINDOW),
    view: pick(prefs.view, ["list", "grid"] as const, "list"),
    pay,
    amount: typeof prefs.amount === "string" && isQuickAmount(prefs.amount) ? prefs.amount : DEFAULT_QUICK_AMOUNT[pay],
    slippageBps: pick(prefs.slippageBps, SLIPPAGE_CHOICES, APP_HOME_DEFAULT_PREFS.slippageBps),
    lane: pick(prefs.lane, APP_HOME_COLUMNS, "new"),
    tab: pick(prefs.tab, APP_HOME_TABS, "launches"),
    filters: Object.fromEntries(APP_HOME_COLUMNS.map((column) => [column, filtersOf(filters[column])])) as Record<AppHomeColumn, ColumnFilters>,
  };
}

/** Only what differs from the default is stored, so the cookie stays small. */
export function appHomePrefsCookieLine(prefs: AppHomePrefs, secure: boolean): string {
  const filters = Object.fromEntries(APP_HOME_COLUMNS.flatMap((column) => {
    const changed = Object.entries(prefs.filters[column]).filter(([key, value]) => NO_FILTERS[key as keyof ColumnFilters] !== value);
    return changed.length ? [[column, Object.fromEntries(changed)]] : [];
  }));
  const value = encodeURIComponent(JSON.stringify({ window: prefs.window, view: prefs.view, amount: prefs.amount, pay: prefs.pay, slippageBps: prefs.slippageBps, lane: prefs.lane, tab: prefs.tab, filters }));
  return `${APP_HOME_PREFS_COOKIE}=${value}; Path=/; Max-Age=${APP_HOME_PREFS_MAX_AGE_S}; SameSite=Lax${secure ? "; Secure" : ""}`;
}

export function activeFilters(filters: ColumnFilters): number {
  return Object.entries(filters).filter(([key, value]) => NO_FILTERS[key as keyof ColumnFilters] !== value).length;
}

const usd = (value: string | null): number => value === null ? 0 : Number(value);

/** A column's rows after its filters, in the board's order, judged by the numbers shown (`figures`). */
export function filterColumn(
  rows: readonly AppHomeCoin[], column: AppHomeColumn, filters: ColumnFilters, nowMs: number,
  figures: (row: AppHomeCoin) => Pick<LiveFigures, "marketCapUsd" | "volumeUsd" | "holders" | "progressBps"> = (row) => liveFigures(row),
): readonly AppHomeCoin[] {
  const fields = new Set(COLUMN_FILTER_FIELDS[column]);
  const on = (field: keyof ColumnFilters) => fields.has(field) && filters[field] !== NO_FILTERS[field];
  const span = WITHIN_MS[filters.within];
  return rows.filter((row) => {
    const shown = figures(row);
    if (on("minMarketCap") && usd(shown.marketCapUsd) < filters.minMarketCap) return false;
    if (on("minVolume") && usd(shown.volumeUsd) < filters.minVolume) return false;
    if (on("minHolders") && (shown.holders ?? 0) < filters.minHolders) return false;
    if (on("minProgress") && (shown.progressBps ?? 0) < filters.minProgress * 100) return false;
    if (on("knownDeployer") && !row.known_deployer) return false;
    if (on("within")) {
      const at = column === "new" ? row.launched_ms : row.last_trade_ms;
      if (at === null || nowMs - at > span) return false;
    }
    return true;
  });
}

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

function priceFromCap(row: AppHomeCoin, capUsd: string): string | null {
  const supply = row.live_inputs?.circulating_supply;
  if (!supply || supply === "0") return null;
  const price = Number(capUsd) / (Number(supply) / 10 ** row.decimals);
  return Number.isFinite(price) && price > 0 ? price.toPrecision(6).replace(/\.?0+$/, "") : null;
}

type Figures = Omit<LiveFigures, "changeWindow" | "volumeUsd">;

function withPrice(row: AppHomeCoin, figures: Figures, price: DisplayPrice | undefined): Figures {
  if (!price || price.as_of_ms <= (row.price_as_of_ms ?? 0)) return figures;
  // Only the price fields are read; the row's wider activity window does not matter here.
  const priced = coinAtPrice(row as unknown as HomeCoin, price);
  return { ...figures, priceUsd: priced.price_usd, marketCapUsd: priced.mobile_market?.market_cap_usd ?? figures.marketCapUsd, changeBps: priced.change_24h_bps, asOfMs: price.as_of_ms };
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

/** The move over its window to one decimal, labelled with that window ("+12% 1h", "−13.5% 1h"); 100 % and over, whole. */
export function changeText(bps: number | null, window: string): string {
  if (bps === null) return NO_VALUE;
  const pct = Math.abs(bps) / 100;
  const digits = pct >= 100 ? pct.toFixed(0) : pct.toFixed(1).replace(/\.0$/, "");
  const sign = digits === "0" ? "" : bps > 0 ? "+" : "\u2212";
  return `${sign}${digits}% ${window}`;
}

export type QuickBuy = Readonly<{ amount: string; pay: QuickPay; slippageBps: number }>;

/**
 * What ⚡ opens for a row's buy route. A curve opens its Buy with the amount and slippage when it is
 * paid in the picked coin; a swap opens Swap from the picked coin with both; a sale opens its join.
 * `amount` false: the route cannot spend the saved amount, so ⚡ shows no amount.
 */
export function quickBuyAction(coin: AppHomeCoin, route: HomeBuyRoute, tradeCoin: TradeAction["coin"], quick: QuickBuy): Readonly<{ action: TradeAction; amount: boolean }> {
  const fill = { amount: quick.amount, slippageBps: quick.slippageBps };
  if (route === "curve" && coin.quote.symbol.toLowerCase() === quick.pay) return { action: { side: "buy", coin: tradeCoin, ...fill }, amount: true };
  if (route === "swap") return { action: { side: "buy", coin: tradeCoin, pay: quick.pay, ...fill }, amount: true };
  return { action: { side: "buy", coin: tradeCoin }, amount: false };
}

/** The ring's share of its path, 0–100, and its tier: gold from 90 % (the board's `data-t="4"`). None once graduated. */
export function ringOf(progressBps: number | null, column: AppHomeColumn): Readonly<{ fill: number; gold: boolean }> | null {
  if (column === "graduated") return null;
  const fill = Math.max(0, Math.min(100, (progressBps ?? 0) / 100));
  return { fill, gold: fill >= 90 };
}
