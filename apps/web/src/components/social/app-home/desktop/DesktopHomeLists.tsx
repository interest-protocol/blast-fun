"use client";

import { PaidPlaces, PaidTrending } from "#web/components/blast-ui/blocks/home/PaidMark.tsx";

/*
 * The desktop Home's lists: Launches (the three live lanes, or one lane's cards) and Trending (with
 * the lists inside it). Each reads what the phone's tab reads; only the layout is the desktop board's.
 */
import clsx from "clsx";
import { createContext, memo, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react";

import { APP_HOME_COLUMNS, type AppHomeCoin, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_PAGE_MAX } from "@blast/core/modules/social/contracts/home.ts";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { SkeletonRows } from "#web/components/blast-ui/kit/KitSkeleton.tsx";
import { RankMotion } from "#web/components/blast-ui/blocks/home/RankMotion.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { TrendingBar, type TrendingBarProps } from "#web/components/blast-ui/blocks/home/TrendingBar.tsx";
import type { RankedListKey } from "#web/components/blast-ui/blocks/home/trending-orders.ts";
import type { DesktopCoin, HeldFigures, Standouts, TradePop } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import { DesktopCoinCard, DesktopCoinGrid } from "#web/components/blast-ui/blocks/home/desktop/DesktopCoinCard.tsx";
import { PreviewRisk } from "./PreviewRisk.tsx";
import { DesktopCoinRow } from "#web/components/blast-ui/blocks/home/desktop/DesktopCoinRow.tsx";
import { FiltersOn } from "#web/components/blast-ui/blocks/home/FiltersOn.tsx";
import { DesktopLane, LaneFiltersPopover, type ColumnPick } from "#web/components/blast-ui/blocks/home/desktop/DesktopLane.tsx";
import { ColumnParts, ColumnPartsPopover, type ColumnPartsProps } from "#web/components/blast-ui/blocks/home/desktop/ColumnParts.tsx";
import { HomeEmpty } from "#web/components/blast-ui/blocks/home/BlastGirlDance.tsx";
import { COLUMN_WORD, hasLayouts, hasParts, isStage, NO_PARTS, type ColumnList, type LaunchColumn } from "#web/components/blast-ui/blocks/home/launch-columns.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { DesktopTrending, type DesktopTrendingRow, type TrendingColumn } from "#web/components/blast-ui/blocks/home/desktop/DesktopTrending.tsx";
import { TableColumns } from "#web/components/blast-ui/blocks/home/desktop/TableColumns.tsx";
import { shownColumns } from "#web/components/blast-ui/blocks/home/desktop/table-columns.ts";
import { trendingShape, type TrendingWait } from "#web/components/blast-ui/blocks/home/desktop/trending-shape.ts";
import type { QuickSellControl } from "#web/components/blast-ui/blocks/home/portfolio/PortfolioSell.tsx";
import type { DesktopView } from "#web/components/blast-ui/blocks/home/desktop/DesktopTabs.tsx";
import { HeldNews } from "#web/components/blast-ui/blocks/home/HeldNews.tsx";
import { useRankHold, type RankRead } from "#web/components/blast-ui/blocks/home/use-rank-hold.ts";
import { coinBrand } from "#web/components/blast-ui/coin-brand.ts";

import type { BuyModeCoin } from "#web/components/blast-ui/blocks/home/desktop/buy-mode.ts";
import { BuyModeFace } from "#web/components/blast-ui/blocks/home/desktop/BuyMode.tsx";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { buyModeCoin } from "../buy-mode/buy-mode-coin.ts";
import { homeCoinHref, homeCoinKey } from "../../coin-home/home-model";
import { byOwnWorth, followedOrder, followingColumn } from "../app-home-following";
import { statKey, type Trail } from "../app-home-live";
import { useTrendingFreshness } from "../use-home-freshness.ts";
import { canRetryLaunches, HomeRetry, LaunchesFilterFailure } from "../HomeRetry.tsx";
import { initialListContent, useListContent } from "#web/components/blast-ui/list-restoration.ts";
import { useEndReached } from "#web/lib/use-end-reached.ts";
import { ListEnd, type ListEndProps } from "../ListEnd.tsx";
import { followingWindow, LANE_WORD, LAUNCHES_WINDOW, NO_CHOICE, type LiveFigures, type QuickPay, type TabFilter, type TrendingWindow } from "../app-home-model";
import { homeCoinView, rankedHomeCoinView, rankedHomeColumn, laneStandouts, listStandouts, ownFigures, sameWrittenRow, SPOKEN_WINDOW } from "../home-coin-view";
import { rankedListOf, rowBuy, shownTrendingSort, trendingRows, viewSort, type RowBuy } from "../phone-home-model";
import { usePaidLanes, usePaidMarks } from "../use-paid-lanes";
import { usePersonalLanes } from "../use-personal-lanes";
import { hasCurrentHomeLane, useLaneHold, useVisibleArrivals, type HomeTradeHistory, type useHomeBoard } from "../use-home-board";
import { useCoinBuy, useQuickBuyState, type HomeController } from "../use-home-controller";
import { HEADER_SORTS, headerOfSort, laneFilterOf, nextLaneChoice, headerPress, popoverNames, shownRows, tableChange, UNBACKED_FIELDS, type HeaderSortColumn } from "./desktop-home-model";
import { followedFigure, OTHER_WINDOW, rankFigure, rankedTrendingRow, trendingRow, windowMove } from "./trending-rows";
import { useTrendingPage, type TrendingCoin } from "../use-trending-page.ts";
import { quickBuyPill, type HomeBuyPress } from "../use-quick-buy";
import { useRowFigures } from "../use-home-rows";
import { PersonalListEmpty, PersonalListFailed, PersonalListNotice, UnlistedCoins } from "../PersonalList";
import { useSignedOut } from "../use-following-rows";
import { usePersonalRows, type Holdings, type OwnFilters } from "../use-personal-rows";
import { rankedBy, useRankedList, type ListRead } from "../use-ranked-list";
import type { Portfolio } from "../portfolio/use-portfolio";
import { FollowingEmpty, LaunchEmpty, TrendingEmpty } from "../FollowingEmpty";
import type { LaunchSelection } from "../LaunchFilters";
import { useFilteredLaunches, useFilteredRead } from "../use-filtered-launches";
import { LiveColumn } from "./LiveColumn.tsx";
import { useFollowingColumn, usePositionsColumn } from "./use-column-list.ts";
import { laneFiltersOn, passesTrendingFilter } from "../tab-filters";
import styles from "./DesktopHome.module.css";

/** A tab's Filters and how many times it has grown, which DesktopHome keeps per tab. */
export type TabListing = Readonly<{ filter: TabFilter; presses: number; onMore: () => void }>;

/** What every list needs to draw a coin and buy it: one tap, or the buy dialog (`dialog`, Shift on the ⚡). */
export type DesktopListContext = Readonly<{
  home: HomeController;
  nowMs: number;
  trading: boolean;
  balances: Readonly<Record<QuickPay, string>> | null;
  tap: HomeBuyPress;
  quickSell: (source: string | AppHomeCoin) => QuickSellControl;
  /** The wallet that trades while Buy mode is on; null while it is off. */
  buyMode: string | null;
  /** The bar's amount is being typed and is no amount yet: Buy mode buys nothing, never the amount before it. */
  blank?: boolean;
}>;

/** What one coin needs of Home's choices: a new tab or filter is no news to it. */
type CoinHome = Pick<HomeController, "quick" | "quickBuys">;

type CoinContext = DesktopListContext & Readonly<{
  column: AppHomeColumn;
  figures: LiveFigures;
  hot?: boolean;
  trail?: Trail;
  pop?: TradePop | null;
  inactive?: boolean;
  pinned?: boolean;
  observe?: Board["observe"];
  standout?: Standouts;
  /** The viewer's own figures, in a list of their positions. */
  held?: HeldFigures;
  /** Drawn in its Launches lane, where a Graduating card shows its bonding curve (Trending's cards never do). */
  inLane?: boolean;
  /** The reader took quick buy out of this column: its rows only open the coin. */
  noBuy?: boolean;
}>;

function sellable(buy: RowBuy | null): boolean {
  return buy?.route === "curve" || buy?.route === "swap";
}

/** One coin as a desktop row or card, from the read and its live figures. */
function coinNode(row: AppHomeCoin, view: DesktopView, { home: { quick, quickBuys }, quickSell, ...context }: CoinContext): ReactNode {
  return <DesktopBuyCoin key={homeCoinKey(row)} {...context} home={{ quick, quickBuys }} quickSell={quickSell(row)} row={row} view={view} />;
}

type BuyCoinProps = Omit<CoinContext, "home" | "quickSell"> & Readonly<{ home: CoinHome; quickSell: QuickSellControl; row: AppHomeCoin; view: DesktopView }>;

/** The list's rows as last read. A kept row holds older data, and its open preview weighs readings by their dates. */
const NewestRows = createContext<Readonly<{ rows: readonly AppHomeCoin[]; figuresOf: (row: AppHomeCoin) => LiveFigures }> | null>(null);

function RowRisk({ coin, row, figures }: Readonly<{ coin: DesktopCoin; row: AppHomeCoin; figures: LiveFigures }>) {
  const newest = useContext(NewestRows);
  const read = newest?.rows.find((one) => homeCoinKey(one) === coin.key);
  const live = newest && read ? newest.figuresOf(read) : figures;
  return <PreviewRisk key={coin.address} coin={coin} row={read ?? row} health={live.health} live={live} />;
}

/** The row's own ⚡ stands for its Buy mode too: the same route and coin, with other amounts. */
function rowWithBuy(props: BuyCoinProps) {
  return { ...props, hot: props.hot ?? false, buy: rowBuy(props.row, props.home.quick, props.nowMs, props.trading, props.balances) };
}

const DesktopBuyCoin = memo(function DesktopBuyCoin({ row, view, home, nowMs, trading, balances, tap, quickSell, buyMode, blank, column, figures, hot = false, trail, pop = null, inactive = false, pinned, observe, standout, held, inLane = false, noBuy = false }: BuyCoinProps): ReactNode {
  const { busy } = useCoinBuy(home.quickBuys, homeCoinKey(row));
  const coin: DesktopCoin = homeCoinView(row, figures, { column, hot, nowMs, trail, standout, held });
  const buy = rowBuy(row, home.quick, nowMs, trading, balances);
  const sell = !noBuy && sellable(buy) ? quickSell : undefined;
  const shared = {
    busy,
    coin,
    quickBuy: noBuy ? null : quickBuyPill(buy),
    // A held place is inert but keeps its look, as on the phone.
    quickSell: inactive && sell ? { ...sell, onSell: () => {} } : sell,
    onQuickBuy: (picked: DesktopCoin, dialog: boolean) => { if (buy && !inactive) tap(buy, picked, dialog); },
    // A column without quick buy trades nothing, by Buy mode either.
    buyMode: noBuy ? undefined : buyModeOf({ home, nowMs, trading, balances, quickSell: () => quickSell, buyMode, blank }, { inactive, key: coin.key, coinType: coin.address, symbol: coin.symbol, logo: coin.logo, href: coin.href, row, buying: busy, tap: (picked) => tap(picked, { ...coin, again: true }, false) }),
  };
  return view === "grid"
    ? <DesktopCoinCard inactive={inactive} pinned={pinned} key={coin.key} pop={pop}
      watch={(inLane || observe) && !inactive ? { key: statKey(row.coin_type), ref: observe, lane: inLane ? column : undefined } : undefined} {...shared} />
    : <DesktopCoinRow key={coin.key} lane={column} pop={pop} {...shared}
      holderRisk={<RowRisk coin={coin} row={row} figures={figures} />} />;
}, (before, after) => sameWrittenRow(rowWithBuy(before), rowWithBuy(after)));

type BuyModeRow = Pick<Parameters<typeof buyModeCoin>[0], "key" | "coinType" | "symbol" | "logo" | "href" | "row" | "buying" | "tap"> & Readonly<{ inactive?: boolean }>;

/** What a press on this coin does while Buy mode is on. A held place whose coin left keeps its face, which trades nothing. */
function buyModeOf({ buyMode, blank, home, nowMs, trading, balances, quickSell }: Omit<DesktopListContext, "home" | "tap"> & Readonly<{ home: CoinHome }>, { inactive, row, ...coin }: BuyModeRow): BuyModeCoin | undefined {
  if (buyMode === null) return undefined;
  const quick = blank ? { ...home.quick, amount: "" } : home.quick;
  // What the wallet holds is asked for every coin, one that cannot be traded yet too: it is gray like the others.
  return buyModeCoin({ ...coin, row: inactive ? null : row, sell: quickSell(row ?? coin.coinType), wallet: buyMode, quick, nowMs, trading, balances });
}

/** A coin the list can show but not trade: in Buy mode it says so instead of opening. */
function shownOnly(context: DesktopListContext, { key, address, symbol, logo, href }: DesktopCoin): BuyModeCoin | undefined {
  return buyModeOf(context, { key, coinType: address, symbol, logo, href, row: null, buying: false, tap: () => {} });
}

/** One coin's Buy mode, for a card with no buy button of its own: the Top 10. */
export function CoinTrade({ ctx, row, inactive }: Readonly<{ ctx: DesktopListContext; row: AppHomeCoin; inactive: boolean }>) {
  const coin = { key: homeCoinKey(row), symbol: row.symbol, href: homeCoinHref(row) ?? coinPagePath(row.coin_type) };
  const { busy } = useCoinBuy(ctx.home.quickBuys, coin.key);
  return <BuyModeFace coin={buyModeOf(ctx, { ...coin, coinType: row.coin_type, logo: coinBrand(row.coin_type)?.src ?? row.icon_url, inactive, row, buying: busy, tap: (picked) => ctx.tap(picked, { ...coin, again: true }, false) })} />;
}

type Board = ReturnType<typeof useHomeBoard>;

function gridState(hasCards: boolean, current: boolean, failed: boolean): "rows" | "empty" | "failed" | "loading" {
  if (hasCards) return "rows";
  if (current && !failed) return "empty";
  return failed ? "failed" : "loading";
}

/**
 * Picking a lane from the pinned switch starts it at the top, even when the previous lane
 * was long enough to scroll.
 */
function pickPinnedLane(panel: HTMLElement | null, pick: () => void) {
  pick();
  const bar = panel?.firstElementChild;
  if (!panel || !bar) return;
  // Unpinned, the switch sits at the panel's top; pinned, the panel has scrolled up past it.
  if (bar.getBoundingClientRect().top - panel.getBoundingClientRect().top < 1) return;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  panel.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
}

/**
 * Keeps a keyboard-focused coin control clear of the pinned bars. The controls'
 * `scroll-margin` covers a control the browser scrolls in from off screen; a browser may not scroll one
 * that is already inside the viewport but under the pinned bars (Firefox and Safari may skip the margin
 * there), so this corrects the scroll after theirs. It measures the focused control itself and scrolls
 * only enough to clear the bars, with up to 16px of room that never pushes the control off the bottom.
 * Pointer focus is left alone: what was pressed is already in sight.
 */
function revealBelowPinnedBar(panel: HTMLElement, target: EventTarget) {
  const focused = target instanceof Element && target.matches(":focus-visible") && target.closest(".gc, [data-list-row]") ? target : null;
  const bar = focused?.closest(".lane-col")?.querySelector(".lane-hd") ?? panel.firstElementChild;
  if (!focused || !bar) return;
  requestAnimationFrame(() => {
    const box = focused.getBoundingClientRect();
    const hidden = bar.getBoundingClientRect().bottom - box.top;
    // A control under the bars only; nothing for a sub-pixel overlap or a control that is off screen or detached.
    if (hidden <= 1 || box.bottom <= 0) return;
    const room = Math.min(16, Math.max(0, window.innerHeight - box.bottom - hidden));
    // From four columns on, each scrolls by itself (`data-scrolls`).
    const column = focused.closest<HTMLElement>("[data-scrolls]");
    (column && getComputedStyle(column).overflowY === "auto" ? column : window).scrollBy({ top: -(hidden + room), behavior: "instant" });
  });
}

// Two 72px rows of local data are enough lead time without mounting a second batch on entry.
const LANE_LOOKAHEAD_PX = 144;

// Launches reveals rows already in memory. A loading ring would jump down the page on each reveal.
function LaunchesEnd({ more, onMore, shown, marginPx }: Pick<ListEndProps, "more" | "onMore" | "shown" | "marginPx">) {
  const end = useEndReached(more ? onMore : null, shown, marginPx);
  return more ? <div aria-hidden="true" className={styles.launchesEnd} ref={end} /> : null;
}

/** The grid's Filters, in the tabs row: the open lane's own, as its title opens them in the list. */
export function GridFilters({ home, open, onOpenChange }: Readonly<{ home: HomeController; open: boolean; onOpenChange: (open: boolean) => void }>) {
  const { choices, lane } = home;
  const { notApplied } = useFilteredRead(choices);
  return <LaneFiltersPopover filter={laneFilterOf(lane, home.choice(lane))} hidden={UNBACKED_FIELDS[lane]} lane={lane} notApplied={popoverNames(notApplied(lane))}
    onFilterChange={(next, changed) => home.setChoice(lane, nextLaneChoice(lane, home.choice(lane), next, changed))}
    onOpenChange={onOpenChange} open={open} place="tabs" />;
}

/** Show a wallet or Following result once, keeping the filters for each stage accessible. A list among the columns has its own. */
function showSharedEmpty(columns: readonly LaunchColumn[], personal: LaunchSelection, filtered: ReturnType<typeof useFilteredLaunches>, visible: (column: AppHomeColumn) => readonly AppHomeCoin[]) {
  if (!personal.reason || personal.waiting) return false;
  return columns.every(column => {
    if (!isStage(column)) return false;
    const status = filtered.status(column);
    return status.current && !status.failed && visible(column).length === 0;
  });
}

function LaneEmpty({ column, home, personal, shared, status }: Readonly<{
  shared?: boolean;
  column: AppHomeColumn;
  home: HomeController;
  personal: LaunchSelection;
  status: ReturnType<ReturnType<typeof useFilteredLaunches>["status"]>;
}>) {
  if (shared) return null;
  if (status.failed) return <EmptyState compact role="alert" title={status.active ? "Filters did not load" : "Home did not load"} />;
  return <LaunchEmpty column={column} filtered={status.active} home={home} personal={personal} />;
}

/** The board's coins name their X, site and Telegram. The public lists leave them out. */
function useBoardLinks(board: Board["board"]) {
  return useMemo(() => new Map(
    board ? APP_HOME_COLUMNS.flatMap((column) => board[column].map((row) => [statKey(row.coin_type), row.links] as const)) : [],
  ), [board]);
}

const NONE_PAID: ReadonlySet<string> = new Set();

type ListLaneProps = Readonly<{
  ctx: DesktopListContext;
  pick: ColumnPick;
  /** The Positions and Following switches over the board, which narrow these lists too. */
  selection: LaunchSelection;
  /** What the lists read from: the board on screen, and whether live feeds may open. */
  feed: Readonly<{ nowMs: number; tradeHistory: HomeTradeHistory; live: boolean; trading: boolean; board: Board["board"] }>;
  portfolio: Portfolio;
  signIn: () => void;
  /** The newest trade heard. */
  latest: Board["trades"]["latestTrade"];
}>;

/** What a column's rows show, and how the reader changes it. */
function partsOf({ columns, hidden, hideParts }: HomeController, column: LaunchColumn): ColumnPartsProps {
  const left = hidden[column] ?? NO_PARTS;
  const differs = columns.some((other) => hasParts(other) && (hidden[other] ?? NO_PARTS).join() !== left.join());
  return { column, hidden: left, onHidden: (parts) => hideParts([column], parts), onAll: differs ? () => hideParts(columns, left) : undefined };
}

/** A list in one of the columns: a stage's rows and card, in the list's own order. `holdings`: whose coins they are, when the viewer's. */
function ListLane({ lane, list, empty, notice, pick, selection, holdings = selection, owner = null, ctx, feed: { board } }: Pick<ListLaneProps, "ctx" | "pick" | "selection" | "feed"> & Readonly<{
  holdings?: Pick<LaunchSelection, "heldOf">;
  /** Whose list it is. Another account or wallet starts it again: no row of the last one is held. */
  owner?: string | null;
  lane: Exclude<ColumnList, "live">;
  list: ListRead;
  empty: ReactNode;
  notice?: ReactNode;
}>) {
  const [presses, setPresses] = useState(() => initialListContent(`home-column-${lane}`, 0));
  useListContent(`home-column-${lane}`, presses, setPresses);
  const limit = shownRows("launches", presses);
  const kept = selection.filter({ new: list.rows, graduating: null, graduated: null }).new ?? [];
  const group = JSON.stringify(["launches", lane, limit, selection.key, owner]);
  const held = useRankHold(kept.slice(0, limit), homeCoinKey, group);
  const { figuresOf } = list;
  const standouts = listStandouts(kept, figuresOf);
  const links = useBoardLinks(board);
  const name = COLUMN_WORD[lane];
  const { heldOf } = holdings;
  // Movers keeps the move it ranks by.
  const moves = lane === "movers";
  const parts = partsOf(ctx.home, lane);
  const noBuy = parts.hidden.includes("buy");
  return <PaidPlaces keys={NONE_PAID}><NewestRows value={{ rows: kept, figuresOf }}>
    <DesktopLane empty={list.failed ? <EmptyState compact role="alert" title={`${name} did not load`} action={list.retry && <HomeRetry failed fetching={list.fetching} name={name} onRetry={list.retry} />} />
      : list.rows.length > 0 ? <HomeEmpty title="No coins fit these filters" /> : empty}
    figures={heldOf && (moves ? "Worth · 24h" : "Worth · Gain")} filters={<ColumnPartsPopover {...parts} />} hidden={parts.hidden} lane={lane} loading={!held.rows.length && !list.failed && (list.loading || selection.waiting)} notice={notice} pick={pick}>
      {held.rows.length ? <><HeldNews news={held.news} /><RankMotion anchor={held.anchor} group={group} order={JSON.stringify(held.rows.map(homeCoinKey))} {...held.controls}>
        {held.rows.map((row) => {
          const key = homeCoinKey(row);
          const inactive = held.inactive.has(key);
          return <div data-list-row={key} data-list-lane={lane} data-stat={statKey(row.coin_type)} inert={inactive} key={key} ref={inactive ? undefined : list.observe}>
            {coinNode({ ...row, links: links.get(statKey(row.coin_type)) ?? row.links }, "list", { ...ctx, column: followingColumn(row), figures: figuresOf(row), pop: list.pops.get(key) ?? null, inactive, pinned: held.anchor?.key === key, observe: list.observe, standout: standouts.get(key), held: heldOf && ownFigures(heldOf(row.coin_type), moves), noBuy })}
          </div>;
        })}
      </RankMotion><LaunchesEnd marginPx={LANE_LOOKAHEAD_PX} more={kept.length > limit} onMore={() => setPresses(presses + 1)} shown={limit} /></> : null}
    </DesktopLane>
  </NewestRows></PaidPlaces>;
}

function MoversLane(props: ListLaneProps) {
  return <ListLane {...props} empty={<HomeEmpty title="Nothing is up today" />} lane="movers" list={useRankedList("gainers", LAUNCHES_WINDOW, { ...props.feed, board: null })} />;
}

function HoldersLane(props: ListLaneProps) {
  return <ListLane {...props} empty={<HomeEmpty title="No holder counts yet" />} lane="holders" list={useRankedList("mostHeld", LAUNCHES_WINDOW, props.feed)} />;
}

function FollowingLane(props: ListLaneProps) {
  const { list, gap, missing, owner, why } = useFollowingColumn(props.feed);
  return <ListLane {...props} empty={<FollowingEmpty why={why} />} lane="following" list={list} owner={owner} notice={<PersonalListNotice gap={gap} missing={missing} />} />;
}

/** What the column leaves out: the part that did not load, and the coins no market here lists. A wallet that did not load again has rows too. */
function PositionsNotice({ list, unlisted, wallet }: Pick<ReturnType<typeof usePositionsColumn>, "list" | "unlisted"> & Readonly<{ wallet: Pick<Portfolio, "holdingsMessage" | "retryHoldings"> }>) {
  const lost = wallet.holdingsMessage !== undefined;
  const gap = list.rows.length > 0 && (list.failed || lost);
  const retry = lost ? wallet.retryHoldings : list.retry;
  return <>
    {gap && <p className="k-row-sub" role="status">{lost ? "Your wallet couldn’t refresh." : "Some of your coins couldn’t refresh."}</p>}
    {list.rows.length > 0 && retry && <HomeRetry failed={gap} fetching={list.fetching} name="Positions" onRetry={retry} />}
    {!list.loading && <UnlistedCoins count={unlisted} />}
  </>;
}

function PositionsLane(props: ListLaneProps) {
  const { list: held, empty, unlisted } = usePositionsColumn({ ...props.feed, portfolio: props.portfolio });
  // Nothing to show and a wallet that did not load again: that is no empty wallet.
  const unread = props.portfolio.holdingsMessage !== undefined && held.rows.length === 0;
  const list = unread ? { ...held, failed: true, retry: props.portfolio.retryHoldings } : held;
  return <ListLane {...props} empty={<HomeEmpty title={empty ? "No positions in this wallet" : "Your coins have no market here"} />} holdings={props.portfolio} lane="positions" list={list}
    notice={<PositionsNotice list={list} unlisted={unlisted} wallet={props.portfolio} />} owner={props.portfolio.positionOwner} />;
}

/** A visitor has no coins of their own: the column says how to see them, and keeps its name to pick another. */
function SignInLane({ lane, pick, signIn }: Pick<ListLaneProps, "pick" | "signIn"> & Readonly<{ lane: "following" | "positions" }>) {
  return <DesktopLane empty={<HomeEmpty title={lane === "following" ? "See the coins you follow" : "See the coins you hold"}
    action={<KitButton onClick={signIn} size="lg" variant="primary">Sign in</KitButton>} />} lane={lane} pick={pick} />;
}

/** Whether the style sheet draws `box`: where one column fits, it hides the others (`DesktopHome.module.css`), and their reads can wait. */
function useDrawn(box: HTMLElement | null) {
  const [drawn, setDrawn] = useState(false);
  useLayoutEffect(() => {
    if (!box) return;
    const look = () => setDrawn(getComputedStyle(box).display !== "none");
    look();
    const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(look);
    sizes?.observe(box);
    return () => sizes?.disconnect();
  }, [box]);
  return drawn;
}

/** A column with a list. `current`: the one to show where only one fits. */
function ListColumn({ current, feed, ...props }: ListLaneProps & Readonly<{ current: boolean; lane: ColumnList }>) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const drawn = useDrawn(box) || current;
  return <div className={styles.lane} data-current={current} data-scrolls={props.lane} ref={setBox}>
    <ColumnListLane {...props} drawn={drawn} feed={feed} />
  </div>;
}

/** The list a column shows. Only the ones on the board and on screen are mounted, so only they read. */
function ColumnListLane({ drawn, lane, ...props }: ListLaneProps & Readonly<{ drawn: boolean; lane: ColumnList }>) {
  const signedOut = useSignedOut();
  if (!drawn) return <DesktopLane empty={null} lane={lane} loading pick={props.pick} />;
  if (lane === "movers") return <MoversLane {...props} />;
  if (lane === "holders") return <HoldersLane {...props} />;
  if (lane === "live") return <LiveColumn board={props.feed.board} guest={signedOut} home={props.ctx.home} latest={props.latest} nowMs={props.feed.nowMs} on={props.feed.live} pick={props.pick} signIn={props.signIn} />;
  if (signedOut) return <SignInLane lane={lane} pick={props.pick} signIn={props.signIn} />;
  return lane === "following" ? <FollowingLane {...props} /> : <PositionsLane {...props} />;
}

/** What the name of the column at `at` can do. `onPicked` hears which column stands there then: the list that took its place, or its neighbour once it is gone. */
function pickOf({ columns, pickColumn, removeColumn, ownColumns, resetColumns }: HomeController, at: number, onPicked: (column: LaunchColumn) => void): ColumnPick {
  const column = columns[at]!;
  return {
    onPick: (next) => { pickColumn(at, next); onPicked(next); },
    onLeft: at > 0 ? () => { pickColumn(at, columns[at - 1]!); onPicked(column); } : undefined,
    onRight: at < columns.length - 1 ? () => { pickColumn(at, columns[at + 1]!); onPicked(column); } : undefined,
    onRemove: columns.length > 1 ? () => { removeColumn(column); onPicked(columns[at + 1] ?? columns[at - 1]!); } : undefined,
    onReset: ownColumns ? () => { resetColumns(); onPicked(isStage(column) ? column : "new"); } : undefined,
  };
}

/** The grid shows every stage behind its own switch, whatever the columns are. */
const choicesOnBoard = (choices: HomeController["choices"], columns: readonly LaunchColumn[], view: string) => view === "grid" ? choices :
  Object.fromEntries(APP_HOME_COLUMNS.map((stage) => [stage, columns.includes(stage) ? choices[stage] : NO_CHOICE])) as HomeController["choices"];

/** Scrolls the row of columns, and never the page, as far as `lane` needs to be seen whole. */
function bringAcross(lane: HTMLElement) {
  const row = lane.parentElement!;
  const [seen, wanted] = [row.getBoundingClientRect(), lane.getBoundingClientRect()];
  row.scrollLeft += Math.min(0, wanted.left - seen.left) + Math.max(0, wanted.right - seen.right);
}

/** The column to show where one fits: the one last opened here, else the stage kept from the last visit. */
const columnToShow = (opened: LaunchColumn | null, kept: AppHomeColumn, columns: readonly LaunchColumn[]) =>
  [opened, kept].find((column) => column !== null && columns.includes(column)) ?? columns[0]!;

/** Launches: New, Bonding and Graduated, or the lists picked in their place, shown together where they fit. */
export function LaunchesPanel({ streaming, latest, portfolio, signIn, personal: selection, read, board, live, stats, staleLaneBoard, figuresOf: boardFigures, pops: boardPops, paid, tradeHistory, view, observe: observeBoard, presses, onMore, ...rest }: DesktopListContext & Omit<TabListing, "filter"> & Readonly<{
  personal: LaunchSelection;
  read: Board["read"];
  board: Board["board"];
  live: Board["live"];
  stats: Board["stats"];
  staleLaneBoard: boolean;
  figuresOf: Board["figuresOf"];
  pops: Board["trades"]["pops"];
  paid: Board["paid"];
  tradeHistory: HomeTradeHistory;
  view: DesktopView;
  observe?: Board["observe"];
  /** The live feeds may open. */
  streaming: boolean;
}> & Pick<ListLaneProps, "latest" | "portfolio" | "signIn">) {
  const ctx: DesktopListContext = rest;
  const { home } = ctx;
  const { choices, lane, columns } = home;
  const [opened, setOpened] = useState<LaunchColumn | null>(null);
  const open = columnToShow(opened, lane, columns);
  const lanePanel = useRef<HTMLDivElement>(null);
  // The name that was pressed leaves with its column, and the keyboard's place with it. A column that was moved can stand outside the row.
  useLayoutEffect(() => {
    const picked = opened && lanePanel.current?.querySelector<HTMLElement>(`[data-scrolls="${opened}"]`);
    if (!picked) return;
    bringAcross(picked);
    if (document.activeElement === document.body) picked.querySelector<HTMLElement>("h3 button")?.focus({ preventScroll: true });
  }, [columns, opened]);
  const [filtersOpen, setFiltersOpen] = useState<AppHomeColumn | null>(null);
  // A stage that is not on the board keeps its filters for when it comes back, and reads nothing for them.
  const filtered = useFilteredLaunches({ board, live, read, stats }, choicesOnBoard(choices, columns, view), selection.key, ctx.nowMs);
  const { personal, lanes: earned, figuresOf, pops, observe } = usePersonalLanes(selection, filtered, { figuresOf: boardFigures, pops: boardPops, observe: observeBoard }, { nowMs: ctx.nowMs, tradeHistory });
  const { lanes, seated } = usePaidLanes(earned, paid, selection, filtered.status, stats, ctx.nowMs);
  const limit = shownRows("launches", presses);
  const { shown, ranks } = useLaneHold(lanes, view + lane, filtered.rankKey);
  const paidKeys = usePaidMarks(seated, shown);
  useVisibleArrivals(live.arrivals, shown, ranks);
  const visible = (column: AppHomeColumn) => (shown[column] ?? []).slice(0, limit);
  const hasMore = (column: AppHomeColumn) => (shown[column]?.length ?? 0) > limit;
  const hasLane = (column: AppHomeColumn) => visible(column).length > 0 || hasCurrentHomeLane(read, live, column);
  const rank = (column: AppHomeColumn, rows: readonly AppHomeCoin[]) => ({
    group: JSON.stringify(["launches", column, choices[column], limit, personal.key]),
    order: JSON.stringify(rows.map(homeCoinKey)), anchor: ranks[column].anchor,
  });
  const rowsOf = (column: AppHomeColumn, as: DesktopView, rows: readonly AppHomeCoin[]) => {
    // Standouts compare the whole loaded lane, not only the rows on screen; the visible rows are its
    // first `limit`, so an index into the lane is an index into `rows`.
    const lane = shown[column] ?? rows;
    const figures = lane.map((row) => figuresOf(row));
    const standout = laneStandouts(lane, figures);
    return rows.map((row, index) => {
      const key = homeCoinKey(row);
      const stat = statKey(row.coin_type);
      return coinNode(row, as, {
        ...ctx, column, figures: figures[index]!, hot: row.hot ?? false, trail: live.trails.get(stat),
        pop: pops.get(key) ?? null, inactive: ranks[column].inactive.has(key), pinned: ranks[column].anchor?.key === key, observe,
        standout: standout[index], held: personal.heldOf && ownFigures(personal.heldOf(row.coin_type), false), inLane: true,
        noBuy: as === "list" && home.hidden[column]?.includes("buy"),
      });
    });
  };

  if (personal.failed) return <div role="tabpanel" aria-label="Launches">{personal.notice}</div>;

  const openColumn = (next: LaunchColumn) => {
    if (isStage(next)) home.pickLane(next);
    setOpened(next);
  };
  const laneSelector = (value: LaunchColumn, shownColumns: readonly LaunchColumn[]) => <Seg aria-label="Lane" fit onValueChange={(next) => {
    pickPinnedLane(lanePanel.current, () => openColumn(next));
    setFiltersOpen(null);
  }} size="sm" value={value} items={shownColumns.map((column) => ({ value: column, label: COLUMN_WORD[column] }))} />;

  if (view === "grid") {
    const rows = visible(lane);
    const cards = rowsOf(lane, "grid", rows);
    const status = filtered.status(lane);
    const state = gridState(cards.length > 0, status.current && !personal.waiting, status.failed);
    return <div aria-label="Launches" className={styles.lanePanel} onFocus={(event) => revealBelowPinnedBar(event.currentTarget, event.target)} ref={lanePanel} role="tabpanel">
      <div className={clsx("gc-tabs", styles.laneSwitch)}>{laneSelector(lane, APP_HOME_COLUMNS)}</div>
      <FiltersOn className={styles.filtersOn} filters={laneFiltersOn(lane, home.choice(lane), (next) => home.setChoice(lane, next), status.notApplied)} />
      {personal.notice}
      <LaunchesFilterFailure failed={status.active && status.failed} fetching={status.fetching}
        hasRows={state === "rows"} lane={LANE_WORD[lane]} onRetry={status.retry} partly={status.partly} stale={status.stale} />
      {state === "rows" ? <PaidPlaces keys={paidKeys}>
        <HeldNews news={ranks[lane].news} />
        <DesktopCoinGrid label={LANE_WORD[lane]} ranking={{ ...rank(lane, rows), controls: ranks[lane].controls }}>{cards}</DesktopCoinGrid>
      </PaidPlaces> : null}
      {state === "empty" || state === "failed" ? <LaneEmpty column={lane} home={home} personal={personal} status={status} /> : null}
      <LaunchesEnd key={lane} more={hasMore(lane)} onMore={onMore} shown={limit} />
      {state === "loading" ? <SkeletonRows label={`Loading ${LANE_WORD[lane]}`} /> : null}
      <Retry key={`retry:${lane}`} failed={!status.active && canRetryLaunches(read.isError, state !== "failed", staleLaneBoard)}
        fetching={status.fetching} name="Launches" onRetry={status.retry} />
    </div>;
  }

  const stages = columns.filter(isStage);
  const boardEmpty = showSharedEmpty(columns, personal, filtered, visible);
  return <div aria-label="Launches" className={clsx(styles.lanePanel, styles.laneList)}
    onFocus={(event) => revealBelowPinnedBar(event.currentTarget, event.target)} ref={lanePanel} role="tabpanel">
    <div className={clsx(styles.laneSwitch, styles.compactSwitch)}>{laneSelector(open, columns)}</div>
    {personal.notice}
    <PaidPlaces keys={paidKeys}><NewestRows value={{ rows: stages.flatMap(visible), figuresOf }}><div className={styles.lanes} data-layout={hasLayouts(columns) ? home.layout : undefined} data-scrolls="board">
      {columns.map((column, at) => {
        // The column just changed is the one to see where only one fits.
        const pick = pickOf(home, at, setOpened);
        if (!isStage(column)) return <ListColumn ctx={ctx} current={column === open} feed={{ nowMs: ctx.nowMs, tradeHistory, live: streaming, trading: ctx.trading, board }} key={column}
          lane={column} latest={latest} pick={pick} portfolio={portfolio} selection={selection} signIn={signIn} />;
        const rows = visible(column);
        const status = filtered.status(column);
        const parts = partsOf(home, column);
        return (
          <div className={styles.lane} data-current={column === open} data-scrolls={column} key={column}>
            <DesktopLane
              loading={personal.waiting || (!rows.length && !status.current && !status.failed)}
              empty={<LaneEmpty column={column} home={home} personal={personal} shared={boardEmpty} status={status} />}
              filters={<LaneFiltersPopover filter={laneFilterOf(column, home.choice(column))} hidden={UNBACKED_FIELDS[column]} lane={column} notApplied={popoverNames(status.notApplied)}
                onFilterChange={(next, changed) => home.setChoice(column, nextLaneChoice(column, home.choice(column), next, changed))}
                onOpenChange={(opens) => {
                  // Keep the filter trigger visible if the board switches to one lane while it is open.
                  if (opens && column !== open) openColumn(column);
                  setFiltersOpen(opens ? column : null);
                }}
                open={filtersOpen === column} parts={<ColumnParts {...parts} />} place="lane" />}
              filtersOn={laneFiltersOn(column, home.choice(column), (next) => home.setChoice(column, next), status.notApplied)}
              figures={personal.heldOf && "Worth · Gain"}
              hidden={parts.hidden}
              lane={column}
              pick={pick}
              notice={<LaunchesFilterFailure failed={status.active && status.failed} fetching={status.fetching}
                hasRows={rows.length > 0} lane={LANE_WORD[column]} onRetry={status.retry} partly={status.partly} stale={status.stale} />}
            >
              {rows.length ? <><HeldNews news={ranks[column].news} /><RankMotion {...rank(column, rows)} {...ranks[column].controls}>
                {rowsOf(column, "list", rows).map((node, index) => {
                  const row = rows[index]!;
                  const key = homeCoinKey(row);
                  const stat = statKey(row.coin_type);
                  const inactive = ranks[column].inactive.has(key);
                  return <div data-list-row={key} data-list-lane={column} data-stat={stat} inert={inactive} key={key} ref={inactive ? undefined : observe}>{node}</div>;
                })}
              </RankMotion><LaunchesEnd marginPx={LANE_LOOKAHEAD_PX} more={hasMore(column)} onMore={onMore} shown={limit} /></> : null}
            </DesktopLane>
          </div>
        );
      })}
    </div></NewestRows></PaidPlaces>
    {boardEmpty ? <LaunchEmpty column={lane} filtered={false} home={home} personal={personal} /> : null}
    <Retry failed={stages.length > 0 && canRetryLaunches(read.isError, stages.every(hasLane), staleLaneBoard)} fetching={read.fetchStatus !== "idle"} name="Launches" onRetry={read.refetch} />
  </div>;
}

function Retry(props: ComponentProps<typeof HomeRetry>) {
  return <div className={styles.retry}><HomeRetry {...props} /></div>;
}

/** A list of Home rows outside the lanes (Trending): rows in one column, or cards. */
function CoinList({ label, rows, observe, view, figuresOf, changeOf, heldOf, pops, ctx, loading, empty, rankGroup, read, motionVersion }: Readonly<{
  heldOf?: (coinType: string) => HeldFigures;
  label: string;
  observe?: Board["observe"];
  rows: readonly TrendingCoin[];
  view: DesktopView;
  figuresOf: (coin: AppHomeCoin) => LiveFigures;
  /** The move each row's change shows, when it is not the live figure's own (a timeframe's move). */
  changeOf?: Parameters<typeof listStandouts>[2];
  pops: ReadonlyMap<string, TradePop>;
  ctx: DesktopListContext;
  loading: boolean;
  empty: ReactNode;
  rankGroup: string;
  read: RankRead;
  motionVersion: number;
}>) {
  const held = useRankHold(rows, homeCoinKey, view + rankGroup, { read });
  const rankedGrid = view === "grid";
  const shown = rankedGrid ? held.rows : rows;
  const standouts = listStandouts(rows, figuresOf, changeOf);
  const nodes = shown.map((row) => {
    const key = homeCoinKey(row);
    if (!("activity" in row)) {
      const coin = { ...rankedHomeCoinView(row, ctx.nowMs), standout: standouts.get(key) };
      return view === "grid"
        ? <DesktopCoinCard buyMode={shownOnly(ctx, coin)} coin={coin} inactive={held.inactive.has(key)} key={key} onQuickBuy={() => {}} quickBuy={null} />
        : <DesktopCoinRow buyMode={shownOnly(ctx, coin)} coin={coin} key={key} lane={rankedHomeColumn(row)} onQuickBuy={() => {}} quickBuy={null} />;
    }
    return coinNode(row, view, { ...ctx, observe, column: followingColumn(row), figures: figuresOf(row),
      pinned: held.anchor?.key === key, inactive: rankedGrid && held.inactive.has(key), pop: pops.get(key) ?? null, standout: standouts.get(key), held: heldOf?.(row.coin_type) });
  });
  if (shown.length === 0) {
    return loading ? <SkeletonRows label={`Loading ${label}`} /> : empty;
  }
  const list = view === "grid"
    ? <DesktopCoinGrid label={label} ranking={{
      group: `${rankGroup}:${motionVersion}`, order: JSON.stringify(shown.map(homeCoinKey)), anchor: held.anchor, controls: held.controls,
    }}>{nodes}</DesktopCoinGrid>
    : <div aria-label={label} className={styles.list} role="list">{nodes.map((node, index) => <div key={rows[index] ? homeCoinKey(rows[index]) : index} role="listitem">{node}</div>)}</div>;
  return <NewestRows value={{ rows: rows.filter((row) => "activity" in row), figuresOf }}>{rankedGrid ? <HeldNews news={held.news} /> : null}{list}</NewestRows>;
}

/** The headers that pick a sort, in the table's terms. */
const HEADER_KEYS = Object.keys(HEADER_SORTS) as HeaderSortColumn[];

type TrendingProps = DesktopListContext & TabListing & Readonly<{
  board: Board["board"];
  live: boolean;
  view: DesktopView;
  window: TrendingWindow;
  tradeHistory: HomeTradeHistory;
}>;

/**
 * Trending under its bar: Trending, Movers or Most holders over every coin, or over your own with Positions or
 * Following on. All draw the same table and grid.
 */
export function TrendingPanel({ bar, own, onAll, portfolio, ...props }: Omit<TrendingProps, "window"> & Readonly<{
  bar: Omit<TrendingBarProps, "frame" | "columns">;
  /** The filters for your own coins that are on (none while signed out). */
  own: OwnFilters;
  portfolio: Holdings;
  /** Back to every coin (an empty personal list's action). */
  onAll: () => void;
}>) {
  const list = { ...props, window: bar.timeframe };
  const ranked = rankedListOf(props.home.sort);
  return <div aria-label="Trending" className="tr" role="tabpanel">
    <TrendingBar {...bar} frame="desktop"
      columns={props.view === "list" ? <TableColumns onChange={(table) => props.home.setTable(tableChange(table, props.home.headerSort))} other={OTHER_WINDOW[bar.timeframe]} own={props.home.table} timeframe={bar.timeframe} /> : null} />
    {own.positions || own.following ? <PersonalCoins key={JSON.stringify(own)} {...list} onAll={onAll} own={own} portfolio={portfolio} />
      : ranked ? <RankedCoins key={ranked} {...list} list={ranked} /> : <AllTrending {...list} />}
  </div>;
}

// Only the public daily list mixes volume and gain. Other defaults rank by volume.
function columnSort(sort: string, mixed: boolean) {
  return sort === "trending" && !mixed ? "volume" : sort;
}

/**
 * Every trending coin over the picked window (1m to 24h) in the chosen order, live. The list view is the board's table,
 * whose change and Market cap headers pick the same sort as Filters' chips; reaching the end
 * reads a longer page, up to 50.
 */
function AllTrending({ board, view, window, tradeHistory, filter, presses, onMore, live, ...ctx }: TrendingProps) {
  const sort = viewSort(view, ctx.home.sort, ctx.home.headerSort);
  const limit = Math.min(HOME_PAGE_MAX, shownRows("trending", presses));
  const page = useTrendingPage(window, sort, limit, live, ctx.trading);
  useTrendingFreshness(page);
  const { rows, entries } = page;
  const { figuresOf, pops, observe } = useRowFigures(rows, { trending: true, window, nowMs: ctx.nowMs, rankMetrics: page.rankMetrics, tradeHistory });
  const kept = entries.filter((row) => passesTrendingFilter(filter, row, figuresOf, ctx.nowMs));
  // The List's header sorts rank by the figure the column shows: a coin with none (no move
  // in this window, no stat yet) sorts last, and a column where no coin has one falls back to Trending.
  const figure = (row: (typeof kept)[number], by: string) => "activity" in row ? rankFigure(row, figuresOf(row), by, window, ctx.nowMs) : null;
  const shownSort = shownTrendingSort(kept, sort, figure);
  const ordered = trendingRows(kept, shownSort, figure);
  return <>
    <PaidTrending until={page.promoted} sourceRanks={page.sourceRanks} nowMs={Math.max(ctx.nowMs, page.promotionClock)}>
      <TrendingList board={board} ctx={ctx} observe={observe} empty={
        page.failed && !page.shownRank ? <EmptyState compact role="alert" title="Trending did not load" />
          : <TrendingEmpty filtered={entries.length > 0} home={ctx.home} />} figuresOf={figuresOf}
        label={`Trending coins, ${SPOKEN_WINDOW[window]}`} loading={page.loading} motionVersion={page.motionVersion} ordered={ordered} pops={pops}
        rankGroup={JSON.stringify([window, sort, filter])} read={page.listRead} sort={columnSort(shownSort, window === "24h")} sortable={sortableHeaders(kept, figure)} view={view} window={window} />
    </PaidTrending>
    <ListEnd key={JSON.stringify([window, sort, filter])} label="Loading more coins" more={page.more} onMore={onMore} pending={page.pending}
      retry={page.retry} shown={limit} waiting={page.waiting} />
  </>;
}

/** The List headers that can sort: a column with no figure on any row stays a plain label until one does. */
function sortableHeaders<T>(rows: readonly T[], figure: (row: T, by: string) => number | null): ReadonlySet<TrendingColumn> {
  return new Set<TrendingColumn>(HEADER_KEYS.filter((key) => shownTrendingSort(rows, HEADER_SORTS[key], figure) === HEADER_SORTS[key]));
}

type SortedCoinsProps = Omit<TrendingProps, "live" | "presses" | "tradeHistory" | "filter"> & Pick<ReturnType<typeof useRowFigures>, "figuresOf" | "pops" | "observe"> & Readonly<{
  /** Every coin the list has that the Filters keep, and how many of them show. */
  rows: readonly AppHomeCoin[];
  want: number;
  /** The coins are the viewer's: their rows show and go by what theirs are worth. */
  heldOf?: Portfolio["heldOf"];
  /** What the table says it is. */
  label: string;
  empty: ReactNode;
  loading: boolean;
  /** Identifies the list and its choices: a new one starts a new order. */
  group: readonly unknown[];
  /** The source has more coins on the way, still loading or behind a retry. */
  source?: Readonly<{ unread: boolean; pending: boolean; retry?: () => Promise<unknown> }>;
}>;

/** A list whose coins are all here, so the browser sorts it: a ranked list in its own order, your own coins in the picked one, either by a header. */
function SortedCoins({ rows, heldOf, want, group, source, figuresOf, pops, observe, label, empty, loading, board, view, window, onMore, ...ctx }: SortedCoinsProps) {
  const list = rankedListOf(ctx.home.sort);
  const sort = viewSort(view, ctx.home.sort, ctx.home.headerSort);
  const figure = (row: AppHomeCoin, by: string) => heldOf && byOwnWorth(by) ? heldOf(row.coin_type).usd : followedFigure(row, figuresOf(row), by, window, ctx.nowMs);
  const moves = list === "gainers";
  const listed = list ? rankedBy(rows, (row) => figure(row, list)) : rows;
  const shownSort = sort === list || listed.some((row) => figure(row, sort) !== null) ? sort : list ?? "trending";
  const ordered = shownSort === list ? listed : followedOrder(listed, shownSort, figure);
  return <>
    <TrendingList board={board} ctx={ctx} observe={observe} pops={pops} empty={empty} figuresOf={figuresOf} label={label} loading={loading} ordered={ordered.slice(0, want)}
      rankGroup={JSON.stringify([...group, window, sort])} read={{ whole: !source?.pending, size: want }} sort={heldOf && shownSort === "trending" ? "marketCap" : columnSort(shownSort, false)} sortable={sortableHeaders(listed, figure)} heldOf={heldOf && ((type) => ownFigures(heldOf(type), moves))} view={view} window={window} />
    <ListEnd key={JSON.stringify([...group, window, sort])} label="Loading more coins" more={ordered.length > want || source?.unread === true} onMore={onMore}
      pending={source?.pending ?? false} retry={source?.retry} shown={want} />
  </>;
}

/** Movers or Most holders over every coin. */
function RankedCoins({ list, live, filter, presses, tradeHistory, ...props }: TrendingProps & Readonly<{ list: RankedListKey }>) {
  const read = useRankedList(list, props.window, { live, trading: props.trading, nowMs: props.nowMs, tradeHistory, board: props.board });
  const { figuresOf, pops, observe, name } = read;
  const rows = read.rows.filter((row) => passesTrendingFilter(filter, row, figuresOf, props.nowMs));
  return <>
    <SortedCoins {...props} figuresOf={figuresOf} pops={pops} observe={observe} rows={rows} want={shownRows("trending", presses)} group={[list, filter]} loading={read.loading}
      label={`${name}, ${SPOKEN_WINDOW[props.window]}`} empty={read.failed
        ? <EmptyState compact role="alert" title={`${name} did not load`} /> : <TrendingEmpty filtered={read.rows.length > 0} home={props.home} />} />
    <Retry failed={read.failed} fetching={read.fetching} name={name} onRetry={read.refetch} waiting={read.waiting} />
  </>;
}

/** Your own coins, live, in the chosen order (Trending: the most traded first, as the Volume header says). */
function PersonalCoins({ own, portfolio, onAll, filter, presses, tradeHistory, ...props }: Omit<TrendingProps, "live"> & Readonly<{ own: OwnFilters; portfolio: Holdings; onAll: () => void }>) {
  const read = usePersonalRows(followingWindow(props.window), own, portfolio);
  const { figuresOf, pops, observe } = useRowFigures(read.all, { trending: true, window: props.window, nowMs: props.nowMs, tradeHistory });
  const rows = read.all.filter((row) => passesTrendingFilter(filter, row, figuresOf, props.nowMs));
  const why = read.state === "rows" || read.state === "loading" || read.state === "failed" ? null : read.state;
  return <>
    <PersonalListNotice key={`notice:${read.callsign}`} missing={read.missing} gap={read.gap} unlisted={read.unlisted} />
    {why ? <PersonalListEmpty missing={read.missing} onAll={onAll} why={why} />
      : <SortedCoins {...props} figuresOf={figuresOf} pops={pops} observe={observe} rows={rows} want={shownRows("trending", presses)} group={[read.name, read.callsign, filter]} heldOf={own.positions ? portfolio.heldOf : undefined} loading={read.state === "loading"}
        label={`${read.name}, ${SPOKEN_WINDOW[props.window]}`} source={{ unread: read.unread, pending: read.pending, retry: read.retryMore }} empty={read.state === "failed"
          ? <EmptyState compact role="alert" title={<PersonalListFailed name={read.name} error={read.error} />} /> : <TrendingEmpty filtered home={props.home} />} />}
    <Retry key={`retry:${read.callsign}`} failed={read.failed} fetching={read.fetching} name={read.name} onRetry={read.refetch} />
  </>;
}

/** Trending's rows as the board's table (List) or cards (Grid), the same for every coin and for the followed ones. */
function TrendingList({ ordered, heldOf, board, observe, view, window, figuresOf, pops, ctx, label, loading, empty, rankGroup, read, sort, sortable, motionVersion = 0 }: Readonly<{
  ordered: readonly TrendingCoin[];
  observe?: Board["observe"];
  board: Board["board"];
  view: DesktopView;
  window: TrendingWindow;
  figuresOf: ReturnType<typeof useRowFigures>["figuresOf"];
  pops: ReadonlyMap<string, TradePop>;
  ctx: DesktopListContext;
  /** The table's spoken name. */
  label: string;
  loading: boolean;
  empty: ReactNode;
  rankGroup: string;
  read: RankRead;
  /** The order the rows are in, after falling back to Trending when no row has the picked figure. */
  sort: string;
  sortable: ReadonlySet<TrendingColumn>;
  motionVersion?: number;
  heldOf?: (coinType: string) => HeldFigures;
}>) {
  const activity = useQuickBuyState(ctx.home.quickBuys, view === "list");
  const other = OTHER_WINDOW[window];
  const sortedHeader = headerOfSort(sort);
  const boardLinks = useBoardLinks(board);
  const cards = view === "grid" ? ordered.map((row) => {
    if (!("activity" in row)) return row;
    const links = boardLinks.get(statKey(row.coin_type));
    return links ? { ...row, links } : row;
  }) : ordered;
  const buys = new Map<string, RowBuy>();
  // Pink ranks the timeframe's own move, never a fallback from the other window, in the table and the cards.
  const changeOf = (row: AppHomeCoin, figures: LiveFigures) => windowMove(row, figures, window, ctx.nowMs);
  const standouts = view === "list" ? listStandouts(ordered, figuresOf, changeOf) : null;
  const tableRows = view !== "list" ? [] : ordered.map((row, index) => {
    if (!("activity" in row)) {
      const ranked = rankedTrendingRow(row, index + 1, ctx.nowMs);
      return { ...ranked, buyMode: shownOnly(ctx, ranked.coin) };
    }
    const figures = figuresOf(row);
    const coin = homeCoinView(row, figures, { column: followingColumn(row), hot: false, nowMs: ctx.nowMs, standout: standouts?.get(homeCoinKey(row)), held: heldOf?.(row.coin_type) });
    const buy = rowBuy(row, ctx.home.quick, ctx.nowMs, ctx.trading, ctx.balances);
    if (buy) buys.set(coin.key, buy);
    const busy = activity.busy.has(homeCoinKey(row));
    const quickSell = sellable(buy) ? ctx.quickSell(row) : undefined;
    return {
      watch: observe ? { key: statKey(row.coin_type), ref: observe } : undefined,
      ...trendingRow({
        row, coin, rank: index + 1, timeframe: window, figures, other: figuresOf(row, other),
        quickBuy: buy?.pill ?? null, busy, pop: pops.get(homeCoinKey(row)), nowMs: ctx.nowMs,
      }),
      quickSell,
      buyMode: buyModeOf(ctx, { key: coin.key, coinType: coin.address, symbol: coin.symbol, logo: coin.logo, href: coin.href, row, buying: busy, tap: (picked) => ctx.tap(picked, { ...coin, again: true }, false) }),
    };
  });
  // A row that did not change keeps its press, which buys with what its coin costs and the wallet holds now.
  const newestBuys = useRef(buys);
  useLayoutEffect(() => { newestBuys.current = buys; });
  const { tap } = ctx;
  const onQuickBuy = useCallback((coin: DesktopCoin, dialog: boolean) => {
    const buy = newestBuys.current.get(coin.key);
    if (buy) tap(buy, coin, dialog);
  }, [tap]);
  const { wait, onBodyHeight } = useTrendingWait(tableRows, view === "list" && loading);
  if (tableRows.length > 0 || wait) {
    return <DesktopTrending columns={ctx.home.table ? shownColumns(ctx.home.table) : undefined} rankGroup={rankGroup} read={read} label={label} held={heldOf && (rankedListOf(ctx.home.sort) === "gainers" ? "worth" : "worth and gain")} liquidity motionVersion={motionVersion} other={other} rows={tableRows}
      sort={sortedHeader ? { key: sortedHeader, asc: false } : null} sortable={sortable} timeframe={window} wait={wait} onBodyHeight={onBodyHeight}
      onQuickBuy={onQuickBuy}
      onSort={(key) => { if (sortable.has(key)) ctx.home.setHeaderSort(headerPress(ctx.home.sort, ctx.home.headerSort, key as HeaderSortColumn)); }} />;
  }
  return <CoinList observe={observe} motionVersion={motionVersion} changeOf={changeOf} heldOf={heldOf} ctx={ctx} empty={empty} figuresOf={figuresOf} label={label} loading={loading} pops={pops} rankGroup={rankGroup} read={read}
    rows={cards} view={view} />;
}

/**
 * The table's shape as the reader last saw it. While a new sort or timeframe loads with no rows,
 * the table waits in that shape, so its header and height hold still.
 */
function useTrendingWait(rows: readonly DesktopTrendingRow[], loading: boolean) {
  const [lastShape, setLastShape] = useState<TrendingWait | null>(null);
  // Kept here, not in the table, so it outlives the table (grid view, empty results) in between.
  const [height, setHeight] = useState(0);
  const shape = rows.length > 0 ? trendingShape(rows, true) : null;
  if (shape && JSON.stringify(shape) !== JSON.stringify(lastShape)) setLastShape(shape);
  const wait = rows.length === 0 && loading && lastShape ? { ...lastShape, height } : undefined;
  return { wait, onBodyHeight: setHeight };
}
