"use client";

import clsx from "clsx";
import { PaidPlaces, PaidTrending } from "#web/components/blast-ui/blocks/home/PaidMark.tsx";

import { endFirstTap } from "#web/lib/first-tap.ts";
import { useIdlePreparation } from "#web/components/blast-ui/RouteFeedback.tsx";
import { useKitSheetHandle } from "#web/components/blast-ui/kit/KitSheet.tsx";
import { initialListContent, useListContent } from "#web/components/blast-ui/list-restoration.ts";
import { memo, useDeferredValue, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from "react";

import { phoneHomeLanes } from "#web/lib/live-stream/home-start.ts";
import { APP_HOME_COLUMNS, type AppHome as AppHomeRead, type AppHomeCoin, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_PAGE_DEFAULT, HOME_PAGE_MAX } from "@blast/core/modules/social/contracts/home.ts";
import { KitDefs } from "#web/components/blast-ui/kit/icons-coin.tsx";
import type { HeldFigures, Standouts, TradePop } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import type { QuickSellControl } from "#web/components/blast-ui/blocks/home/portfolio/PortfolioSell.tsx";
import type { PhoneCoin, PhoneLane } from "#web/components/blast-ui/blocks/home/phone/coin.ts";
import { ANY, TRENDING_SORT } from "#web/components/blast-ui/blocks/home/phone/home-filters.ts";
import { LanePill } from "#web/components/blast-ui/blocks/home/phone/LanePill.tsx";
import { PhoneCoinCard } from "#web/components/blast-ui/blocks/home/phone/PhoneCoinCard.tsx";
import { PhoneCoinRow, type PhoneCoinRowProps } from "#web/components/blast-ui/blocks/home/phone/PhoneCoinRow.tsx";
import { FiltersOn } from "#web/components/blast-ui/blocks/home/FiltersOn.tsx";
import { trendingRanges } from "#web/components/blast-ui/blocks/home/money-range.ts";
import { PhoneFilterSheet } from "#web/components/blast-ui/blocks/home/phone/PhoneFilterSheet.tsx";
import { usePublishHeaderExtras } from "#web/components/blast-ui/header-extras.tsx";
import type { PriceStatus } from "#web/components/blast-ui/service-status.ts";
import { PhoneListCard } from "#web/components/blast-ui/blocks/home/phone/PhoneListCard.tsx";
import { useScrollAway } from "#web/components/blast-ui/use-scroll-away.ts";
import { useTabMotion, type TabMotion } from "#web/components/blast-ui/kit/UnderlineTabs.tsx";
import { PhoneTabs, type PhoneHomeTab, type PhoneTabsFilter } from "#web/components/blast-ui/blocks/home/phone/PhoneTabs.tsx";
import { filterLabel, orderLabel, TRENDING_SORTS, trendingSortOf, type RankedListKey } from "#web/components/blast-ui/blocks/home/trending-orders.ts";
import { PART_LISTS, type ColumnPart, type RowList } from "#web/components/blast-ui/blocks/home/launch-columns.ts";
import { TrendingBar } from "#web/components/blast-ui/blocks/home/TrendingBar.tsx";
import { RankMotion } from "#web/components/blast-ui/blocks/home/RankMotion.tsx";
import { HeldNews } from "#web/components/blast-ui/blocks/home/HeldNews.tsx";
import { useRankHold, type RankRead } from "#web/components/blast-ui/blocks/home/use-rank-hold.ts";
import type { PortfolioSummaryState } from "#web/components/blast-ui/portfolio.ts";
import { useNow } from "#web/components/presale-pages/presales-client.ts";

import { homeCoinKey } from "../coin-home/home-model";
import { useOpenSignIn } from "../SignInGate";
import { usePaidLanes, usePaidMarks } from "./use-paid-lanes";
import { usePersonalLanes } from "./use-personal-lanes";
import { useLaunchFilters, useLaunchSwitches, type LaunchSelection } from "./LaunchFilters";
import { useFilteredLaunches } from "./use-filtered-launches";
import { byOwnWorth, followedOrder, followingColumn } from "./app-home-following";
import { statKey, type Trail } from "./app-home-live";
import {
  APP_HOME_TABS, followingWindow, LANE_WORD, liveFigures, NO_CHOICE, NO_TAB_FILTER, type LaneChoice, type LiveFigures, type QuickPay, type TabFilter, type TrendingWindow,
} from "./app-home-model";
import { ageRow, laneFiltersOn, passesTrendingFilter, trendingFiltersOn, withAge, withRange } from "./tab-filters";
import { useTrendingFreshness } from "./use-home-freshness.ts";
import { canRetryLaunches, HomeRetry, LaunchesFilterFailure } from "./HomeRetry";
import { choiceOn, homeCoinView, laneStandouts, listStandouts, ownFigures, phoneFilterGroups, rankedHomeCoinView, rankedHomeColumn, sameWrittenRow } from "./home-coin-view";
import { partsOf } from "./list-parts";
import { ListEnd } from "./ListEnd";
import {
  chipSort, positionsWorth, rankedListOf, rowBuy, rowSell, trendingRows,
  type RowBuy,
} from "./phone-home-model";
import { FeedLive, useFeedLive } from "#web/components/blast-ui/blocks/home/feed-live.tsx";
import { useHomeBoard, useLaneHold, useVisibleArrivals, type HomeTradeHistory } from "./use-home-board";
import { useAnnounceTickerHint } from "./use-ticker-hint.ts";
import { useCoinBuy, type HomeController, type QuickBuys } from "./use-home-controller";
import { usePayBalances, useRowFigures } from "./use-home-rows";
import { useTrendingPage, type TrendingCoin } from "./use-trending-page.ts";
import { quickBuyPill, type QuickBuyTap } from "./use-quick-buy";
import { boardCoins } from "./desktop/desktop-home-model";
import { followedFigure, windowMove } from "./desktop/trending-rows";
import { LaunchEmpty, TrendingEmpty } from "./FollowingEmpty";
import { PersonalListEmpty, PersonalListFailed, PersonalListNotice } from "./PersonalList";
import { usePersonalRows, type Holdings, type OwnFilters } from "./use-personal-rows";
import { rankedBy, useRankedList, type BoardLanes } from "./use-ranked-list";
import { useTrendingFilters } from "./use-trending-filters";
import { useShellAction } from "#web/components/blast-ui/shell-actions.tsx";
import { swapToBuy, SwapHost, useSwap } from "./swap";
import { useShellPortfolioContext } from "../shell-portfolio-context";
import { usePortfolio, type PortfolioInput } from "./portfolio/index.ts";
import { HomePosts } from "./posts/HomePosts.tsx";
import { WalletHost } from "./wallet/index.ts";
import { usePhoneTicker } from "./use-phone-ticker.tsx";
import { PhoneFrame, QuickBuySheet } from "./PhoneFrame";
import styles from "./PhoneHome.module.css";

const LANES: readonly PhoneLane[] = APP_HOME_COLUMNS;

export type PhoneHomeProps = Readonly<{
  initial: AppHomeRead | null;
  /** When the server read `initial`, so a remount after a long stay still refetches a stale board. */
  initialAt: number;
  /** The display clock's start (the server time on first paint). */
  nowMs: number;
  trading: boolean;
  unreadPosts: boolean;
  home: HomeController;
  tap: QuickBuyTap;
  /** False until the width is known to be a phone's: the lane stream waits for it. */
  live: boolean;
}>;

/**
 * The phone Home: the header with the wallet, the open tab (Launches with its ticker and lane pill,
 * Trending with the lists inside it, or Posts) and the floating tab bar. Only the open tab is mounted, so only its
 * reads and live streams run.
 */
export function PhoneHome({ initial, initialAt, nowMs: serverNowMs, trading, home, live, unreadPosts, tap }: PhoneHomeProps) {
  useEffect(endFirstTap, []);
  const nowMs = useNow(serverNowMs, 30_000);
  const balances = usePayBalances();
  // The wallet pill and the wallet sheet's money: one live summary. Launches lends its live board, so a
  // held coin on it moves the total with the row; elsewhere the holdings price on their own stream.
  const [board, setBoard] = useState<LaneBoard | null>(null);
  const swap = useSwap({ guestPreview: true });
  const { refresh: traded } = useShellPortfolioContext();
  const { ticker, tradeHistory } = usePhoneTicker({ nowMs, live, home: {
    initial,
    onTopTen: home.openTopTen,
  } });
  useScrollAway("homeTop");
  // Off Launches, Swap reads its own rows while the reader picks a coin.
  const markets = useMemo(() => {
    const lanes = board?.board;
    return lanes ? () => boardCoins(lanes, board.figuresOf, nowMs).markets : undefined;
  }, [board, nowMs]);
  const onSwap = () => swap.open();
  useShellAction("openSwapBuy", (action) => swap.open(swapToBuy(action)));
  const switches = useLaunchSwitches(home);
  const portfolio = usePortfolio({
    quick: home.quick, quickBuys: home.quickBuys, tap, balances, trading,
    // Trending and Theses can plan a sale from their own row with the same screen clock.
    board: { board: board?.board ?? null, figuresOf: board?.figuresOf ?? liveFigures, nowMs },
    rowTrades: trading,
    filterPositions: switches.onlyHeld || (home.tab === "trending" && home.positions),
  });
  const worth = positionsWorth(portfolio);
  const personal = useLaunchFilters(switches, portfolio, useOpenSignIn(), worth);
  // Posts draws no row pops, so it keeps its own record of trades seen: seeing one there must not stop a tab that
  // does draw pops from showing it. It still moves the shared ticker and shares the trade identities.
  const [postsSeen] = useState<HomeTradeHistory["seen"]>(() => new Map());
  const postsHistory = { ...tradeHistory, seen: postsSeen };
  const tabMotion = useTabMotion();
  const shared = { tabMotion, home, nowMs, trading, tap, balances, portfolio: portfolio.state, quickSell: portfolio.quickSell, unreadPosts, onSwap, tradeHistory, ticker } as const;
  // The buys and sells in flight outlive a tab switch.
  return <>
    {home.tab === "launches" ? <LaunchesTab personal={personal} {...shared} initial={initial} initialAt={initialAt} live={live} onBoard={setBoard} />
      : home.tab === "trending" ? <TrendingTab {...shared} holdings={portfolio} worth={worth} initial={initial} initialAt={initialAt} live={live} />
        : <PhoneScreen tabMotion={tabMotion} filter={null} home={home} onFilter={() => undefined} onSwap={onSwap} portfolio={portfolio.state} ticker={ticker} unreadPosts={unreadPosts}>
          <HomePosts quickSell={portfolio.quickSell} balances={balances} frame="phone" home={home} latest={tradeHistory.latestTrade} nowMs={nowMs} onBuy={(buy, coin) => tap(buy, coin)} tradeHistory={postsHistory} trading={trading} />
        </PhoneScreen>}
    <SwapHost {...swap.host} markets={markets} onTraded={traded} />
    <QuickBuySheet />
    <WalletHost frame="phone" portfolio={portfolio.phone} sellAll={portfolio.sellAll} />
  </>;
}

type TabProps = Readonly<{
  tradeHistory: HomeTradeHistory;
  home: HomeController;
  nowMs: number;
  trading: boolean;
  tap: QuickBuyTap;
  balances: Readonly<Record<QuickPay, string>> | null;
  /** The live portfolio summary: the header's wallet pill. */
  portfolio: PortfolioSummaryState;
  /** A held coin's quick sell, for the grid cards' Sell. */
  quickSell: (row: AppHomeCoin) => QuickSellControl;
  tabMotion: TabMotion;
  unreadPosts: boolean;
  onSwap: () => void;
  /** The phone ticker every tab draws above its tabs row. */
  ticker: ReactNode;
}>;

type ScreenProps = Readonly<{
  home: HomeController;
  children: ReactNode;
  priceStatus?: PriceStatus;
  /** Above the tabs: the latest trade. */
  ticker: ReactNode;
  /** Floats over the screen with the tab bar: Launches' lane pill. */
  pill?: ReactNode;
  /** The tab's Filters sheet. */
  sheet?: ReactNode;
  /** The tab's own filters, on the row under the tabs. */
  filters?: ReactNode;
  tabMotion: TabMotion;
  filter: PhoneTabsFilter | null;
  onFilter: () => void;
  onSwap: () => void;
  portfolio: PortfolioSummaryState;
  unreadPosts: boolean;
}>;

/**
 * A tab press that had keyboard or screen-reader focus on the tabs row. Each tab mounts its own screen, so
 * the pressed tab unmounts: the next screen puts focus back on its selected tab. (Only one phone Home lives.)
 */
let tabFocusMoves = false;

/** The frame every tab shares: header, ticker, tabs row (sticky), the tab's list, and the floating bar. */
function PhoneScreen({ filters, tabMotion, home, children, priceStatus, ticker, pill, sheet, filter, onFilter, onSwap, portfolio, unreadPosts }: ScreenProps) {
  const [stuck, stuckAt] = useStuck();
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!tabFocusMoves) return;
    const selected = section.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (!selected) return;
    // The new tablist registers its buttons after mounting. Focusing before
    // Base UI assigns its tab stop makes the next arrow start at the wrong tab.
    const restore = () => {
      tabFocusMoves = false;
      selected.focus({ preventScroll: true });
    };
    if (selected.tabIndex === 0) return restore();
    const observer = new MutationObserver(() => {
      if (selected.tabIndex !== 0) return;
      observer.disconnect();
      restore();
    });
    observer.observe(selected, { attributeFilter: ["tabindex"] });
    return () => observer.disconnect();
  }, []);
  const openTab = (tab: PhoneHomeTab) => {
    // Only a new tab remounts the screen; pressing the selected one must not leave the flag set.
    tabFocusMoves = tab !== home.tab && (section.current?.contains(document.activeElement) ?? false);
    home.openTab(tab);
  };
  const feedLive = useFeedLive();
  usePublishHeaderExtras({ buy: null, prices: priceStatus });
  return <div className={clsx(styles.screen, pill && styles.paged)} data-kit="" data-phone-home="" data-feed-live={feedLive}>
    <KitDefs />
    <span aria-hidden="true" className={styles.sentinel} ref={stuckAt} />
    <PhoneFrame current="home" ticker={ticker} onSwap={onSwap} pill={pill} portfolio={portfolio} priceStatus={priceStatus}>
      <section className={styles.section} data-home-lists="" ref={section}>
        <PhoneTabs filters={filters}
          filter={filter} motion={tabMotion} onFilter={onFilter} onTab={openTab} onView={home.setView} stuck={stuck}
          tab={home.tab} tabs={APP_HOME_TABS} unread={{ posts: unreadPosts }} view={home.tab === "launches" ? home.view : null}
        />
        {children}
      </section>
      {sheet}
    </PhoneFrame>
  </div>;
}

/** The list passes under the tabs once the page's first line has left the top of the screen. */
function useStuck() {
  const [on, setOn] = useState(false);
  const [node, setNode] = useState<HTMLSpanElement | null>(null);
  useEffect(() => {
    if (!node || typeof IntersectionObserver !== "function") return;
    const observer = new IntersectionObserver(([entry]) => setOn(entry ? !entry.isIntersecting : false));
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return [on, setNode] as const;
}

type RowContext = Readonly<{
  column: AppHomeColumn;
  figures: LiveFigures;
  hot: boolean;
  nowMs: number;
  trail?: Trail;
  view: "list" | "grid";
  buy: RowBuy | null;
  quickBuys: QuickBuys;
  pop: TradePop | null;
  trending?: PhoneCoinRowProps["trending"];
  standout?: Standouts;
  /** The viewer's own figures, in a list of their positions. */
  held?: HeldFigures;
  pinned?: boolean;
  /** The row's or card's Sell; it shows only while the trader holds the coin. */
  quickSell?: QuickSellControl;
  onBuy: QuickBuyTap;
}>;

/** One coin as a list row or a grid card, from the read and its live figures. */
function coinNode(row: AppHomeCoin, context: RowContext) {
  return <PhoneBuyCoin key={homeCoinKey(row)} row={row} {...context} />;
}

const PhoneBuyCoin = memo(function PhoneBuyCoin({ row, column, figures, hot, nowMs, trail, view, buy, quickBuys, pop, trending, quickSell, pinned, onBuy, standout, held }: RowContext & Readonly<{ row: AppHomeCoin }>) {
  const { busy, bought } = useCoinBuy(quickBuys, homeCoinKey(row));
  const coin: PhoneCoin = homeCoinView(row, figures, { column, hot, nowMs, trail, standout, held });
  const onQuickBuy = () => { if (buy) onBuy(buy, coin); };
  const shared = { bought, busy, coin, onQuickBuy, pop, quickBuy: quickBuyPill(buy) } as const;
  return view === "grid"
    ? <PhoneCoinCard key={coin.key} pinned={pinned} quickSell={quickSell} {...shared} />
    : <PhoneCoinRow key={coin.key} lane={column} pinned={pinned} quickSell={quickSell} trending={trending} {...shared} />;
}, sameWrittenRow);

const NONE_HIDDEN: readonly ColumnPart[] = [];

/** A held place whose coin left: its buttons stay and do nothing. */
const nothing = () => {};

/** Launches: the board's three lanes (one shown, swipe or the pill for the others), live. */
/** The lane board as the Launches tab hands it up: no clock, which only a sale plan reads and the screen adds. */
type LaneBoard = Omit<NonNullable<PortfolioInput["board"]>, "nowMs">;

function launchReadState(hasRows: boolean, status: ReturnType<ReturnType<typeof useFilteredLaunches>["status"]>) {
  if (hasRows) return { loading: false, error: null };
  if (status.failed) return { loading: false, error: status.active ? "Filters did not load" : "Home did not load" };
  return { loading: !status.current, error: null };
}

// Swipe frames change the thumb only. Reconcile the lanes once the swipe settles.
type MoveThumb = (position: number | null) => void;

function SwipePill({ lane, onLane, ref }: Readonly<{ lane: AppHomeColumn; onLane: (next: AppHomeColumn) => void; ref: Ref<MoveThumb> }>) {
  const [position, setPosition] = useState<number | null>(null);
  useImperativeHandle(ref, () => setPosition, []);
  return <LanePill lane={lane} onLane={onLane} position={position} />;
}

function LaunchesTab({ personal: selection, home, nowMs, trading, tap, balances, portfolio, quickSell, tabMotion, unreadPosts, onSwap, ticker, initial, initialAt, live: streaming, onBoard, tradeHistory }: TabProps & Readonly<{
  personal: LaunchSelection;
  initial: AppHomeRead | null;
  initialAt: number;
  live: boolean;
  /** Lends the live board to the portfolio while this tab is open. */
  onBoard: (board: LaneBoard | null) => void;
}>) {
  const lane = home.lane;
  const { choices } = home;
  const followed = useMemo(() => streaming ? phoneHomeLanes(lane) : [], [streaming, lane]);
  const { read, board, live, stats, staleLaneBoard, priceStatus, announcement, figuresOf, trades, paid, observe: observeBoard } = useHomeBoard({ initial, initialAt, nowMs, followed, tradeHistory });
  useAnnounceTickerHint(announcement);
  useEffect(() => onBoard({ board, figuresOf }), [onBoard, board, figuresOf]);
  useEffect(() => () => onBoard(null), [onBoard]);
  const filtered = useFilteredLaunches({ board, live, read, stats }, choices, selection.key, nowMs);
  const { personal, lanes: earned, figuresOf: rowFigures, pops, observe } = usePersonalLanes(selection, filtered, { figuresOf, pops: trades.pops, observe: observeBoard }, { nowMs, tradeHistory });
  const { lanes, seated } = usePaidLanes(earned, paid, selection, filtered.status, stats, nowMs);

  const { shown, ranks } = useLaneHold(lanes, home.view + lane, filtered.rankKey, lane);
  const paidKeys = usePaidMarks(seated, shown);
  useVisibleArrivals(live.arrivals, shown, ranks);
  const moveThumb = useRef<MoveThumb>(null);
  // Subscribe to the selected lane immediately. Mount its swipe neighbors at lower
  // priority so the first tap can interrupt that work. A swipe still renders them now.
  const idle = useIdlePreparation();
  const prepareNeighbors = useDeferredValue(streaming && idle);
  const [firstLane] = useState(lane);
  const [moved, setMoved] = useState(false);
  const laneIndex = APP_HOME_COLUMNS.indexOf(lane);
  const handle = useKitSheetHandle();
  const [sheet, setSheet] = useState(false);

  const choice = home.choice(lane);
  const on = choiceOn(lane, choice);
  const choose = (next: LaneChoice) => home.setChoice(lane, next);
  const list = home.view === "list";
  const page = (column: AppHomeColumn, index: number) => {
    const hidden = list ? home.leftOut(column, true) : NONE_HIDDEN;
    const noBuy = hidden.includes("buy");
    if (!moved && lane === firstLane && Math.abs(index - laneIndex) > (prepareNeighbors ? 1 : 0)) {
      return { key: column, hidden, label: LANE_WORD[column], rows: null };
    }
    const rows = shown[column];
    const figures = rows?.map((row) => rowFigures(row)) ?? [];
    const standout = rows ? laneStandouts(rows, figures) : [];
    return {
      key: column,
      hidden,
      label: LANE_WORD[column],
      top: <FiltersOn className={styles.filtersOn} filters={laneFiltersOn(column, choices[column], (next) => home.setChoice(column, next), filtered.status(column).notApplied)} />,
      empty: column === lane && rows?.length === 0 && status.current && !status.failed
        ? <LaunchEmpty column={column} filtered={status.active} home={home} personal={personal} /> : null,
      rows: rows?.length ? <RankMotion
        className={home.view === "grid" ? styles.gridRank : styles.listRank}
        group={JSON.stringify(["launches", column, home.view, choices[column], personal.key])}
        order={JSON.stringify(rows.map(homeCoinKey))}
        anchor={ranks[column].anchor} {...ranks[column].controls}
      >
        {rows.map((row, index) => {
          const key = homeCoinKey(row);
          // Keep the full swipe height before hydration without mounting
          // offscreen links, figures or buy controls in the first HTML.
          if (!streaming && home.view !== "grid" && index >= 12) {
            // RankMotion reads these same row IDs before the first live reorder.
            return <div key={key} className={styles.deferredRow} data-list-row={key} data-list-lane={column} inert />;
          }
          const stat = statKey(row.coin_type);
          const inactive = ranks[column].inactive.has(key);
          // An inert slot still needs its action line so the next Buy stays under the same finger.
          const buy = noBuy ? null : rowBuy(row, home.quick, nowMs, trading, balances);
          const sell = rowSell(buy) ? quickSell(row) : undefined;
          return <div data-list-row={key} data-list-lane={column} data-stat={stat} inert={inactive} key={key}
            ref={column === lane && !inactive ? observe : undefined}>{coinNode(row, {
            column, figures: figures[index]!, hot: row.hot ?? false, nowMs, trail: live.trails.get(stat), view: home.view, standout: standout[index], held: personal.heldOf && ownFigures(personal.heldOf(row.coin_type), false),
            buy, quickBuys: home.quickBuys,
            pinned: ranks[column].anchor?.key === key, quickSell: inactive && sell ? { ...sell, onSell: nothing } : sell,
            pop: pops.get(key) ?? null, onBuy: inactive ? nothing : tap,
          })}</div>;
        })}
      </RankMotion> : null,
    };
  };
  const rows = shown[lane];
  const status = filtered.status(lane);
  const { loading, error } = launchReadState(Boolean(rows?.length), status);
  const retry = <HomeRetry className={styles.retry} failed={!status.active && canRetryLaunches(read.isError, status.current || (rows?.length ?? 0) > 0, staleLaneBoard)}
    fetching={status.fetching} name="Launches" onRetry={status.retry} />;
  const pick = (next: AppHomeColumn) => { moveThumb.current?.(null); home.pickLane(next); };

  // `health` is about what to tell the trader, so it stays "live" while the lane is connecting,
  // recovering or parked by an offline phone. Motion needs the strict state, which `laneReady` is.
  // On a relay with no lane feed `live` is the pool fallback, which carries no such flag: there the
  // figures hold their leader rather than take turns on numbers we cannot prove are arriving.
  return <FeedLive live={"laneReady" in live && live.laneReady}><PhoneScreen
    tabMotion={tabMotion} unreadPosts={unreadPosts} onSwap={onSwap}
    filter={{ handle, "aria-label": `${LANE_WORD[lane]} filters${on ? ", set" : ""}`, on, open: sheet }}
    home={home}
    onFilter={() => setSheet((open) => !open)}
    portfolio={portfolio}
    priceStatus={priceStatus}
    filters={personal.controls}
    pill={<SwipePill lane={lane} onLane={pick} ref={moveThumb} />}
    sheet={<PhoneFilterSheet handle={handle}
      onOpenChange={setSheet}
      onReset={on ? () => choose(NO_CHOICE) : null}
      onRow={(key, value) => choose({ ...choice, rows: { ...choice.rows, [key]: value } })}
      open={sheet}
      marketCap={{ bounds: choice.rows, onChange: (rows) => choose({ ...choice, rows }) }}
      rows={phoneFilterGroups(lane).map((group) => ({ ...group, value: choice.rows[group.key] ?? ANY }))}
      tabs={APP_HOME_TABS}
      notApplied={status.notApplied}
      parts={list ? { column: lane, own: personal.heldOf && "gain", ...partsOf(home, lane, PART_LISTS, true) } : null}
      verified={{ on: choice.known, onChange: (known) => choose({ ...choice, known }) }}
    />}
    ticker={ticker}
  >
    <span className="vh" ref={announcement} role="status" />
    <div>{personal.notice}</div>
    <LaunchesFilterFailure failed={status.active && status.failed} fetching={status.fetching}
      hasRows={!!rows?.length} lane={LANE_WORD[lane]} onRetry={status.retry} partly={status.partly} stale={status.stale} />
    {personal.failed ? <div>{retry}</div> : <PaidPlaces keys={paidKeys}><div className={styles.lanes}>
      <HeldNews news={ranks[lane].news} />
      <PhoneListCard
        flush empty={personal.waiting ? null : error} heading="Launches" loading={loading || !!personal.waiting}
        onPage={(index) => pick(APP_HOME_COLUMNS[index] ?? lane)} onSwipe={(position) => {
          if (!moved && position !== laneIndex) setMoved(true);
          moveThumb.current?.(position);
        }}
        page={laneIndex} pages={LANES.map(page)} view={home.view} more={retry}
      />
    </div></PaidPlaces>}
  </PhoneScreen></FeedLive>;
}

/**
 * Trending under its bar: Trending in the Filters sheet's order, Movers or Most holders, live, over every coin or over
 * your own with Positions or Following on.
 */
function TrendingTab({ home, nowMs, trading, tap, balances, portfolio, holdings, worth, quickSell, tabMotion, unreadPosts, onSwap, ticker, live, tradeHistory, initial, initialAt }: TabProps & Readonly<{
  live: boolean;
  holdings: Holdings;
  worth?: string | null;
  initial: AppHomeRead | null;
  initialAt: number;
}>) {
  const { own, personal, shown, bar, onAll } = useTrendingFilters(home, { worth });
  const handle = useKitSheetHandle();
  const [sheet, setSheet] = useState(false);
  const sort = chipSort(home.sort);
  const ranked = rankedListOf(sort);
  const sorted = !ranked && sort !== "trending";
  const filter = home.tabFilters.trending;
  const setFilter = (next: TabFilter) => home.setTabFilter("trending", next);
  const filtersOn = trendingFiltersOn(filter, shown, setFilter);
  const on = sorted || filtersOn.length > 0;
  const shownList = trendingList(personal ? own : null, ranked);
  const list = { home, nowMs, trading, tap, balances, quickSell, tradeHistory, window: shown, sort, hidden: home.leftOut(shownList, true) };
  return <PhoneScreen
    tabMotion={tabMotion} unreadPosts={unreadPosts} onSwap={onSwap}
    filter={{ handle, "aria-label": filterLabel({ sorted: sorted ? orderLabel(TRENDING_SORTS, trendingSortOf(sort)) : undefined, rangeOn: filtersOn.length > 0 }), on, open: sheet }}
    home={home}
    onFilter={() => setSheet((open) => !open)}
    portfolio={portfolio}
    filters={<TrendingBar {...bar} filtersOn={filtersOn} frame="phone" />}
    ticker={ticker}
    sheet={<PhoneFilterSheet handle={handle}
      onOpenChange={setSheet} onSort={home.setSort}
      onReset={on ? () => { setFilter(NO_TAB_FILTER); if (sorted) home.setSort("trending"); } : null}
      onRow={(_, age) => setFilter(withAge(filter, age))}
      ranges={{ list: trendingRanges(shown), values: filter.ranges, onChange: (id, end, text) => setFilter(withRange(filter, id, end, text)) }}
      // Movers and Most holders have one order each.
      open={sheet} parts={{ column: shownList, own: ownIn(shownList, ranked), window: shown, ...partsOf(home, shownList, PART_LISTS, true) }} rows={[ageRow(filter)]} sort={ranked ? null : { ...TRENDING_SORT, value: sort }} tabs={APP_HOME_TABS}
    />}
  >
    {personal ? <PersonalCoins key={JSON.stringify(own)} {...list} holdings={holdings} onAll={onAll} own={own} />
      : ranked === "mostHeld" ? <MostHeldList {...list} initial={initial} initialAt={initialAt} live={live} />
        : ranked ? <RankedList {...list} board={null} list={ranked} live={live} /> : <TrendingList {...list} live={live} />}
  </PhoneScreen>;
}

/** Which list of rows stands under Trending: Launches' columns of the same name share its show and hide. */
function trendingList(own: OwnFilters | null, ranked: RankedListKey | null): RowList {
  if (own) return own.positions ? "positions" : "following";
  if (!ranked) return "trending";
  return ranked === "mostHeld" ? "holders" : "movers";
}

/** Movers keeps the move it ranks by, among the reader's own coins too. */
const ownIn = (list: RowList, ranked: RankedListKey | null) => list === "positions" && ranked === "gainers" ? "move" : undefined;

type TrendingListProps = Readonly<{
  /** What the rows leave out. */
  hidden: readonly ColumnPart[];
  quickSell: TabProps["quickSell"];
  home: HomeController;
  nowMs: number;
  trading: boolean;
  tap: QuickBuyTap;
  balances: Readonly<Record<QuickPay, string>> | null;
  tradeHistory: HomeTradeHistory;
  window: TrendingWindow;
  sort: string;
}>;

/** Every trending coin: ten rows, ten more as the reader reaches the end; a new timeframe or order starts again at ten. */
function TrendingList({ home, nowMs, trading, tap, balances, quickSell, tradeHistory, window, sort, hidden, live }: TrendingListProps & Readonly<{ live: boolean }>) {
  const order = `${window}:${sort}:${JSON.stringify(home.tabFilters.trending.ranges)}`;
  const [more, setMore] = useState(() => initialListContent("home-phone-trending", { order, limit: HOME_PAGE_DEFAULT }));
  useListContent("home-phone-trending", more, setMore);
  const limit = more.order === order ? more.limit : HOME_PAGE_DEFAULT;
  const page = useTrendingPage(window, sort, limit, live, trading);
  useTrendingFreshness(page);
  const { rows } = page;
  const { figuresOf, feedLive, pops, observe } = useRowFigures(rows, { trending: true, window, nowMs, rankMetrics: page.rankMetrics, tradeHistory });
  const filter = home.tabFilters.trending;
  const kept = page.entries.filter((row) => passesTrendingFilter(filter, row, figuresOf, nowMs));
  const ordered = trendingRows(kept, sort, (row) => "activity" in row ? windowMove(row, figuresOf(row), window, nowMs) : null);
  return <FeedLive live={feedLive}>
    <PaidTrending until={page.promoted} sourceRanks={page.sourceRanks} nowMs={Math.max(nowMs, page.promotionClock)}>
      <ListCard
        settledEmpty={page.data || page.shownRank ? <TrendingEmpty filtered={page.entries.length > 0} home={home} /> : null}
        empty={page.failed ? "Trending did not load" : null}
        figuresOf={figuresOf} observe={observe} heading="Trending" hidden={hidden} home={home} loading={page.loading} nowMs={nowMs} onBuy={tap} quickSell={quickSell} pops={pops}
        rankGroup={order} read={page.listRead} motionVersion={page.motionVersion} rows={ordered} trading={trading} window={window} balances={balances}
        more={<ListEnd
          key={order} label="Loading more coins"
          more={page.more}
          onMore={() => setMore({ order, limit: Math.min(HOME_PAGE_MAX, limit + HOME_PAGE_DEFAULT) })}
          pending={page.pending}
          retry={page.failed ? undefined : page.retry}
          shown={limit}
          waiting={page.waiting}
        />}
      />
    </PaidTrending>
    <HomeRetry className={styles.retry} key={order} failed={page.failed} fetching={page.pending} name="Trending" onRetry={page.refetch} waiting={page.waiting} />
  </FeedLive>;
}

/** How many rows a list that is all here opens with, and how many each reach of its end adds. */
const LISTED_FIRST = 20;
const LISTED_STEP = 10;

/** A growing list whose rows are kept for a return to Home; another `order` starts again at twenty. */
function useListed(order: string) {
  const [more, setMore] = useState(() => initialListContent("home-phone-listed", { order, want: LISTED_FIRST }));
  useListContent("home-phone-listed", more, setMore);
  const want = more.order === order ? more.want : LISTED_FIRST;
  return { want, onMore: () => setMore({ order, want: want + LISTED_STEP }) };
}

/** Movers or Most holders over every coin. */
function RankedList({ list, board, live, home, nowMs, trading, tap, balances, quickSell, tradeHistory, window, hidden }: TrendingListProps & Readonly<{ list: RankedListKey; board: BoardLanes | null; live: boolean }>) {
  const read = useRankedList(list, window, { live, trading, nowMs, tradeHistory, board });
  const filter = home.tabFilters.trending;
  const order = `${list}:${window}:${JSON.stringify(filter.ranges)}`;
  const { want, onMore } = useListed(order);
  const rows = read.rows.filter((row) => passesTrendingFilter(filter, row, read.figuresOf, nowMs));
  return <FeedLive live={read.feedLive}>
    <ListCard
      settledEmpty={<TrendingEmpty filtered={read.rows.length > 0} home={home} />} empty={read.failed ? `${read.name} did not load` : null}
      figuresOf={read.figuresOf} observe={read.observe} heading={read.name} hidden={hidden} home={home} loading={read.loading} nowMs={nowMs} onBuy={tap} quickSell={quickSell} pops={read.pops}
      rankGroup={order} read={{ whole: true, size: want }} rows={rows.slice(0, want)} trading={trading} window={window} balances={balances}
      more={<ListEnd key={order} label="Loading more coins" more={rows.length > want} onMore={onMore} pending={false} shown={want} />}
    />
    <HomeRetry className={styles.retry} key={order} failed={read.failed} fetching={read.fetching} name={read.name} onRetry={read.refetch} waiting={read.waiting} />
  </FeedLive>;
}

/** Most holders, with the launch board's coins: the public list leaves out the curves still filling. */
function MostHeldList({ initial, initialAt, ...props }: TrendingListProps & Readonly<{ initial: AppHomeRead | null; initialAt: number; live: boolean }>) {
  const { board } = useHomeBoard({ initial, initialAt, nowMs: props.nowMs, followed: NO_LANES, tradeHistory: props.tradeHistory, trackTrades: false });
  return <RankedList {...props} board={board} list="mostHeld" />;
}
const NO_LANES: readonly AppHomeColumn[] = [];

/** Your own coins, live, in the picked order (Trending: the most traded first). */
function PersonalCoins({ own, holdings, onAll, home, nowMs, trading, tap, balances, quickSell, tradeHistory, window, sort, hidden }: TrendingListProps & Readonly<{ own: OwnFilters; holdings: Holdings; onAll: () => void }>) {
  const read = usePersonalRows(followingWindow(window), own, holdings);
  const filter = home.tabFilters.trending;
  const order = `${read.name}:${window}:${sort}:${JSON.stringify(filter.ranges)}`;
  const { want, onMore } = useListed(order);
  const { figuresOf, feedLive, pops, observe } = useRowFigures(read.all, { trending: true, window, nowMs, tradeHistory });
  const ranked = rankedListOf(sort);
  // What theirs is worth takes the market cap's place, and is the list's own order.
  const heldOf = own.positions ? holdings.heldOf : undefined;
  const figure = (row: AppHomeCoin, by: string) => heldOf && byOwnWorth(by) ? heldOf(row.coin_type).usd : followedFigure(row, figuresOf(row), by, window, nowMs);
  const kept = read.all.filter((row) => passesTrendingFilter(filter, row, figuresOf, nowMs));
  const ordered = ranked ? rankedBy(kept, (row) => figure(row, ranked)) : followedOrder(kept, sort, figure);
  const why = read.state === "rows" || read.state === "loading" || read.state === "failed" ? null : read.state;
  return <FeedLive live={feedLive}>
    <PersonalListNotice key={`notice:${read.callsign}`} missing={read.missing} gap={read.gap} unlisted={read.unlisted} />
    {why ? <PersonalListEmpty missing={read.missing} onAll={onAll} why={why} /> : <ListCard
      settledEmpty={read.state === "rows" ? <TrendingEmpty filtered home={home} /> : null}
      empty={read.state === "failed" ? <PersonalListFailed name={read.name} error={read.error} /> : null}
      figuresOf={figuresOf} heldOf={heldOf} observe={observe} heading={read.name} hidden={hidden} home={home} loading={read.state === "loading"} nowMs={nowMs} onBuy={tap} quickSell={quickSell} pops={pops}
      rankGroup={`own:${read.callsign}:${order}`} read={{ whole: !read.pending, size: want }} rows={ordered.slice(0, want)} trading={trading} window={window} balances={balances}
      more={<ListEnd
        key={order} label="Loading more coins"
        more={ordered.length > want || read.unread}
        onMore={onMore}
        pending={read.pending}
        retry={read.retryMore}
        shown={want}
      />}
    />}
    <HomeRetry className={styles.retry} key={`retry:${read.callsign}`} failed={read.failed} fetching={read.fetching} name={read.name} onRetry={read.refetch} />
  </FeedLive>;
}

/** One list of Home rows (Trending, or the coins your traders bought), each drawn in its own lane's style. */
function ListCard({ heading, hidden, rows, observe, figuresOf, heldOf, window, pops, home, nowMs, trading, balances, quickSell, onBuy, loading, empty, settledEmpty, more, rankGroup, read, motionVersion = 0 }: Readonly<{
  quickSell: TabProps["quickSell"];
  heading: string;
  hidden: readonly ColumnPart[];
  observe?: ReturnType<typeof useRowFigures>["observe"];
  rows: readonly TrendingCoin[];
  figuresOf: (coin: AppHomeCoin) => LiveFigures;
  /** The coins are the viewer's: their rows show what theirs are worth. */
  heldOf?: Holdings["heldOf"];
  /** Rank moves only within the selected timeframe. */
  window: TrendingWindow;
  pops: ReadonlyMap<string, TradePop>;
  home: HomeController;
  nowMs: number;
  trading: boolean;
  balances: Readonly<Record<QuickPay, string>> | null;
  onBuy: QuickBuyTap;
  loading: boolean;
  empty: ReactNode;
  settledEmpty?: ReactNode;
  more?: ReactNode;
  rankGroup: string;
  read: RankRead;
  motionVersion?: number;
}>) {
  const { rows: shown, controls, inactive, anchor, news } = useRankHold(rows, homeCoinKey, rankGroup, { read });
  // Its place now, also while the rows wait under a finger. A row that left the list has none.
  const places = new Map(rows.map((row, index) => [homeCoinKey(row), index + 1]));
  const standouts = listStandouts(rows, figuresOf, (row, figures) => windowMove(row, figures, window, nowMs));
  const noBuy = hidden.includes("buy");
  function content(row: TrendingCoin, key: string, rank: number | undefined) {
    if (!("activity" in row)) {
      return <PhoneCoinRow coin={rankedHomeCoinView(row, nowMs)} detailsPending trending={{ rank, blast: false }} key={key} lane={rankedHomeColumn(row)} onQuickBuy={() => {}} quickBuy={null} />;
    }
    const figures = figuresOf(row);
    const buy = noBuy ? null : rowBuy(row, home.quick, nowMs, trading, balances);
    const sell = rowSell(buy) ? quickSell(row) : undefined;
    return coinNode(row, {
      column: followingColumn(row), figures: figures.changeWindow === window ? figures : { ...figures, changeWindow: window, changeBps: null }, hot: false, nowMs, view: "list",
      trending: { rank, blast: row.launch_id !== null || row.presale_id !== null, byHolders: rankedListOf(home.sort) === "mostHeld" },
      pinned: anchor?.key === key, quickSell: inactive.has(key) && sell ? { ...sell, onSell: nothing } : sell,
      buy, quickBuys: home.quickBuys,
      pop: pops.get(key) ?? null, onBuy: inactive.has(key) ? nothing : onBuy, standout: standouts.get(key), held: heldOf && ownFigures(heldOf(row.coin_type), rankedListOf(home.sort) === "gainers"),
    });
  }
  const nodes = shown.map((row) => {
    const key = homeCoinKey(row);
    return <div data-list-row={key} data-stat={observe ? statKey(row.coin_type) : undefined}
      ref={inactive.has(key) ? undefined : observe} inert={inactive.has(key)} key={key}>{content(row, key, places.get(key))}</div>;
  });
  return <><HeldNews news={news} /><PhoneListCard empty={shown.length === 0 ? empty : null} heading={heading} loading={loading} more={more} view="list" pages={[{
    empty: !shown.length && !empty ? settledEmpty : null,
    key: heading,
    hidden,
    label: heading,
    rows: <RankMotion anchor={anchor} group={`${rankGroup}:${motionVersion}`} order={JSON.stringify(shown.map(homeCoinKey))} {...controls}>
      {nodes}
    </RankMotion>,
  }]} /></>;
}
