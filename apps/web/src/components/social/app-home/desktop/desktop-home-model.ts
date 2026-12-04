/*
 * The desktop Home's pure rules: its lane filters as the phone's saved choices (one set of filters
 * per lane on every device), the hotkeys a key press runs, the tab order, the portfolio figures the
 * dock and its sheet show, and the header's latest buy.
 */
import { HIDDEN_AMOUNT, MINUS } from "@blast/core/lib/format.ts";
import { APP_HOME_COLUMNS, type AppHomeCoin, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import type { PortfolioCoin } from "@blast/core/modules/social/contracts/portfolio.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import type { SocialTradeCoin } from "@blast/core/web/contracts/trades.ts";
import type { DesktopBuy } from "#web/components/blast-ui/blocks/home/desktop/DesktopHeader.tsx";
import type { ChipField, DesktopLaneFilter } from "#web/components/blast-ui/blocks/home/desktop/DesktopLane.tsx";
import type { DesktopMove, DesktopPortfolioCoin } from "#web/components/blast-ui/blocks/home/desktop/DesktopPortfolio.tsx";
import type { DesktopHomeTab } from "#web/components/blast-ui/blocks/home/desktop/DesktopTabs.tsx";
import type { HomeAction, HomeHotkeys } from "#web/components/blast-ui/blocks/home/desktop/hotkeys.ts";
import { CAP_BOX_CHARS, compactNumber, SCALES } from "#web/components/blast-ui/blocks/home/dollar-text.ts";
import type { PhoneTickerBuy } from "#web/components/blast-ui/blocks/home/phone/PhoneTicker.tsx";
import type { PortfolioSummaryState } from "#web/components/blast-ui/portfolio.ts";

import { homeBuyRoute, tradeCoinOf } from "../../coin-home/home-model";
import { priceText } from "../../coins/coin-model";
import type { Board } from "../app-home-live";
import { capNumber, type LaneChoice, type LiveFigures, type TabFilter } from "../app-home-model";
import { homeCoinView, type HomeCoinView } from "../home-coin-view";
import type { SwapMarket } from "../swap";

/**
 * The lane filters Home cannot apply yet: the Home read carries no dev share, no hour's volume and no
 * top-10 share. They stay out of the popover until it does.
 */
export const UNBACKED_FIELDS: Readonly<Record<AppHomeColumn, readonly ChipField[]>> = {
  new: ["devMax"],
  graduating: ["volume1h", "top10Max"],
  graduated: ["volume1h"],
};

/** The largest whole-billion text a market cap box holds. */
const BOX_MOST_BILLIONS = 10 ** (CAP_BOX_CHARS - 1) - 1;

/**
 * Whole dollars as a box shows them, always within the box's length: short when that reads back
 * exactly (5000 → "5K", 1200000 → "1.2M", 950 → "950"), else the shortest text that does (10004 →
 * "10004", 1000001000 → "1000001K"). A cap no text that fits says exactly shows short (1000001001 →
 * "1B"), past that in whole billions (12345670000000 → "12346B"), up to the most the box holds.
 */
export function capText(value: number): string {
  const short = compactNumber(value);
  const exact = [short, ...[["", 1] as const, ...SCALES].map(([suffix, scale]) => `${value / scale}${suffix}`)]
    .filter((text) => text.length <= CAP_BOX_CHARS && capNumber(text) === value)
    .sort((a, b) => a.length - b.length);
  if (exact[0] !== undefined) return exact[0];
  if (short.length <= CAP_BOX_CHARS) return short;
  return `${Math.min(Math.round(value / 1e9), BOX_MOST_BILLIONS)}B`;
}

function chip(choice: LaneChoice, key: string): number | undefined {
  const raw = choice.rows[key];
  if (raw === undefined) return undefined;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

/** A lane's saved choice as the desktop popover shows it (market caps as text, last trade in minutes). */
export function laneFilterOf(column: AppHomeColumn, choice: LaneChoice): DesktopLaneFilter {
  const mcMin = chip(choice, "mcMin");
  const mcMax = chip(choice, "mcMax");
  const last = chip(choice, "last");
  const filter: Record<string, unknown> = {
    holders: chip(choice, "hold"),
    mcMin: mcMin === undefined ? undefined : capText(mcMin),
    mcMax: mcMax === undefined ? undefined : capText(mcMax),
  };
  if (column === "new") Object.assign(filter, { age: chip(choice, "win"), knownDev: choice.known || undefined });
  if (column === "graduating") filter.progress = chip(choice, "prog");
  if (column === "graduated") filter.lastTrade = last === undefined ? undefined : Math.max(1, Math.round(last / 60));
  return Object.fromEntries(Object.entries(filter).filter(([, value]) => value !== undefined)) as DesktopLaneFilter;
}

/**
 * The desktop popover's filter as the lane's saved choice, in the phone's keys and units, so the
 * phone's lane filter (`phoneFilter`) applies it. Market caps that do not read are left out.
 */
export function laneChoiceOf(column: AppHomeColumn, filter: DesktopLaneFilter): LaneChoice {
  const rows: Record<string, string> = {};
  const put = (key: string, value: number | null | undefined) => {
    if (value !== null && value !== undefined) rows[key] = String(value);
  };
  put("mcMin", capNumber(filter.mcMin));
  put("mcMax", capNumber(filter.mcMax));
  put("hold", filter.holders);
  if (column === "new") put("win", filter.age);
  if (column === "graduating") put("prog", filter.progress);
  if (column === "graduated") put("last", filter.lastTrade === undefined ? undefined : filter.lastTrade * 60);
  return { rows, known: column === "new" && filter.knownDev === true };
}

/**
 * A lane's saved choice after a change in its desktop popover. A market cap box the trader did not
 * edit keeps its saved bound: the box can show it rounded (`capText`), and that text is not written back.
 */
export function nextLaneChoice(column: AppHomeColumn, saved: LaneChoice, next: DesktopLaneFilter): LaneChoice {
  const shown = laneFilterOf(column, saved);
  const chosen = laneChoiceOf(column, next);
  const rows = { ...chosen.rows };
  for (const box of ["mcMin", "mcMax"] as const) {
    const bound = saved.rows[box];
    if (bound !== undefined && next[box] === shown[box]) rows[box] = bound;
  }
  return { ...chosen, rows };
}

/** One range's box after typing; an empty box drops its end. */
export function withRange(filter: TabFilter, id: string, end: "min" | "max", text: string): TabFilter {
  const next = { ...filter.ranges[id] };
  if (text) next[end] = text;
  else delete next[end];
  return { ...filter, ranges: { ...filter.ranges, [id]: next } };
}

/** A row's dollar figure for each range id ("mc", "vol"); null when the read does not know it. */
export type RangeFigures = Readonly<Record<string, string | null>>;

/**
 * Whether a row passes a tab's Filters: Verified keeps verified teams; each range with a readable
 * end keeps rows inside it, and a row whose figure is unknown fails a set range. Ends that do not
 * read ("abc") filter nothing.
 */
export function passesTabFilter(filter: TabFilter, figures: RangeFigures, verified: boolean): boolean {
  if (filter.verified && !verified) return false;
  for (const [id, ends] of Object.entries(filter.ranges)) {
    const min = capNumber(ends.min);
    const max = capNumber(ends.max);
    if (min === null && max === null) continue;
    const raw = figures[id];
    const value = raw == null ? NaN : Number(raw);
    if (!Number.isFinite(value)) return false;
    if ((min !== null && value < min) || (max !== null && value > max)) return false;
  }
  return true;
}

/** "Show more" on a tab: the rows shown first, and how many each press adds (the board's). */
export const SHOW_MORE = {
  launches: { first: 9, step: 4 },
  trending: { first: 12, step: 8 },
  following: { first: 20, step: 5 },
} as const satisfies Readonly<Record<string, Readonly<{ first: number; step: number }>>>;

export function shownRows(tab: keyof typeof SHOW_MORE, presses: number): number {
  return SHOW_MORE[tab].first + presses * SHOW_MORE[tab].step;
}

/** A Trending column the table sorts by, and which way; null keeps the read's order. */
export type TableSort = Readonly<{ key: string; asc: boolean }> | null;

/** A header press: highest first, then lowest first, then the read's order again (the board's). */
export function nextTableSort(now: TableSort, key: string): TableSort {
  if (now?.key !== key) return { key, asc: false };
  return now.asc ? null : { key, asc: true };
}

/** Rows by one figure, unknown figures last either way; ties keep the read's order. */
export function sortByFigure<T>(rows: readonly T[], sort: TableSort, figure: (row: T, key: string) => number | null): readonly T[] {
  if (!sort) return rows;
  const sign = sort.asc ? 1 : -1;
  return rows.toSorted((a, b) => {
    const x = figure(a, sort.key);
    const y = figure(b, sort.key);
    if (x === null || y === null) return x === null ? (y === null ? 0 : 1) : -1;
    return (x - y) * sign;
  });
}

/** What a key press runs on Home. */
export type HotkeyTarget = Readonly<{ kind: "action"; action: HomeAction }> | Readonly<{ kind: "tab"; tab: DesktopHomeTab }>;

export type HotkeyPress = Readonly<{
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  isComposing?: boolean;
  repeat?: boolean;
  defaultPrevented?: boolean;
}>;

/**
 * The action or tab a key press runs, by the visitor's keys; null while typing in a field, with a
 * modifier (Shift only types "?"), on a repeat, or when a dialog or someone else took the press.
 */
export function hotkeyTarget(press: HotkeyPress, keys: HomeHotkeys, typing: boolean): HotkeyTarget | null {
  if (typing || press.metaKey || press.ctrlKey || press.altKey || press.isComposing || press.repeat || press.defaultPrevented) return null;
  if (press.key.length !== 1) return null;
  const key = press.key.toUpperCase();
  const action = (Object.entries(keys.actions) as [HomeAction, string][]).find(([, held]) => held === key)?.[0];
  if (action) return { kind: "action", action };
  const tab = (Object.entries(keys.tabs) as [DesktopHomeTab, string][]).find(([, held]) => held === key)?.[0];
  return tab ? { kind: "tab", tab } : null;
}

/** The order after moving `tab` to `to` (clamped); unknown tabs leave it as it was. */
export function moveTab(order: readonly DesktopHomeTab[], tab: DesktopHomeTab, to: number): readonly DesktopHomeTab[] {
  const from = order.indexOf(tab);
  if (from < 0) return order;
  const rest = order.filter((each) => each !== tab);
  const at = Math.max(0, Math.min(rest.length, to));
  return [...rest.slice(0, at), tab, ...rest.slice(at)];
}

const MONEY = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const WHOLE = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 0 });

/** Dollars as the sheet shows them: whole from $1,000 ("$4,298"), cents under it ("$982.01"). */
export function sheetDollars(usd: number): string {
  const text = (Math.abs(usd) >= 1000 ? WHOLE : MONEY).format(Math.abs(usd));
  return usd < 0 && /[1-9]/.test(text) ? `${MINUS}${text}` : text;
}

/** The dock's total and today's move from the shell's portfolio read; null before it is known. */
export function dockFigures(state: PortfolioSummaryState, hidden: boolean): Readonly<{ total: string; today: DesktopMove | null }> | null {
  if (state.status !== "ready") return null;
  const { summary } = state;
  const total = summary.total_usd ?? summary.known_value_usd ?? null;
  if (total === null) return null;
  if (hidden) return { total: HIDDEN_AMOUNT, today: null };
  const today = summary.today;
  return {
    total: MONEY.format(total),
    today: today === null ? null : {
      amount: MONEY.format(Math.abs(today.usd)),
      dir: moveDir(today.usd),
    },
  };
}

function figure(raw: string | null): number | null {
  return raw === null ? null : Number(raw);
}

function moveDir(usd: number | null): DesktopMove["dir"] {
  if (usd === null || Math.abs(usd) < 0.005) return "flat";
  return usd > 0 ? "up" : "down";
}

/** "+54.3%" from a 1.543 multiple; "0.0%" when flat. */
function gainPct(multiple: number): string {
  const pct = (multiple - 1) * 100;
  const sign = pct > 0 ? "+" : pct < 0 ? "−" : "";
  return `${sign}${Math.abs(pct).toFixed(1)}%`;
}

function coinGain(coin: PortfolioCoin): DesktopPortfolioCoin["gain"] {
  const pnl = figure(coin.pnl_usd);
  const multiple = figure(coin.pnl_multiple);
  if (pnl === null || multiple === null) return null;
  return { amount: sheetDollars(Math.abs(pnl)), dir: moveDir(pnl), pct: gainPct(multiple) };
}

/** One held coin for the sheet. Buying opens the coin (the shell read has no Home row to buy on in one tap). */
export function portfolioCoinOf(coin: PortfolioCoin, hidden: boolean): DesktopPortfolioCoin {
  const name = coin.name ?? coin.symbol;
  const value = figure(coin.value_usd);
  const shownValue = value === null ? "—" : sheetDollars(value);
  return {
    key: coin.coin_type,
    symbol: coin.symbol,
    name,
    logo: coin.icon_url ?? null,
    toneKey: coin.coin_type,
    href: coinPagePath(coin.coin_type),
    value: hidden ? HIDDEN_AMOUNT : shownValue,
    cost: hidden || coin.basis_usd === null ? null : sheetDollars(Number(coin.basis_usd)),
    gain: hidden ? null : coinGain(coin),
    buy: { label: `Buy ${name}` },
  };
}

/** The header's latest-buy pill from the phone ticker's buy (the same trade feed). */
export function desktopBuyOf(buy: PhoneTickerBuy | null): DesktopBuy | null {
  if (!buy) return null;
  const figure = buy.amount >= 100 ? Math.round(buy.amount).toLocaleString("en-US") : String(Math.round(buy.amount * 10) / 10);
  return {
    id: buy.id,
    who: { name: buy.who.name, avatar: buy.who.avatar },
    amount: `${figure} ${buy.pay}`,
    presale: buy.verb === "backed",
    coin: { symbol: buy.coin.symbol, name: buy.coin.name, logo: buy.coin.logo, tone: buy.coin.tone },
    href: buy.coin.href,
    big: buy.big,
  };
}

/**
 * The board's rows, each as Home's coin view (the search panel's coins) and as the Swap dialog's market
 * (its picker's Trending and the bought coin's price line), with the figures the lanes show.
 */
export function boardCoins(board: Board | null, figuresOf: (row: AppHomeCoin) => LiveFigures, nowMs: number): Readonly<{ views: readonly HomeCoinView[]; markets: readonly SwapMarket[] }> {
  const views: HomeCoinView[] = [];
  const markets: SwapMarket[] = [];
  if (!board) return { views, markets };
  for (const column of APP_HOME_COLUMNS) {
    for (const row of board[column]) {
      const view = homeCoinView(row, figuresOf(row), { column, hot: false, nowMs });
      views.push(view);
      const home = row as unknown as HomeCoin;
      const coin: SocialTradeCoin = tradeCoinOf(home, homeBuyRoute(home, nowMs) ?? "swap");
      const price = view.priceUsd === null ? null : Number(view.priceUsd);
      markets.push({ coin, marketCap: view.marketCap, price: price !== null && price > 0 ? priceText(price) : null, change: view.change, verified: view.verified });
    }
  }
  return { views, markets };
}
