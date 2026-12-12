"use client";

/*
 * The desktop Home's lists: Launches (the three live lanes, or one lane's cards) and Trending (with
 * its Following chip). Each reads what the phone's tab reads; only the layout is the desktop board's.
 */
import { useMemo, useRef, useState, type ComponentProps, type PointerEvent, type ReactNode } from "react";

import { APP_HOME_COLUMNS, type AppHomeCoin, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_PAGE_MAX } from "@blast/core/modules/social/contracts/home.ts";
import { SkeletonRows } from "#web/components/blast-ui/kit/KitSkeleton.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { RankMotion } from "#web/components/blast-ui/blocks/home/RankMotion.tsx";
import { HomeGridEmpty } from "#web/components/blast-ui/blocks/home/BlastGirlDance.tsx";
import { FollowingChip } from "#web/components/blast-ui/blocks/home/FollowingChip.tsx";
import type { DesktopCoin, Standouts, TradePop } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import { DesktopCoinCard, DesktopCoinGrid } from "#web/components/blast-ui/blocks/home/desktop/DesktopCoinCard.tsx";
import { DesktopCoinRow } from "#web/components/blast-ui/blocks/home/desktop/DesktopCoinRow.tsx";
import { DesktopLane } from "#web/components/blast-ui/blocks/home/desktop/DesktopLane.tsx";
import { DesktopTrending, type DesktopTrendingRow, type TrendingColumn } from "#web/components/blast-ui/blocks/home/desktop/DesktopTrending.tsx";
import { trendingShape, type TrendingWait } from "#web/components/blast-ui/blocks/home/desktop/trending-shape.ts";
import type { QuickSellControl } from "#web/components/blast-ui/blocks/home/portfolio/PortfolioSell.tsx";
import type { DesktopView } from "#web/components/blast-ui/blocks/home/desktop/DesktopTabs.tsx";
import { useRankHold } from "#web/components/blast-ui/blocks/home/use-rank-hold.ts";

import { homeCoinKey } from "../../coin-home/home-model";
import { followedOrder, followingColumn } from "../app-home-following";
import { heldLane, statKey, type Trail } from "../app-home-live";
import { canRetryLaunches, HomeRetry, LaunchesFilterFailure, LaunchesStaleNotice, TrendingDetailsNotice } from "../HomeRetry.tsx";
import { ListEnd } from "../ListEnd.tsx";
import { FOLLOWING_UNAVAILABLE, followingWindow, LANE_EMPTY_WORD, LANE_WORD, TRENDING_WINDOWS, type LiveFigures, type QuickPay, type TabFilter, type TrendingWindow } from "../app-home-model";
import { homeCoinView, marketCapOf, rankedHomeCoinView, rankedHomeColumn, laneStandouts, listStandouts, SPOKEN_WINDOW } from "../home-coin-view";
import { rowBuy, shownTrendingSort, trendingRows, viewSort, type RowBuy } from "../phone-home-model";
import { hasCurrentHomeLane, useLaneHold, useVisibleArrivals, type HomeTradeHistory, type useHomeBoard } from "../use-home-board";
import type { HomeController } from "../use-home-controller";
import { HEADER_SORTS, headerOfSort, laneFilterOf, nextLaneChoice, passesTabFilter, headerPress, shownRows, UNBACKED_FIELDS, type HeaderSortColumn, type RangeFigures } from "./desktop-home-model";
import { followedFigure, OTHER_WINDOW, rankFigure, rankedTrendingRow, trendingRow, windowMove } from "./trending-rows";
import { useTrendingPage, type TrendingCoin } from "../use-trending-page.ts";
import { useRowFigures } from "../use-home-rows";
import { useFollowingRows } from "../use-following-rows";
import { FollowingEmpty, FollowingFailed } from "../FollowingEmpty";
import type { LaunchSelection } from "../LaunchFilters";
import { useFilteredLaunches } from "../use-filtered-launches";
import styles from "./DesktopHome.module.css";

/** Why a lane is empty: the read failed, the filters match nothing, or nothing has landed yet. */
function emptyWord(failed: boolean, board: Board["board"], column: AppHomeColumn): string {
  if (failed) return "Home did not load";
  if ((board?.[column].length ?? 0) > 0) return "No match";
  return LANE_EMPTY_WORD[column];
}

/** A parked mouse stops holding its lane after this long (the wide Home's rule). */
const IDLE_RELEASE_MS = 3_000;

/** A tab's Filters and how many times it has grown, which DesktopHome keeps per tab. */
export type TabListing = Readonly<{ filter: TabFilter; presses: number; onMore: () => void }>;

/** A row's dollar figures that the Filters' ranges read: market cap and volume in the list's window. */
function rangeFigures(row: AppHomeCoin, figures: LiveFigures): RangeFigures {
  return { mc: marketCapOf(row, figures), vol: figures.volume.usd };
}

/** What every list needs to draw a coin and buy it: one tap, or the buy dialog (`dialog`, Shift on the ⚡). */
export type DesktopListContext = Readonly<{
  home: HomeController;
  nowMs: number;
  trading: boolean;
  balances: Readonly<Record<QuickPay, string>> | null;
  tap: (buy: RowBuy, coin: DesktopCoin, dialog: boolean) => void;
  quickSell: (coinType: string) => QuickSellControl;
}>;

type CoinContext = DesktopListContext & Readonly<{
  column: AppHomeColumn;
  figures: LiveFigures;
  hot?: boolean;
  trail?: Trail;
  pop?: TradePop | null;
  arrival?: number;
  inactive?: boolean;
  observe?: Board["observe"];
  standout?: Standouts;
  /** Drawn in its Launches lane, where a Graduating card shows its bonding curve (Trending's cards never do). */
  inLane?: boolean;
}>;

function sellable(buy: RowBuy | null): boolean {
  return buy?.route === "curve" || buy?.route === "swap";
}

/** One coin as a desktop row or card, from the read and its live figures. */
function coinNode(row: AppHomeCoin, view: DesktopView, { home, nowMs, trading, balances, tap, quickSell, column, figures, hot = false, trail, pop = null, arrival, inactive = false, observe, standout, inLane = false }: CoinContext): ReactNode {
  const coin: DesktopCoin = homeCoinView(row, figures, { column, hot, nowMs, trail, standout, ...(figures.asOfMs === null ? {} : { tick: figures.asOfMs }) });
  const buy = rowBuy(row, home.quick, nowMs, trading, balances);
  const shared = {
    busy: home.buys.busy.has(homeCoinKey(row)),
    coin,
    quickBuy: buy?.pill ?? null,
    quickSell: !inactive && sellable(buy) ? quickSell(row.coin_type) : undefined,
    onQuickBuy: (picked: DesktopCoin, dialog: boolean) => { if (buy && !inactive) tap(buy, picked, dialog); },
  };
  return view === "grid"
    ? <DesktopCoinCard arrival={arrival} inactive={inactive} key={coin.key} pop={pop} variant={inLane && column === "graduating" ? "graduating" : "trending"}
      watch={observe && !inactive ? { key: statKey(row.coin_type), ref: observe } : undefined} {...shared} />
    : <DesktopCoinRow arrival={arrival} key={coin.key} lane={column} pop={pop} {...shared} />;
}

const mouse = (event: PointerEvent) => event.pointerType === "mouse";

type Board = ReturnType<typeof useHomeBoard>;

function launchesEmpty(column: AppHomeColumn, status: Readonly<{ failed: boolean; active: boolean; current: boolean }>, board: Board["board"]): string {
  if (!status.active) return emptyWord(status.failed, board, column);
  return status.failed && !status.current ? "Filters did not load" : "No match";
}

function laneDisplay(column: AppHomeColumn, status: ReturnType<ReturnType<typeof useFilteredLaunches>["status"]>, board: Board["board"], personal: LaunchSelection, count: number) {
  const active = status.active || personal.active;
  return {
    empty: launchesEmpty(column, { ...status, active }, board),
    loading: personal.waiting || (!count && !status.current && !status.failed),
    showEmptyDance: status.current && column === "graduating" && !active && board?.[column].length === 0,
  };
}

function gridState(hasCards: boolean, current: boolean, failed: boolean): "rows" | "empty" | "failed" | "loading" {
  if (hasCards) return "rows";
  if (current) return "empty";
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
    window.scrollBy({ top: -(hidden + room), behavior: "instant" });
  });
}

const LANE_ITEMS = APP_HOME_COLUMNS.map((column) => ({ value: column, label: LANE_WORD[column] }));

/** A filter change releases a paused lane before the next row can be bought. */
function useHeldLaunches(lanes: Parameters<typeof useLaneHold>[0], key: string) {
  const { held, hold, release } = useLaneHold(lanes, key);
  const heldView = useMemo(() => {
    const current = held && lanes[held.column];
    return held && current ? heldLane(held.rows, current) : null;
  }, [lanes, held]);
  const shown = held && heldView ? { ...lanes, [held.column]: heldView.rows } : lanes;
  const isInactive = (column: AppHomeColumn, key: string) => held?.column === column && heldView?.inactive.has(key);
  return { held, hold, release, shown, isInactive };
}

/** Launches: live New, Bonding and Graduated lanes, shown together where they fit. */
export function LaunchesPanel({ personal, read, board, live, stats, staleLaneBoard, streamWord, figuresOf, pops, view, observe, presses, onMore, ...rest }: DesktopListContext & Omit<TabListing, "filter"> & Readonly<{
  personal: LaunchSelection;
  read: Board["read"];
  board: Board["board"];
  live: Board["live"];
  stats: Board["stats"];
  staleLaneBoard: boolean;
  streamWord?: Board["streamWord"];
  figuresOf: Board["figuresOf"];
  pops: Board["trades"]["pops"];
  view: DesktopView;
  observe?: Board["observe"];
}>) {
  const ctx: DesktopListContext = rest;
  const { home } = ctx;
  const { choices, lane } = home;
  const lanePanel = useRef<HTMLDivElement>(null);
  const [filtersOpen, setFiltersOpen] = useState<AppHomeColumn | null>(null);
  const filtered = useFilteredLaunches({ board, live, read, stats }, choices);
  const lanes = personal.filter(filtered.lanes);
  const limit = shownRows("launches", presses);
  const { held, hold, release, shown, isInactive } = useHeldLaunches(lanes, filtered.holdKey + personal.key);
  const glow = useVisibleArrivals(live.arrivals, shown, held?.column ?? null);
  const visible = (column: AppHomeColumn) => (shown[column] ?? []).slice(0, limit);
  const hasMore = (column: AppHomeColumn) => (shown[column]?.length ?? 0) > limit;
  const hasLane = (column: AppHomeColumn) => visible(column).length > 0 || hasCurrentHomeLane(read, live, column);
  const staleNotice = <>{personal.notice}<LaunchesStaleNotice visible={staleLaneBoard} streamWord={streamWord} /></>;

  const rank = (column: AppHomeColumn, rows: readonly AppHomeCoin[]) => ({
    group: JSON.stringify(["launches", column, choices[column], limit, personal.key]),
    order: JSON.stringify(rows.map(homeCoinKey)), paused: held?.column === column,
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
        pop: pops.get(key) ?? null, arrival: glow.rows.get(column)?.has(stat) ? glow.seq : undefined, inactive: isInactive(column, stat), observe,
        standout: standout[index], inLane: true,
      });
    });
  };

  if (personal.failed) return <div role="tabpanel" aria-label="Launches">{personal.notice}</div>;

  const laneSelector = <Seg aria-label="Lane" fit onValueChange={(next) => {
    pickPinnedLane(lanePanel.current, () => home.pickLane(next));
    release();
    setFiltersOpen(null);
  }} size="sm" value={lane} items={LANE_ITEMS} />;

  if (view === "grid") {
    const rows = visible(lane);
    const cards = rowsOf(lane, "grid", rows);
    const status = filtered.status(lane);
    const display = laneDisplay(lane, status, board, personal, cards.length);
    const state = gridState(cards.length > 0, status.current && !personal.waiting, status.failed);
    return <div aria-label="Launches" className={styles.lanePanel} onFocus={(event) => revealBelowPinnedBar(event.currentTarget, event.target)} ref={lanePanel} role="tabpanel">
      <div className={`gc-tabs ${styles.laneSwitch}`}>{laneSelector}</div>
      {staleNotice}
      <LaunchesFilterFailure failed={status.active && status.failed} fetching={status.fetching}
        hasRows={state === "rows"} lane={LANE_WORD[lane]} onRetry={status.retry} stale={status.stale} />
      {state === "rows" ? <DesktopCoinGrid label={LANE_WORD[lane]} ranking={{ ...rank(lane, rows), controls: {
        onPointerMove: (event) => { if (mouse(event)) hold(lane, IDLE_RELEASE_MS); },
        onPointerLeave: (event) => { if (mouse(event)) release(); },
      } }}>{cards}</DesktopCoinGrid> : null}
      {state === "empty" ? <HomeGridEmpty title={display.empty} /> : null}
      <ListEnd key={lane} label="Loading more coins" more={hasMore(lane)} onMore={onMore} shown={limit} />
      {state === "loading" ? <SkeletonRows label={`Loading ${LANE_WORD[lane]}`} /> : null}
      {state === "failed" ? <p className={`k-row-sub ${styles.note}`} role="alert">{launchesEmpty(lane, status, board)}</p> : null}
      <Retry key={`retry:${lane}`} failed={!status.active && canRetryLaunches(read.isError, state !== "failed", staleLaneBoard)}
        fetching={status.fetching} name="Launches" onRetry={status.retry} />
    </div>;
  }

  return <div aria-label="Launches" className={`${styles.lanePanel} ${styles.laneList}`}
    onFocus={(event) => revealBelowPinnedBar(event.currentTarget, event.target)} ref={lanePanel} role="tabpanel">
    <div className={`${styles.laneSwitch} ${styles.compactSwitch}`}>{laneSelector}</div>
    {staleNotice}
    <div className={styles.lanes}>
      {APP_HOME_COLUMNS.map((column) => {
        const rows = visible(column);
        const status = filtered.status(column);
        return (
          <div className={styles.lane} data-current={column === lane} key={column}
            onPointerLeave={(event) => { if (mouse(event)) release(); }}
            onPointerMove={(event) => { if (mouse(event)) hold(column, IDLE_RELEASE_MS); }}>
            <DesktopLane
              arrival={glow.rows.has(column) ? glow.seq : undefined}
              {...laneDisplay(column, status, board, personal, rows.length)}
              filter={laneFilterOf(column, home.choice(column))}
              failed={status.failed}
              filtersOpen={filtersOpen === column}
              hidden={UNBACKED_FIELDS[column]}
              lane={column}
              notice={<LaunchesFilterFailure failed={status.active && status.failed} fetching={status.fetching}
                hasRows={rows.length > 0} lane={LANE_WORD[column]} onRetry={status.retry} stale={status.stale} />}
              onFilterChange={(next, changed) => home.setChoice(column, nextLaneChoice(column, home.choice(column), next, changed))}
              onFiltersOpenChange={(open) => {
                // Keep the filter trigger visible if the board switches to one lane while it is open.
                if (open && column !== lane) home.pickLane(column);
                setFiltersOpen(open ? column : null);
              }}
              title={LANE_WORD[column]}
            >
              {rows.length ? <RankMotion {...rank(column, rows)}>
                {rowsOf(column, "list", rows).map((node, index) => {
                  const row = rows[index]!;
                  const key = homeCoinKey(row);
                  const stat = statKey(row.coin_type);
                  const inactive = isInactive(column, stat);
                  return <div data-list-row={key} data-list-lane={column} data-stat={stat} inert={inactive} key={key} ref={inactive ? undefined : observe}>{node}</div>;
                })}
              </RankMotion> : null}
            </DesktopLane>
          </div>
        );
      })}
    </div>
    <div className={styles.wideEnd}>
      <ListEnd label="Loading more coins" more={APP_HOME_COLUMNS.some(hasMore)} onMore={onMore} shown={limit} />
    </div>
    <div className={styles.compactEnd}>
      <ListEnd key={lane} label="Loading more coins" more={hasMore(lane)} onMore={onMore} shown={limit} />
    </div>
    <Retry failed={canRetryLaunches(read.isError, APP_HOME_COLUMNS.every(hasLane), staleLaneBoard)} fetching={read.fetchStatus !== "idle"} name="Launches" onRetry={read.refetch} />
  </div>;
}

function Retry(props: ComponentProps<typeof HomeRetry>) {
  return <div className={styles.retry}><HomeRetry {...props} /></div>;
}

/** A list of Home rows outside the lanes (Trending): rows in one column, or cards. */
function CoinList({ label, rows, view, figuresOf, changeOf, pops, ctx, loading, empty, rankGroup, showEmptyDance = false }: Readonly<{
  label: string;
  rows: readonly TrendingCoin[];
  view: DesktopView;
  figuresOf: (coin: AppHomeCoin) => LiveFigures;
  /** The move each row's change shows, when it is not the live figure's own (a timeframe's move). */
  changeOf?: Parameters<typeof listStandouts>[2];
  pops: ReadonlyMap<string, TradePop>;
  ctx: DesktopListContext;
  loading: boolean;
  empty: ReactNode;
  showEmptyDance?: boolean;
  rankGroup?: string;
}>) {
  const held = useRankHold(rows, homeCoinKey);
  const rankedGrid = view === "grid" && rankGroup !== undefined;
  const shown = rankedGrid ? held.rows : rows;
  const standouts = listStandouts(rows, figuresOf, changeOf);
  const nodes = shown.map((row) => {
    const key = homeCoinKey(row);
    if (!("activity" in row)) {
      const coin = rankedHomeCoinView(row, ctx.nowMs);
      return view === "grid"
        ? <DesktopCoinCard coin={coin} inactive={held.inactive.has(key)} key={key} onQuickBuy={() => {}} quickBuy={null} />
        : <DesktopCoinRow coin={coin} key={key} lane={rankedHomeColumn(row)} onQuickBuy={() => {}} quickBuy={null} />;
    }
    return coinNode(row, view, { ...ctx, column: followingColumn(row), figures: figuresOf(row),
      inactive: rankedGrid && held.inactive.has(key), pop: pops.get(key) ?? null, standout: standouts.get(key) });
  });
  if (shown.length === 0) {
    if (!loading && showEmptyDance && typeof empty === "string" && empty) return <HomeGridEmpty title={empty} />;
    // A list with nothing in it yet is not the same as a list with nothing in it. The first gets the
    // rows' own shape, so the reader sees how much is coming and the rows land where the bars stood;
    // the second gets the sentence that says why it is empty.
    return loading
      ? <SkeletonRows label={`Loading ${label}`} />
      : <p className={`k-row-sub ${styles.note}`} role="status">{empty}</p>;
  }
  return view === "grid"
    ? <DesktopCoinGrid label={label} ranking={rankGroup ? {
      group: rankGroup, order: JSON.stringify(shown.map(homeCoinKey)), paused: held.paused, controls: held.controls,
    } : undefined}>{nodes}</DesktopCoinGrid>
    : <div aria-label={label} className={styles.list} role="list">{nodes.map((node, index) => <div key={rows[index] ? homeCoinKey(rows[index]) : index} role="listitem">{node}</div>)}</div>;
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
 * Trending: the timeframe and the Following chip over the list. With the chip off, the Home read's
 * coins; on, only the coins the traders you follow bought. Both draw the same table and grid.
 */
export function TrendingPanel({ following, signedOut, onFollowing, onWindow, onAll, live, ...props }: TrendingProps & Readonly<{
  /** The Following chip is on (and the viewer is not signed out). */
  following: boolean;
  signedOut: boolean;
  /** The chip's press: on or off, or sign-in when signed out. */
  onFollowing: () => void;
  onWindow: (window: TrendingWindow) => void;
  /** Back to every coin (the empty Following list's action). */
  onAll: () => void;
}>) {
  // Following reads 1h or 24h only: it shows the one covering the pick, which stays saved for the full list.
  const shown = following ? followingWindow(props.window) : props.window;
  const unavailable = new Set<TrendingWindow>(following ? FOLLOWING_UNAVAILABLE : []);
  return <div aria-label="Trending" className="tr" role="tabpanel">
    <div className="tr-ctl">
      <Seg aria-label="Timeframe" fit onValueChange={onWindow} size="sm" value={shown}
        items={TRENDING_WINDOWS.map((frame) => {
          const off = unavailable.has(frame);
          return { value: frame, label: frame, "aria-label": off ? `${SPOKEN_WINDOW[frame]}, not with Following` : SPOKEN_WINDOW[frame], disabled: off };
        })} />
      <FollowingChip on={following} onPress={onFollowing} signedOut={signedOut} />
    </div>
    {following ? <FollowedCoins {...props} window={shown} onAll={onAll} /> : <AllTrending {...props} live={live} />}
  </div>;
}

/**
 * Every trending coin over the picked window (1m to 24h) in the chosen order, live. The list view is the board's table,
 * whose change, Volume and Market cap headers pick the same sort as Filters' chips; reaching the end
 * reads a longer page, up to 50.
 */
function AllTrending({ board, view, window, tradeHistory, filter, presses, onMore, live, ...ctx }: TrendingProps) {
  const sort = viewSort(view, ctx.home.sort, ctx.home.headerSort);
  const limit = Math.min(HOME_PAGE_MAX, shownRows("trending", presses));
  const page = useTrendingPage(window, sort, limit, live, ctx.trading);
  const { rows, entries } = page;
  const { figuresOf, pops } = useRowFigures(rows, { window, nowMs: ctx.nowMs, rankMetrics: page.rankMetrics, tradeHistory });
  const kept = entries.filter((row) => passesTrendingFilter(filter, row, figuresOf));
  // Gainers and the List's header sorts rank by the figure the column shows: a coin with none (no move
  // in this window, no stat yet) sorts last, and a column where no coin has one falls back to Trending.
  const figure = (row: (typeof kept)[number], by: string) => "activity" in row ? rankFigure(row, figuresOf(row), by, window, ctx.nowMs) : null;
  const shownSort = shownTrendingSort(kept, sort, figure);
  const ordered = trendingRows(kept, shownSort, figure);
  return <>
    <TrendingDetailsNotice stale={page.rankStale} visible={page.failed && kept.some((row) => !("activity" in row))} />
    <TrendingList board={board} ctx={ctx} empty={trendingEmpty(entries.length > 0, page.failed && !page.shownRank)} figuresOf={figuresOf}
      label={`Trending coins, ${SPOKEN_WINDOW[window]}`} loading={page.loading} motionVersion={page.motionVersion} ordered={ordered} pops={pops}
      rankGroup={`${window}:${sort}:${page.motionVersion}`} showEmptyDance={!page.retry && !page.pending} sort={shownSort} sortable={sortableHeaders(kept, figure)} view={view} window={window} />
    <ListEnd key={JSON.stringify([window, sort, filter])} label="Loading more coins" more={page.more} onMore={onMore} pending={page.pending}
      retry={page.retry} shown={limit} waiting={page.waiting} />
  </>;
}

/** The List headers that can sort: a column with no figure on any row stays a plain label until one does. */
function sortableHeaders<T>(rows: readonly T[], figure: (row: T, by: string) => number | null): ReadonlySet<TrendingColumn> {
  return new Set<TrendingColumn>(HEADER_KEYS.filter((key) => shownTrendingSort(rows, HEADER_SORTS[key], figure) === HEADER_SORTS[key]));
}

/**
 * Trending with the Following chip on: the coins the traders you follow bought over 1 h or 24 h, live,
 * in the chosen order (Trending: the most traded first, as the Volume header says); the end shows more.
 */
function FollowedCoins({ board, view, window, tradeHistory, filter, presses, onMore, onAll, ...ctx }: Omit<TrendingProps, "live"> & Readonly<{ onAll: () => void }>) {
  const sort = viewSort(view, ctx.home.sort, ctx.home.headerSort);
  const want = shownRows("trending", presses);
  const read = useFollowingRows(followingWindow(window));
  const { figuresOf, pops } = useRowFigures(read.all, { window, nowMs: ctx.nowMs, tradeHistory });
  const kept = read.all.filter((row) => passesTabFilter(filter, rangeFigures(row, figuresOf(row))));
  const figure = (row: (typeof kept)[number], by: string) => followedFigure(row, figuresOf(row), by, window, ctx.nowMs);
  const shownSort = shownTrendingSort(kept, sort, figure);
  const ordered = followedOrder(kept, shownSort, figure);
  const empty = read.state === "none" || read.state === "quiet" ? read.state : null;
  return <>
    {empty ? <FollowingEmpty onAll={onAll} why={empty} />
      : <TrendingList board={board} ctx={ctx} empty={read.state === "failed" ? <FollowingFailed error={read.error} /> : "No match"} figuresOf={figuresOf}
        label={`Coins your traders bought, ${SPOKEN_WINDOW[window]}`} loading={read.state === "loading"} ordered={ordered.slice(0, want)} pops={pops}
        rankGroup={`following:${window}:${sort}`} sort={shownSort} sortable={sortableHeaders(kept, figure)} view={view} window={window} />}
    <ListEnd key={JSON.stringify([window, sort, filter, "following"])} label="Loading more coins" more={kept.length > want || read.unread} onMore={onMore}
      pending={read.pending} retry={read.retryMore} shown={want} />
    <Retry key={read.callsign} failed={read.state === "failed"} fetching={read.fetching} name="Following" onRetry={read.refetch} />
  </>;
}

/** Trending's rows as the board's table (List) or cards (Grid), the same for every coin and for the followed ones. */
function TrendingList({ ordered, board, view, window, figuresOf, pops, ctx, label, loading, empty, rankGroup, sort, sortable, motionVersion = 0, showEmptyDance = false }: Readonly<{
  ordered: readonly TrendingCoin[];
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
  /** The order the rows are in, after falling back to Trending when no row has the picked figure. */
  sort: string;
  sortable: ReadonlySet<TrendingColumn>;
  motionVersion?: number;
  showEmptyDance?: boolean;
}>) {
  const other = OTHER_WINDOW[window];
  const sortedHeader = headerOfSort(sort);
  const boardLinks = useMemo(() => new Map(
    board ? APP_HOME_COLUMNS.flatMap((column) => board[column].map((row) => [statKey(row.coin_type), row.links] as const)) : [],
  ), [board]);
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
    if (!("activity" in row)) return rankedTrendingRow(row, index + 1, ctx.nowMs);
    const figures = figuresOf(row);
    const coin = homeCoinView(row, figures, { column: followingColumn(row), hot: false, nowMs: ctx.nowMs, standout: standouts?.get(homeCoinKey(row)), ...(figures.asOfMs === null ? {} : { tick: figures.asOfMs }) });
    const buy = rowBuy(row, ctx.home.quick, ctx.nowMs, ctx.trading, ctx.balances);
    if (buy) buys.set(coin.key, buy);
    return {
      ...trendingRow({
        row, coin, rank: index + 1, timeframe: window, figures, other: figuresOf(row, other),
        quickBuy: buy?.pill ?? null, busy: ctx.home.buys.busy.has(homeCoinKey(row)), pop: pops.get(homeCoinKey(row)), nowMs: ctx.nowMs,
      }),
      quickSell: sellable(buy) ? ctx.quickSell(row.coin_type) : undefined,
    };
  });
  const { wait, onBodyHeight } = useTrendingWait(tableRows, view === "list" && loading);
  if (tableRows.length > 0 || wait) {
    return <DesktopTrending label={label} liquidity motionVersion={motionVersion} other={other} rows={tableRows}
      sort={sortedHeader ? { key: sortedHeader, asc: false } : null} sortable={sortable} timeframe={window} wait={wait} onBodyHeight={onBodyHeight}
      onQuickBuy={(coin, dialog) => { const buy = buys.get(coin.key); if (buy) ctx.tap(buy, coin, dialog); }}
      onSort={(key) => { if (sortable.has(key)) ctx.home.setHeaderSort(headerPress(ctx.home.sort, ctx.home.headerSort, key as HeaderSortColumn)); }} />;
  }
  return <CoinList changeOf={changeOf} ctx={ctx} empty={empty} figuresOf={figuresOf} label={label} loading={loading} pops={pops} rankGroup={rankGroup}
    rows={cards} showEmptyDance={showEmptyDance} view={view} />;
}

/** Whether a Trending entry passes the tab's Filters; a ranked-only entry has only its volume. */
function passesTrendingFilter(filter: TabFilter, row: ReturnType<typeof useTrendingPage>["entries"][number], figuresOf: (coin: AppHomeCoin) => LiveFigures): boolean {
  return "activity" in row
    ? passesTabFilter(filter, rangeFigures(row, figuresOf(row)))
    : passesTabFilter(filter, { mc: null, vol: row.metrics.volume_complete ? row.metrics.volume_usd : null });
}

/** An empty Trending list's one line. */
function trendingEmpty(filtered: boolean, failed: boolean): string {
  if (filtered) return "No match";
  return failed ? "Trending did not load" : "Nothing trending yet";
}

/**
 * The table's shape as the reader last saw it. While a new sort or timeframe loads with no rows,
 * the table waits in that shape, so its header and height hold still.
 */
function useTrendingWait(rows: readonly DesktopTrendingRow[], loading: boolean) {
  const [lastShape, setLastShape] = useState<TrendingWait | null>(null);
  // Kept here, not in the table, so it outlives the table (grid view, "No match") in between.
  const [height, setHeight] = useState(0);
  const shape = rows.length > 0 ? trendingShape(rows, true) : null;
  if (shape && JSON.stringify(shape) !== JSON.stringify(lastShape)) setLastShape(shape);
  const wait = rows.length === 0 && loading && lastShape ? { ...lastShape, height } : undefined;
  return { wait, onBodyHeight: setHeight };
}
