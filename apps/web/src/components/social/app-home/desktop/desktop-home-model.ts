/*
 * The desktop Home's pure rules: its lane filters as the phone's saved choices (one set of filters
 * per lane on every device), the hotkeys a key press runs, the tab order, the portfolio figures the
 * header's balance and its drawer show, and the header's latest buy.
 */
import { exactDecimal, exactNumber, exactText, numShortExact } from "@blast/core/lib/exact-amount.ts";
import { atomsValue, HIDDEN_AMOUNT, MINUS } from "@blast/core/lib/format.ts";
import { APP_HOME_COLUMNS, type AppHomeCoin, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_TRENDING_SEED_QUERY } from "@blast/core/modules/social/contracts/home-trending-seed.ts";
import type { PortfolioCoin } from "@blast/core/modules/social/contracts/portfolio.ts";
import { coinMarks, coreCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import type { DesktopBuy } from "#web/components/blast-ui/blocks/home/desktop/DesktopHeader.tsx";
import type { ChipField, DesktopLaneFilter, LaneFilterName } from "#web/components/blast-ui/blocks/home/desktop/DesktopLane.tsx";
import type { HeldFigures } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import type { DesktopMove, DesktopPortfolioCoin } from "#web/components/blast-ui/blocks/home/desktop/DesktopPortfolio.tsx";
import type { DesktopHomeTab } from "#web/components/blast-ui/blocks/home/desktop/DesktopTabs.tsx";
import type { TrendingColumn } from "#web/components/blast-ui/blocks/home/desktop/DesktopTrending.tsx";
import type { OwnColumns } from "#web/components/blast-ui/blocks/home/desktop/table-columns.ts";
import { trendingListOf } from "#web/components/blast-ui/blocks/home/trending-orders.ts";
import type { HomeAction, HomeHotkeys } from "#web/components/blast-ui/blocks/home/desktop/hotkeys.ts";
import { NEVER_BOUGHT, RECEIVED } from "#web/components/blast-ui/blocks/coin/holder-line.ts";
import { capNumber, capText } from "#web/components/blast-ui/blocks/home/dollar-text.ts";
import type { PhoneTickerBuy } from "#web/components/blast-ui/blocks/home/phone/PhoneTicker.tsx";
import { tradeAmount } from "#web/components/blast-ui/blocks/home/phone/trade-amount.ts";
import { boughtUsd, boughtValue, neverBought, notableReceived } from "#web/lib/bought-part.ts";
import { gainOver, readableUsd } from "#web/lib/market-format.ts";
import { PAY_COIN_ICON, quickPayCoin } from "#web/components/blast-ui/coin-brand.ts";
import type { QuickPay } from "#web/components/blast-ui/preset-prefs.ts";
import { portfolioValue, type PortfolioSummary, type PortfolioSummaryState, type WalletCoin } from "#web/components/blast-ui/portfolio.ts";

import type { Board } from "../app-home-live";
import type { LaneChoice, LiveFigures } from "../app-home-model";
import { homeCoinView } from "../home-coin-view";
import type { SwapMarket } from "../swap";
import { searchHomeCoin, type SearchHomeCoin } from "../search/search-panel-model.ts";
import { swapMarketOf } from "../swap/swap-market-model.ts";
import { kfmt } from "../wallet/wallet-model.ts";

/** The lane filters Home cannot apply yet: its read's filter takes no dev share and no top-10 share. They stay out of the popover until it does. */
export const UNBACKED_FIELDS: Readonly<Record<AppHomeColumn, readonly ChipField[]>> = {
  new: ["devMax"],
  graduating: ["top10Max"],
  graduated: [],
};

function chip(choice: LaneChoice, key: string): number | undefined {
  const raw = choice.rows[key];
  if (raw === undefined) return undefined;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

const POPOVER_NAMES: Readonly<Record<string, LaneFilterName>> = {
  win: "age", mc: "marketCap", vol: "volume", liq: "liquidity", hold: "holders", prog: "progress", last: "lastTrade", known: "verified",
};

/** The filters not applied (`useFilteredLaunches`), by their names in the popover. */
export const popoverNames = (keys: ReadonlySet<string>): ReadonlySet<LaneFilterName> => new Set([...keys].flatMap((key) => POPOVER_NAMES[key] ?? []));

/** A lane's saved choice as the desktop popover shows it (market caps as text, last trade in minutes). */
export function laneFilterOf(column: AppHomeColumn, choice: LaneChoice): DesktopLaneFilter {
  const mcMin = chip(choice, "mcMin");
  const mcMax = chip(choice, "mcMax");
  const last = chip(choice, "last");
  const filter: Record<string, unknown> = {
    age: chip(choice, "win"),
    volume: chip(choice, "vol"),
    liquidity: chip(choice, "liq"),
    holders: chip(choice, "hold"),
    mcMin: mcMin === undefined ? undefined : capText(mcMin),
    mcMax: mcMax === undefined ? undefined : capText(mcMax),
  };
  filter.verified = choice.known || undefined;
  if (column === "graduating") filter.progress = chip(choice, "prog");
  if (column === "graduated") filter.lastTrade = last === undefined ? undefined : Math.max(1, Math.round(last / 60));
  return Object.fromEntries(Object.entries(filter).filter(([, value]) => value !== undefined)) as DesktopLaneFilter;
}

/**
 * The desktop popover's filter as the lane's saved choice, in the phone's keys and units, so the
 * same API filter applies on both layouts. Market caps that do not read are left out.
 */
export function laneChoiceOf(column: AppHomeColumn, filter: DesktopLaneFilter): LaneChoice {
  const rows: Record<string, string> = {};
  const put = (key: string, value: number | null | undefined) => {
    if (value !== null && value !== undefined) rows[key] = String(value);
  };
  put("mcMin", capNumber(filter.mcMin));
  put("mcMax", capNumber(filter.mcMax));
  put("vol", filter.volume);
  put("liq", filter.liquidity);
  put("hold", filter.holders);
  put("win", filter.age);
  if (column === "graduating") put("prog", filter.progress);
  if (column === "graduated") put("last", filter.lastTrade === undefined ? undefined : filter.lastTrade * 60);
  return { rows, known: filter.verified === true };
}

/**
 * A lane's saved choice after a change in its desktop popover (`changed` names the fields the trader
 * changed). A market cap box the trader did not change keeps its saved bound: the box can show it
 * rounded (`capText`), and that text is not written back. Every text the box takes reads back exactly,
 * so only a bound saved another way (an older cookie, or past 9999999B) shows rounded; for anything
 * else the kept bound and the text are the same.
 */
export function nextLaneChoice(column: AppHomeColumn, saved: LaneChoice, next: DesktopLaneFilter, changed: readonly (keyof DesktopLaneFilter)[]): LaneChoice {
  const chosen = laneChoiceOf(column, next);
  const rows = { ...chosen.rows };
  for (const box of ["mcMin", "mcMax"] as const) {
    const bound = saved.rows[box];
    if (bound !== undefined && !changed.includes(box)) rows[box] = bound;
  }
  return { ...chosen, rows };
}

/** A tab's list: the rows shown first, and how many each growth adds (the board's). */
export const SHOW_MORE = {
  launches: { first: 9, step: 4 },
  trending: { first: HOME_TRENDING_SEED_QUERY.limit, step: 10 },
} as const satisfies Readonly<Record<string, Readonly<{ first: number; step: number }>>>;

export function shownRows(tab: keyof typeof SHOW_MORE, presses: number): number {
  return SHOW_MORE[tab].first + presses * SHOW_MORE[tab].step;
}

/** The daily default mixes gain and volume, so it has no single sorted column. */
export const HEADER_SORTS = {
  c1: "gainers", vol: "volume", mc: "marketCap", hold: "mostHeld", tx: "tx", net: "net", top10: "top10", dev: "dev",
} as const satisfies Partial<Record<TrendingColumn, string>>;
export type HeaderSortColumn = keyof typeof HEADER_SORTS;

/** The header the chosen sort shows on, highest first; null for a chip-only sort (Newest). */
export function headerOfSort(sort: string): HeaderSortColumn | null {
  return (Object.keys(HEADER_SORTS) as HeaderSortColumn[]).find((key) => HEADER_SORTS[key] === sort) ?? null;
}

/**
 * A List header press, as the two stored choices. The change and Holders headers open their list (Movers, Most
 * holders), and Market cap picks Trending's own Sort: each clears a header's own sort, and a second press goes back
 * to Trending. Every other header, and Market cap inside a ranked list, sorts the coins the list already holds and
 * leaves the choice under it as it was; a second press clears it.
 */
export function headerPress(sort: string, headerSort: string | null, key: HeaderSortColumn): Readonly<{ sort?: string; headerSort: string | null }> {
  const target = HEADER_SORTS[key];
  if (trendingListOf(target) !== "trending" || (target === "marketCap" && trendingListOf(sort) === "trending")) {
    return { sort: headerSort === null && target === sort ? "trending" : target, headerSort: null };
  }
  return { headerSort: headerSort === target ? null : target };
}

/** The table's new columns. Without the one a header sorts it by, it goes back to the list's own order. */
export function tableChange(table: OwnColumns | null, headerSort: string | null): Readonly<{ table: OwnColumns | null; headerSort: string | null }> {
  const sorted = headerSort === null ? null : headerOfSort(headerSort);
  return { table, headerSort: table?.some(({ id, on }) => id === sorted && !on) ? null : headerSort };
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
const PERCENT = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

/** Dollars as the sheet shows them: whole from $1,000 ("$4,298"), cents under it ("$982.01"). */
export function sheetDollars(usd: number): string {
  const text = (Math.abs(usd) >= 1000 ? WHOLE : MONEY).format(Math.abs(usd));
  return usd < 0 && /[1-9]/.test(text) ? `${MINUS}${text}` : text;
}

/** The rolling 24-hour move, shown the same in the desktop header and the phone wallet. */
export function portfolioMove(pct: number | null): DesktopMove | null {
  if (pct === null || !Number.isFinite(pct)) return null;
  const rounded = Math.round(Math.abs(pct) * 100) / 100;
  const amount = PERCENT.format(rounded);
  return { amount: `${amount}%`, dir: rounded === 0 ? "flat" : pct > 0 ? "up" : "down" };
}

export function balanceDollars(total: number): string {
  return total > 0 && total < 0.005 ? "<$0.01" : MONEY.format(total);
}

/** What the total has to say about itself: a part without a price, or a refresh that failed. */
function totalMarks({ unpriced_assets: unpriced, outdated }: PortfolioSummary): Readonly<{ hasUnpricedAssets?: true; outdated?: true }> {
  return { ...(unpriced && { hasUnpricedAssets: true }), ...(outdated && { outdated }) };
}

/** The header balance's total and 24-hour move from the shell's portfolio read. */
export function balanceFigures(state: PortfolioSummaryState, hidden: boolean): Readonly<{ total: string | null; hasUnpricedAssets?: boolean; outdated?: boolean; today: DesktopMove | null; todayUsd: string | null; empty: boolean }> | null {
  if (state.status !== "ready") return null;
  const { summary } = state;
  const marks = totalMarks(summary);
  // An older total has no move of today.
  const today = summary.outdated ? null : summary.today;
  const move = portfolioMove(today?.pct ?? null);
  // Every line the figures had keeps its place, so nothing moves under the eye that hides them.
  if (hidden) return { total: HIDDEN_AMOUNT, ...marks, today: move && { amount: HIDDEN_AMOUNT, dir: "flat" }, todayUsd: null, empty: false };
  const total = portfolioValue(summary);
  if (total === null && !summary.unpriced_assets) return null;
  const usd = today?.usd ?? null;
  // A move too small to show in percent still has a direction when its dollars show a cent or more.
  const shownUsd = usd !== null && Number.isFinite(usd) && Math.abs(usd) >= 0.005 ? usd : null;
  return {
    total: total === null ? null : balanceDollars(total),
    ...marks,
    today: move?.dir === "flat" && shownUsd !== null ? { ...move, dir: shownUsd > 0 ? "up" : "down" } : move,
    todayUsd: usd === null || !Number.isFinite(usd) ? null : MONEY.format(Math.abs(usd)),
    // A confirmed empty portfolio still opens the drawer.
    empty: summary.total_usd === 0 && !summary.unpriced_assets,
  };
}

function figure(raw: string | null): number | null {
  return raw === null ? null : Number(raw);
}

const ONE = exactDecimal("1")!;

/** No cost is inferred for incomplete positions. Keep the unrounded amount for live marks. */
export function knownCost(coin: PortfolioCoin): number | null {
  if (!coin.basis_complete || coin.basis_usd === null) return null;
  const exact = exactDecimal(coin.basis_usd_exact);
  if (exact) return exact.n ? Number(coin.basis_usd_exact) : null;
  const paid = Number(coin.basis_usd);
  return paid > 0 || coin.pnl_multiple !== null ? paid : null;
}

/** A server multiple proves a direction and percentage but its difference from one is not dollars. */
function coinOver(coin: PortfolioCoin) {
  const cost = exactDecimal(coin.basis_usd_exact);
  const mark = exactDecimal(coin.value_usd_exact);
  const value = mark ?? exactDecimal(coin.value_usd);
  const gain = cost && value && gainOver(boughtValue(coin, value), cost);
  if (gain) return { dir: gain.dir, pct: gain.pct, dollars: mark && Number(exactText(gain.move)) };
  const multiple = exactDecimal(coin.pnl_multiple);
  const relative = multiple && gainOver(multiple, ONE);
  return relative && { dir: relative.dir, pct: relative.pct, dollars: null };
}

/** The gain in dollars: the read's, else the bought part's value over the cost as shown. Null when either is unknown. */
function gainDollars(coin: PortfolioCoin, cost: number): number | null {
  const value = boughtUsd(coin);
  const pnl = figure(coin.pnl_usd) ?? (value === null ? null : Number(value) - cost);
  return pnl !== null && Number.isFinite(pnl) ? pnl : null;
}

/** The API rounds dollars and multiples independently. Either can preserve the direction. */
function gainDirection(over: ReturnType<typeof coinOver>, pnl: number): DesktopMove["dir"] {
  if (over && over.dir !== "flat") return over.dir;
  if (pnl === 0) return "flat";
  return pnl > 0 ? "up" : "down";
}

export function coinGain(coin: PortfolioCoin): DesktopPortfolioCoin["gain"] {
  const cost = knownCost(coin);
  if (cost === null || coin.value_usd === null) return null;
  // A rounded dollar delta may disagree with the sign or size of the exact return.
  const over = coinOver(coin);
  if (over?.dollars != null) {
    return { dir: over.dir, pct: over.pct, amount: gainValue(over.dollars) };
  }
  const pnl = gainDollars(coin, cost);
  if (pnl === null) return null;
  // Dollars rounded to nothing prove no direction without a percent.
  if (!over && pnl === 0) return null;
  const dir = gainDirection(over, pnl);
  const amount = pnl === 0 && dir !== "flat" ? "<$0.01" : gainValue(Math.abs(pnl));
  if (!over) return { amount, dir };
  return { amount, dir, pct: dir === over.dir ? over.pct : `${dir === "up" ? "+" : MINUS}<0.1%` };
}

/**
 * Why a row has no gain, in one line. The Gain cell shows a dash and says this, because a blank
 * cell leaves you wondering whether the coin is flat or the figure is missing. A coin with no price
 * cannot be compared with anything; a cost comes from the chain's activity log, which the read
 * walks per coin, so it can arrive after the value does.
 */
function gainNote(coin: PortfolioCoin): string {
  if (neverBought(coin)) return `${NEVER_BOUGHT}, so there is no gain to measure.`;
  if (coin.basis_usd === null) {
    return coin.basis_unavailable_reason === "missing_trade_classification"
      ? "Some past transactions couldn’t be identified as trades, so gain isn’t available."
      : "What you paid for this isn’t known yet, so there is no gain.";
  }
  if (coin.basis_complete !== true) return "Part of what you paid for this isn’t known yet, so there is no gain.";
  if (Number(coin.basis_usd) === 0) return "You paid nothing for this, so there is no gain to measure.";
  return "There is no gain to show for this coin yet.";
}

/** A figure read beside others is short from $10K: "$84.2K", "$1.12M". */
function shortValue(usd: number): string | null {
  const exact = usd >= 10_000 ? exactNumber(usd) : null;
  return exact && "$" + numShortExact(exact);
}

/** What a portfolio is worth, as one of several facts on a card. */
export function worthDollars(total: number): string {
  return shortValue(total) ?? balanceDollars(total);
}

const gainValue = (usd: number) => shortValue(usd) ?? sheetValue(usd);

/** A holding's dollars as the sheet shows them; under half a cent reads <$0.01, never $0.00. */
function sheetValue(usd: number): string {
  return usd >= 0.01 && usd < 1 ? readableUsd(String(usd)) : usd > 0 && usd < 0.005 ? "<$0.01" : sheetDollars(usd);
}

/** A holding's dollars, taking the served exact value when the rounded one is a sub-cent zero. */
export function holdingUsd(coin: PortfolioCoin): number | null {
  return coin.value_usd === null ? null : Number(coin.value_usd_exact ?? coin.value_usd);
}

/**
 * A balance in whole coins, as every list that shows one does: the board's compact amount
 * ("6.03M", "140.1", "0.60677"). The drawer used to round it to two places while Withdraw used the
 * board's format, so one holding read two ways on two screens (Jose, 2026-12-11).
 */
export const coinUnits = kfmt;

/** How much of a coin you hold ("1.2M JOEY"), or the size of a part of it; null without its decimals. */
function heldAmount(coin: PortfolioCoin, atoms = coin.balance): string | null {
  const units = atomsValue(atoms, coin.decimals ?? null);
  return units === null ? null : `${coinUnits(units)} ${coin.symbol}`;
}

/** What a Gain cell shows in place of a gain: the hidden mark, a word for coins somebody sent, or nothing with the reason there is none. */
function gainMissingOf(coin: PortfolioCoin, hidden: boolean): DesktopPortfolioCoin["gainMissing"] {
  if (hidden) return { text: HIDDEN_AMOUNT };
  return neverBought(coin) ? { text: RECEIVED, note: gainNote(coin) } : { note: gainNote(coin) };
}

/** Both portfolio layouts open the holding by type, even if another coin uses the same ticker. */
export function holdingIdentity(coin: PortfolioCoin) {
  return {
    key: coin.coin_type,
    symbol: coin.symbol,
    name: coin.name ?? coin.symbol,
    logo: coin.icon_url ?? null,
    toneKey: coin.coin_type,
    ...coinMarks(coin.coin_type, coin.verified_team),
    presaleId: coin.presale_id,
    href: coinPagePath(coin.coin_type),
  };
}

/** One held coin for the sheet. Buying opens the coin (the shell read has no Home row to buy on in one tap). */
export function portfolioCoinOf(coin: PortfolioCoin, hidden: boolean): DesktopPortfolioCoin {
  const identity = holdingIdentity(coin);
  const value = holdingUsd(coin);
  const gain = hidden || value === null ? null : coinGain(coin);
  const basis = knownCost(coin);
  const cost = basis === null ? null : basis === 0 ? "<$0.01" : sheetValue(basis);
  const received = notableReceived(coin);
  return {
    ...identity,
    value: hidden ? HIDDEN_AMOUNT : value === null ? "" : sheetValue(value),
    cost: hidden ? null : cost,
    amount: hidden ? null : heldAmount(coin),
    received: hidden || received === null ? null : heldAmount(coin, received.toString()),
    gain,
    ...(gain || (!hidden && value === null && !neverBought(coin)) ? {} : { gainMissing: gainMissingOf(coin, hidden) }),
    buy: { label: `Buy ${identity.name}` },
  };
}

/** The viewer's own figures on a coin's row in their positions, and what orders the rows; `usd` is null while nobody can say. */
export type Held = HeldFigures & Readonly<{ usd: number | null }>;

/** A coin the wallet read does not list (any more): its row shows neither figure, never the market's in their place. */
const UNKNOWN: Held = { usd: null, worth: "", gain: null };

const SIGN = { up: "+", down: MINUS, flat: "" } as const;

/** `expired`: its price is too old to show. What it was worth still orders the row, so no row moves for that alone. */
export function heldFigures(coin: PortfolioCoin | null, hidden: boolean, expired = false): Held {
  const usd = coin && holdingUsd(coin);
  if (coin === null || usd === null) return UNKNOWN;
  if (expired) return { ...UNKNOWN, usd };
  if (hidden) return { usd, worth: HIDDEN_AMOUNT, gain: null };
  const gain = coinGain(coin);
  return { usd, worth: gainValue(usd), gain: gain && { dir: gain.dir, text: `${SIGN[gain.dir]}${gain.amount}` } };
}

/** Cash uses the same coin type for the page, the wallet return and Swap. */
export function cashIdentity(pay: QuickPay) {
  const { coinType, symbol } = quickPayCoin(pay);
  return {
    key: coinType,
    symbol,
    name: coreCoin(coinType)?.name ?? symbol,
    logo: PAY_COIN_ICON[symbol],
    href: coinPagePath(coinType),
  };
}

/** Cash has a balance and a Swap action, but no gain or quick buy. */
export function cashCoinOf(pay: QuickPay, wallet: WalletCoin, hidden: boolean): DesktopPortfolioCoin {
  const identity = cashIdentity(pay);
  return {
    ...identity,
    toneKey: identity.key,
    value: hidden ? HIDDEN_AMOUNT : wallet.usd === null ? "" : sheetValue(wallet.usd),
    amount: hidden ? null : `${coinUnits(wallet.units)} ${identity.symbol}`,
    gain: null,
    ...(hidden || wallet.usd !== null ? { gainMissing: hidden ? { text: HIDDEN_AMOUNT } : { note: "Cash in your wallet, so there is no gain to measure." } } : {}),
  };
}

/** What a trade paid, as the header's pill says it. */
export const desktopPaid = (paid: Pick<PhoneTickerBuy, "amount" | "pay" | "worth">): Pick<DesktopBuy, "amount"> => ({ amount: tradeAmount(paid, "standard") ?? "" });

/** The header's latest-buy pill from the phone ticker's buy (the same trade feed). */
export function desktopBuyOf(buy: PhoneTickerBuy | null): DesktopBuy | null {
  if (!buy) return null;
  return {
    id: buy.id,
    ...(buy.trade && { trade: buy.trade }),
    expiresAt: buy.expiresAt,
    who: { name: buy.who.name, avatar: buy.who.avatar, ...(buy.who.tone && { tone: buy.who.tone }) },
    ...desktopPaid(buy),
    presale: buy.verb === "backed",
    ...(buy.verb === "sold" && { sell: true }),
    ...(buy.details && { details: buy.details }),
    ...(buy.fee && { fee: buy.fee }),
    ...(buy.verb === "sold" && buy.sellReturn && { sellReturn: buy.sellReturn }),
    coin: { symbol: buy.coin.symbol, name: buy.coin.name, logo: buy.coin.logo, tone: buy.coin.tone, toneKey: buy.coin.toneKey, kind: buy.coin.kind },
    href: buy.coin.href,
    big: buy.big,
  };
}

/**
 * The board's rows, each as Home's coin view (the search panel's coins) and as the Swap dialog's market
 * (its picker's Trending and the bought coin's price line), with the figures the lanes show.
 */
export function boardCoins(board: Board | null, figuresOf: (row: AppHomeCoin) => LiveFigures, nowMs: number): Readonly<{ views: readonly SearchHomeCoin[]; markets: readonly SwapMarket[] }> {
  const views: SearchHomeCoin[] = [];
  const markets: SwapMarket[] = [];
  if (!board) return { views, markets };
  for (const column of APP_HOME_COLUMNS) {
    for (const row of board[column]) {
      const view = homeCoinView(row, figuresOf(row), { column, hot: false, nowMs });
      views.push(searchHomeCoin(view, row, nowMs));
      const market = swapMarketOf(row as unknown as HomeCoin, view, column, nowMs);
      if (market !== null) markets.push(market);
    }
  }
  return { views, markets };
}
