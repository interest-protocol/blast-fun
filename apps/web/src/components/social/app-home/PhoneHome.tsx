"use client";

import { PaidTrending } from "#web/components/blast-ui/blocks/home/PaidMark.tsx";

import { endFirstTap } from "#web/lib/first-tap.ts";
import { useIdlePreparation } from "#web/components/blast-ui/RouteFeedback.tsx";
import { useKitSheetHandle } from "#web/components/blast-ui/kit/KitSheet.tsx";
import { initialListContent, useListContent } from "#web/components/blast-ui/list-restoration.ts";
import { useQuery } from "@tanstack/react-query";
import { useDeferredValue, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from "react";

import { phoneHomeLanes } from "#web/lib/live-stream/home-start.ts";
import { APP_HOME_COLUMNS, type AppHome as AppHomeRead, type AppHomeCoin, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_PAGE_DEFAULT, HOME_PAGE_MAX } from "@blast/core/modules/social/contracts/home.ts";
import { KitDefs } from "#web/components/blast-ui/kit/icons-coin.tsx";
import type { Standouts, TradePop } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import type { QuickSellControl } from "#web/components/blast-ui/blocks/home/portfolio/PortfolioSell.tsx";
import type { PhoneCoin, PhoneLane } from "#web/components/blast-ui/blocks/home/phone/coin.ts";
import { ANY, TRENDING_SORT } from "#web/components/blast-ui/blocks/home/phone/home-filters.ts";
import { LanePill } from "#web/components/blast-ui/blocks/home/phone/LanePill.tsx";
import { PhoneCoinCard } from "#web/components/blast-ui/blocks/home/phone/PhoneCoinCard.tsx";
import { PhoneCoinRow, type PhoneCoinRowProps } from "#web/components/blast-ui/blocks/home/phone/PhoneCoinRow.tsx";
import { PhoneFilterSheet } from "#web/components/blast-ui/blocks/home/phone/PhoneFilterSheet.tsx";
import type { PriceStatus } from "#web/components/blast-ui/service-status.ts";
import { PhoneListCard } from "#web/components/blast-ui/blocks/home/phone/PhoneListCard.tsx";
import { useTabMotion, type TabMotion } from "#web/components/blast-ui/kit/UnderlineTabs.tsx";
import { PhoneTabs, type PhoneHomeTab, type PhoneTabsFilter } from "#web/components/blast-ui/blocks/home/phone/PhoneTabs.tsx";
import { PhoneTicker } from "#web/components/blast-ui/blocks/home/phone/PhoneTicker.tsx";
import { TrendingBar } from "#web/components/blast-ui/blocks/home/phone/TrendingBar.tsx";
import { RankMotion } from "#web/components/blast-ui/blocks/home/RankMotion.tsx";
import { useRankHold } from "#web/components/blast-ui/blocks/home/use-rank-hold.ts";
import { LAUNCH_PATH } from "#web/components/blast-ui/nav.ts";
import type { PortfolioSummaryState } from "#web/components/blast-ui/portfolio.ts";
import { useNow } from "#web/components/presale-pages/presales-client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { homeCoinKey } from "../coin-home/home-model";
import { useOpenSignIn } from "../SignInGate";
import { useLaunchFilters, useLaunchSwitches, type LaunchSelection } from "./LaunchFilters";
import { useFilteredLaunches } from "./use-filtered-launches";
import { appHomeQuery } from "./app-home-client";
import { followedOrder, followingColumn } from "./app-home-following";
import { statKey, type Trail } from "./app-home-live";
import {
  APP_HOME_TABS, FOLLOWING_UNAVAILABLE, followingWindow, LANE_WORD, LAUNCHES_WINDOW, liveFigures, NO_CHOICE, TRENDING_WINDOWS, type LaneChoice, type LiveFigures, type QuickPay, type TrendingWindow,
} from "./app-home-model";
import { canRetryLaunches, HomeRetry, LaunchesFilterFailure, TrendingDetailsNotice } from "./HomeRetry";
import { choiceOn, homeCoinView, laneStandouts, listStandouts, phoneFilterGroups, rankedHomeCoinView, rankedHomeColumn } from "./home-coin-view";
import { ListEnd } from "./ListEnd";
import {
  chipSort, filterLabel, rowBuy, rowSell, TICKER_MOVERS_FRESH_MS, tickerMovers, tickerTrade, trendingRows,
  type RowBuy,
} from "./phone-home-model";
import { FeedLive, useFeedLive } from "#web/components/blast-ui/blocks/home/feed-live.tsx";
import { useHomeBoard, useHomeMarketTicker, useHomeTradeHistory, useLaneHold, useVisibleArrivals, type HomeTradeHistory } from "./use-home-board";
import { useAnnounceTickerHint, useTickerHint } from "./use-ticker-hint.ts";
import { useCoinBuy, type HomeController, type QuickBuys } from "./use-home-controller";
import { useTapeNames } from "../buy-alerts/tape-names";
import { useKeptTrade } from "./use-kept-trade";
import { usePayBalances, useRowFigures } from "./use-home-rows";
import { useTrendingPage, type TrendingCoin } from "./use-trending-page.ts";
import { quickBuyPill, type QuickBuyTap } from "./use-quick-buy";
import { boardCoins } from "./desktop/desktop-home-model";
import { followedFigure, windowMove } from "./desktop/trending-rows";
import { FollowingFailed, LaunchEmpty, TrendingEmpty } from "./FollowingEmpty";
import { MyCoinsChip, MyCoinsNotice, PersonalListEmpty } from "./MyCoins";
import { useFollowingRows } from "./use-following-rows";
import { useTrendingFilters } from "./use-trending-filters";
import { SwapHost, useSwap } from "./swap";
import { useShellPortfolioContext } from "../shell-portfolio-context";
import { usePortfolio, type PortfolioInput } from "./portfolio/index.ts";
import { HomePosts } from "./posts/index.ts";
import { WalletHost } from "./wallet/index.ts";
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

function usePhoneMarkets({ initial, initialAt, nowMs, board, enabled }: Pick<PhoneHomeProps, "initial" | "initialAt" | "nowMs"> & {
  board: LaneBoard | null; enabled: boolean;
}) {
  const client = useAppQueryClient();
  const launchRead = useQuery({
    ...appHomeQuery(LAUNCHES_WINDOW),
    enabled: enabled && board?.board == null,
    refetchInterval: TICKER_MOVERS_FRESH_MS,
    initialData: initial?.window === LAUNCHES_WINDOW ? initial : undefined,
    initialDataUpdatedAt: initialAt,
  }, client);
  const read = board?.board ?? launchRead.data?.columns ?? null;
  const { markets, views } = useMemo(() => boardCoins(read, board?.figuresOf ?? liveFigures, nowMs), [read, board, nowMs]);
  // The other tabs share the cached Launches read for the header. Never show stale moves offline.
  const liveBoard = board?.board != null || nowMs - launchRead.dataUpdatedAt < TICKER_MOVERS_FRESH_MS;
  return { markets, views, liveBoard, answered: launchRead.data !== undefined };
}

/**
 * The phone Home: the header with the wallet, the open tab (Launches with its ticker and lane pill,
 * Trending with its Following chip, or Posts) and the floating tab bar. Only the open tab is mounted, so only its
 * reads and live streams run.
 */
export function PhoneHome({ initial, initialAt, nowMs: serverNowMs, trading, home, live, unreadPosts, tap }: PhoneHomeProps) {
  useEffect(endFirstTap, []);
  const nowMs = useNow(serverNowMs, 30_000);
  // The kept trade is held here, above the tabs; every board updates it through the history it hands back.
  const { history: tradeHistory, kept: keptTrade } = useKeptTrade(useHomeTradeHistory());
  useHomeMarketTicker(tradeHistory, live);
  // A trade by any public Blast account carries their callsign and face on the ticker.
  const tapeNames = useTapeNames();
  const balances = usePayBalances();
  // The wallet pill and the wallet sheet's money: one live summary. Launches lends its live board, so a
  // held coin on it moves the total with the row; elsewhere the holdings price on their own stream.
  const [board, setBoard] = useState<LaneBoard | null>(null);
  const swap = useSwap({ guestPreview: true });
  const { refresh: traded } = useShellPortfolioContext();
  const { markets, views, liveBoard, answered } = usePhoneMarkets({ initial, initialAt, nowMs, board,
    enabled: (live || swap.host.request !== null) && home.tab !== "launches" });
  const onSwap = () => swap.open();
  const switches = useLaunchSwitches(home.tab === "launches");
  const portfolio = usePortfolio({
    quick: home.quick, quickBuys: home.quickBuys, tap, balances, trading,
    // Trending and Theses can plan a sale from their own row with the same screen clock.
    board: { board: board?.board ?? null, figuresOf: board?.figuresOf ?? liveFigures, nowMs },
    rowTrades: trading,
    filterPositions: switches.onlyHeld,
  });
  const personal = useLaunchFilters(switches, portfolio, useOpenSignIn());
  // Posts draws no row pops, so it keeps its own record of trades seen: seeing one there must not stop a tab that
  // does draw pops from showing it. It still moves the shared ticker and shares the trade identities.
  const [postsSeen] = useState<HomeTradeHistory["seen"]>(() => new Map());
  const postsHistory = { ...tradeHistory, seen: postsSeen };
  // One ticker for every tab, so the tabs row keeps its place across tabs.
  // With no trade yet the slot carries the market instead: the coins moving now, and on a board the
  // read answered with nothing on it, the one thing to do. Until that read answers it stays the empty
  // slot it is today, so a cue never asks for a coin while coins are on their way.
  const trade = tickerTrade(keptTrade, tapeNames);
  // A market event the lane feed found (a coin bonding, a buy rush...) holds the pill for its moment.
  const hint = useTickerHint();
  // Named even while a trade holds the slot: a trade landing under a finger hands the slot back to
  // the quiet row, which must still have its coins to show (it costs one pass over the rows in view).
  const movers = useMemo(() => (liveBoard ? tickerMovers(views) : []), [liveBoard, views]);
  const ticker = (
    <PhoneTicker
      buy={tradeHistory.latestTrade || !movers.length ? trade : null}
      hint={hint}
      names={tapeNames}
      fresh={tradeHistory.latestTrade !== null}
      movers={movers}
      moversWindow={LAUNCHES_WINDOW}
      nowMs={nowMs}
      startHref={answered && views.length === 0 ? LAUNCH_PATH : undefined}
    />
  );
  const tabMotion = useTabMotion();
  const shared = { tabMotion, home, nowMs, trading, tap, balances, portfolio: portfolio.state, quickSell: portfolio.quickSell, unreadPosts, onSwap, tradeHistory, ticker } as const;
  // The buys and sells in flight outlive a tab switch.
  return <>
    {home.tab === "launches" ? <LaunchesTab personal={personal} {...shared} initial={initial} initialAt={initialAt} live={live} onBoard={setBoard} />
      : home.tab === "trending" ? <TrendingTab {...shared} live={live} />
        : <PhoneScreen tabMotion={tabMotion} filter={null} home={home} onFilter={() => undefined} onSwap={onSwap} portfolio={portfolio.state} ticker={ticker} unreadPosts={unreadPosts}>
          <HomePosts quickSell={portfolio.quickSell} balances={balances} frame="phone" home={home} nowMs={nowMs} onBuy={(buy, coin) => tap(buy, coin)} tradeHistory={postsHistory} trading={trading} />
        </PhoneScreen>}
    <SwapHost {...swap.host} markets={markets} onTraded={traded} />
    <QuickBuySheet />
    <WalletHost frame="phone" portfolio={portfolio.phone} />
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
  ticker?: ReactNode;
  /** Floats over the screen with the tab bar: Launches' lane pill. */
  pill?: ReactNode;
  /** The tab's Filters sheet. */
  sheet?: ReactNode;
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
function PhoneScreen({ personalControls, tabMotion, home, children, priceStatus, ticker, pill, sheet, filter, onFilter, onSwap, portfolio, unreadPosts }: ScreenProps & { personalControls?: ReactNode }) {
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
  return <div className={styles.screen} data-kit="" data-phone-home="" data-feed-live={feedLive}>
    <KitDefs />
    <PhoneFrame current="home" ticker={<div className={styles.tape}>{ticker}</div>} onSwap={onSwap} pill={pill} portfolio={portfolio} priceStatus={priceStatus}>
      <section className={styles.section} ref={section}>
        <span aria-hidden="true" className={styles.sentinel} ref={stuckAt} />
        <PhoneTabs personal={personalControls}
          filter={filter} motion={tabMotion} onFilter={onFilter} onTab={openTab} onView={home.setView} stuck={stuck}
          tab={home.tab} tabs={APP_HOME_TABS} unread={{ posts: unreadPosts }} view={home.tab === "launches" ? home.view : null}
        />
        {children}
      </section>
      {sheet}
    </PhoneFrame>
  </div>;
}

/** The tabs row is stuck once its resting place (the sentinel just above it) scrolls under the 48 px header. */
function useStuck() {
  const [on, setOn] = useState(false);
  const [node, setNode] = useState<HTMLSpanElement | null>(null);
  useEffect(() => {
    if (!node || typeof IntersectionObserver !== "function") return;
    const observer = new IntersectionObserver(([entry]) => setOn(entry ? !entry.isIntersecting && entry.boundingClientRect.top < 49 : false), { rootMargin: "-49px 0px 0px 0px" });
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
  arrival?: number;
  trending?: PhoneCoinRowProps["trending"];
  standout?: Standouts;
  pinned?: boolean;
  /** The row's or card's Sell; it shows only while the trader holds the coin. */
  quickSell?: QuickSellControl;
  onBuy: QuickBuyTap;
}>;

/** One coin as a list row or a grid card, from the read and its live figures. */
function coinNode(row: AppHomeCoin, context: RowContext) {
  return <PhoneBuyCoin key={homeCoinKey(row)} row={row} {...context} />;
}

function PhoneBuyCoin({ row, column, figures, hot, nowMs, trail, view, buy, quickBuys, pop, arrival, trending, quickSell, pinned, onBuy, standout }: RowContext & Readonly<{ row: AppHomeCoin }>) {
  const { busy, bought } = useCoinBuy(quickBuys, homeCoinKey(row));
  const model = homeCoinView(row, figures, { column, hot, nowMs, trail, standout, ...(figures.asOfMs === null ? {} : { tick: figures.asOfMs }) });
  // Unlike desktop, the compact chart has no period label. Never pair a daily fallback with an hourly move.
  const coin: PhoneCoin = trending && model.sparkPeriod !== figures.changeWindow
    ? { ...model, spark: undefined, sparkPeriod: undefined } : model;
  const onQuickBuy = () => { if (buy) onBuy(buy, coin); };
  const shared = { bought, busy, coin, onQuickBuy, pop, quickBuy: quickBuyPill(buy) } as const;
  return view === "grid"
    ? <PhoneCoinCard expanded key={coin.key} pinned={pinned} quickSell={quickSell} {...shared} />
    : <PhoneCoinRow arrival={arrival} key={coin.key} lane={column} pinned={pinned} quickSell={quickSell} trending={trending} {...shared} />;
}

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

function LaunchesTab({ personal, home, nowMs, trading, tap, balances, portfolio, quickSell, tabMotion, unreadPosts, onSwap, ticker, initial, initialAt, live: streaming, onBoard, tradeHistory }: TabProps & Readonly<{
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
  const { read, board, live, stats, staleLaneBoard, priceStatus, announcement, figuresOf, trades, observe } = useHomeBoard({ initial, initialAt, nowMs, followed, tradeHistory });
  useAnnounceTickerHint(announcement);
  useEffect(() => onBoard({ board, figuresOf }), [onBoard, board, figuresOf]);
  useEffect(() => () => onBoard(null), [onBoard]);
  const filtered = useFilteredLaunches({ board, live, read, stats }, choices, personal.key);
  const lanes = personal.filter(filtered.lanes);

  const { shown, ranks } = useLaneHold(lanes, home.view + lane, filtered.rankKey);
  useVisibleArrivals(live.arrivals, shown);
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
  const page = (column: AppHomeColumn, index: number) => {
    if (!moved && lane === firstLane && Math.abs(index - laneIndex) > (prepareNeighbors ? 1 : 0)) {
      return { key: column, label: LANE_WORD[column], rows: null };
    }
    const rows = shown[column];
    const figures = rows?.map((row) => figuresOf(row)) ?? [];
    const standout = rows ? laneStandouts(rows, figures) : [];
    return {
      key: column,
      label: LANE_WORD[column],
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
          const buy = rowBuy(row, home.quick, nowMs, trading, balances);
          const sell = rowSell(buy) ? quickSell(row) : undefined;
          return <div data-list-row={key} data-list-lane={column} data-stat={stat} inert={inactive} key={key}
            ref={column === lane && !inactive ? observe : undefined}>{coinNode(row, {
            column, figures: figures[index]!, hot: row.hot ?? false, nowMs, trail: live.trails.get(stat), view: home.view, standout: standout[index],
            buy, quickBuys: home.quickBuys,
            pinned: ranks[column].anchor?.key === key, quickSell: inactive && sell ? { ...sell, onSell: () => {} } : sell,
            pop: trades.pops.get(key) ?? null, onBuy: inactive ? () => {} : tap,
          })}</div>;
        })}
      </RankMotion> : null,
    };
  };
  const rows = shown[lane];
  const status = filtered.status(lane);
  const { loading, error } = launchReadState(Boolean(rows?.length), status);
  const pick = (next: AppHomeColumn) => { moveThumb.current?.(null); home.pickLane(next); };

  // `health` is about what to tell the trader, so it stays "live" while the lane is connecting,
  // recovering or parked by an offline phone. Motion needs the strict state, which `laneReady` is.
  // On a relay with no lane feed `live` is the pool fallback, which carries no such flag: there the
  // figures hold their leader rather than take turns on numbers we cannot prove are arriving.
  return <FeedLive live={"laneReady" in live && live.laneReady}><PhoneScreen
    tabMotion={tabMotion} unreadPosts={unreadPosts} onSwap={onSwap}
    filter={{ handle, "aria-label": filterLabel("launches", on, lane, home.sort), on, open: sheet }}
    home={home}
    onFilter={() => setSheet((open) => !open)}
    portfolio={portfolio}
    priceStatus={priceStatus}
    personalControls={personal.controls}
    pill={<SwipePill lane={lane} onLane={pick} ref={moveThumb} />}
    sheet={<PhoneFilterSheet handle={handle}
      onOpenChange={setSheet}
      onReset={on ? () => choose(NO_CHOICE) : null}
      onRow={(key, value) => choose({ ...choice, rows: { ...choice.rows, [key]: value } })}
      open={sheet}
      marketCap={{ bounds: choice.rows, onChange: (rows) => choose({ ...choice, rows }) }}
      rows={phoneFilterGroups(lane).map((group) => ({ ...group, value: choice.rows[group.key] ?? ANY }))}
      tabs={APP_HOME_TABS}
      verified={{ on: choice.known, onChange: (known) => choose({ ...choice, known }) }}
    />}
    ticker={ticker}
  >
    <span className="vh" ref={announcement} role="status" />
    {personal.notice}
    <LaunchesFilterFailure failed={status.active && status.failed} fetching={status.fetching}
      hasRows={!!rows?.length} lane={LANE_WORD[lane]} onRetry={status.retry} stale={status.stale} />
    {!personal.failed && <div className={styles.lanes}>
      <PhoneListCard
        flush empty={personal.waiting ? null : error} heading="Launches" loading={loading || !!personal.waiting}
        onPage={(index) => pick(APP_HOME_COLUMNS[index] ?? lane)} onSwipe={(position) => {
          if (!moved && position !== laneIndex) setMoved(true);
          moveThumb.current?.(position);
        }}
        page={laneIndex} pages={LANES.map(page)} view={home.view}
      />
    </div>}
    <HomeRetry className={styles.retry} failed={!status.active && canRetryLaunches(read.isError, status.current || (rows?.length ?? 0) > 0, staleLaneBoard)}
      fetching={status.fetching} name="Launches" onRetry={status.retry} />
  </PhoneScreen></FeedLive>;
}

/**
 * Trending: the Home read's coins over the picked window (1m to 24h), in the Filters sheet's order, live. With the
 * Following chip on, the same list holds only the coins the traders you follow bought.
 */
function TrendingTab({ home, nowMs, trading, tap, balances, portfolio, quickSell, tabMotion, unreadPosts, onSwap, ticker, live, tradeHistory }: TabProps & Readonly<{ live: boolean }>) {
  const { personal, shown, chips } = useTrendingFilters(home);
  const { following, myCoins, signedOut, onFollowing, onMyCoins } = chips;
  const handle = useKitSheetHandle();
  const [sheet, setSheet] = useState(false);
  const sort = chipSort(home.sort);
  const on = sort !== "trending";
  const list = { home, nowMs, trading, tap, balances, quickSell, tradeHistory, window: shown, sort };
  return <PhoneScreen
    tabMotion={tabMotion} unreadPosts={unreadPosts} onSwap={onSwap}
    filter={{ handle, "aria-label": filterLabel("trending", on, home.lane, sort), on, open: sheet }}
    home={home}
    onFilter={() => setSheet((open) => !open)}
    portfolio={portfolio}
    ticker={ticker}
    sheet={<PhoneFilterSheet handle={handle}
      onOpenChange={setSheet} onReset={on ? () => home.setSort("trending") : null} onSort={home.setSort}
      open={sheet} sort={{ ...TRENDING_SORT, value: sort }} tabs={APP_HOME_TABS}
    />}
  >
    <TrendingBar
      following={{ on: following, signedOut, onPress: onFollowing }}
      myCoins={<MyCoinsChip on={myCoins} signedOut={signedOut} onPress={onMyCoins} />}
      onTimeframe={home.setTrendingWindow} timeframe={shown} timeframes={TRENDING_WINDOWS} unavailable={personal ? FOLLOWING_UNAVAILABLE : undefined} />
    {personal ? <FollowedList key={myCoins ? "mine" : "traders"} {...list} /> : <TrendingList {...list} live={live} />}
  </PhoneScreen>;
}

type TrendingListProps = Readonly<{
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
function TrendingList({ home, nowMs, trading, tap, balances, quickSell, tradeHistory, window, sort, live }: TrendingListProps & Readonly<{ live: boolean }>) {
  const order = `${window}:${sort}`;
  const [more, setMore] = useState(() => initialListContent("home-phone-trending", { order, limit: HOME_PAGE_DEFAULT }));
  useListContent("home-phone-trending", more, setMore);
  const limit = more.order === order ? more.limit : HOME_PAGE_DEFAULT;
  const page = useTrendingPage(window, sort, limit, live, trading);
  const { rows } = page;
  const { figuresOf, feedLive, pops, observe } = useRowFigures(rows, { trending: true, window, nowMs, rankMetrics: page.rankMetrics, tradeHistory });
  const ordered = trendingRows(page.entries, sort, (row) => "activity" in row ? windowMove(row, figuresOf(row), window, nowMs) : null);
  return <FeedLive live={feedLive}>
    <TrendingDetailsNotice stale={page.rankStale} visible={page.compact.length > 0 && page.failed} />
    <PaidTrending until={page.promoted} sourceRanks={page.sourceRanks} nowMs={Math.max(nowMs, page.promotionClock)}>
      <ListCard
        settledEmpty={page.data || page.shownRank ? <TrendingEmpty home={home} /> : null}
        empty={page.failed ? "Trending did not load" : null}
        figuresOf={figuresOf} observe={observe} heading="Trending" home={home} loading={page.loading} nowMs={nowMs} onBuy={tap} quickSell={quickSell} pops={pops}
        rankGroup={order} motionVersion={page.motionVersion} rows={ordered} trading={trading} window={window} balances={balances}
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

/** The Following list's first rows, and how many each reach of its end adds. */
const FOLLOWED_FIRST = 20;
const FOLLOWED_STEP = 10;

/**
 * The coins the traders you follow bought, in the Filters sheet's order (Trending: the most traded first),
 * live; a new timeframe or order starts again at twenty.
 */
function FollowedList({ home, nowMs, trading, tap, balances, quickSell, tradeHistory, window, sort }: TrendingListProps) {
  const order = `${home.myCoins ? "mine" : "traders"}:${window}:${sort}`;
  const [more, setMore] = useState(() => initialListContent("home-phone-following", { order, want: FOLLOWED_FIRST }));
  useListContent("home-phone-following", more, setMore);
  const want = more.order === order ? more.want : FOLLOWED_FIRST;
  const read = useFollowingRows(followingWindow(window), home.myCoins);
  const name = home.myCoins ? "My coins" : "Following";
  const failure = home.myCoins ? "My coins didn’t load" : <FollowingFailed error={read.error} />;
  const { figuresOf, feedLive, pops, observe } = useRowFigures(read.all, { trending: true, window, nowMs, tradeHistory });
  const ordered = followedOrder(read.all, sort, (row, by) => followedFigure(row, figuresOf(row), by, window, nowMs));
  const empty = read.state === "none" || read.state === "quiet" ? read.state : null;
  return <FeedLive live={feedLive}>
    {home.myCoins && <MyCoinsNotice key={read.callsign} missing={read.missing} partial={read.failed && read.all.length > 0} />}
    {empty ? <PersonalListEmpty mine={home.myCoins} missing={read.missing} onAll={() => home.setFollowing(false)} why={empty} window={followingWindow(window)} /> : <ListCard
      empty={read.state === "failed" ? failure : null}
      figuresOf={figuresOf} observe={observe} heading={name} home={home} loading={read.state === "loading"} nowMs={nowMs} onBuy={tap} quickSell={quickSell} pops={pops}
      rankGroup={`following:${read.callsign}:${order}`} rows={ordered.slice(0, want)} trading={trading} window={window} balances={balances}
      more={<ListEnd
        key={order} label="Loading more coins"
        more={read.all.length > want || read.unread}
        onMore={() => setMore({ order, want: want + FOLLOWED_STEP })}
        pending={read.pending}
        retry={read.retryMore}
        shown={want}
      />}
    />}
    <HomeRetry className={styles.retry} key={read.callsign} failed={read.failed} fetching={read.fetching} name={name} onRetry={read.refetch} />
  </FeedLive>;
}

/** One list of Home rows (Trending, or the coins your traders bought), each drawn in its own lane's style. */
function ListCard({ heading, rows, observe, figuresOf, window, pops, home, nowMs, trading, balances, quickSell, onBuy, loading, empty, settledEmpty, more, rankGroup, motionVersion = 0 }: Readonly<{
  quickSell: TabProps["quickSell"];
  heading: string;
  observe?: ReturnType<typeof useRowFigures>["observe"];
  rows: readonly TrendingCoin[];
  figuresOf: (coin: AppHomeCoin) => LiveFigures;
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
  motionVersion?: number;
}>) {
  const { rows: shown, controls, inactive, anchor } = useRankHold(rows, homeCoinKey, rankGroup);
  const standouts = listStandouts(rows, figuresOf, (row, figures) => windowMove(row, figures, window, nowMs));
  function content(row: TrendingCoin, key: string, rank: number) {
    if (!("activity" in row)) {
      return <PhoneCoinRow coin={rankedHomeCoinView(row, nowMs)} detailsPending trending={{ rank, blast: false }} key={key} lane={rankedHomeColumn(row)} onQuickBuy={() => {}} quickBuy={null} />;
    }
    const figures = figuresOf(row);
    const buy = rowBuy(row, home.quick, nowMs, trading, balances);
    const sell = rowSell(buy) ? quickSell(row) : undefined;
    return coinNode(row, {
      column: followingColumn(row), figures: figures.changeWindow === window ? figures : { ...figures, changeWindow: window, changeBps: null }, hot: false, nowMs, view: "list",
      trending: { rank, blast: row.launch_id !== null || row.presale_id !== null },
      pinned: anchor?.key === key, quickSell: inactive.has(key) && sell ? { ...sell, onSell: () => {} } : sell,
      buy, quickBuys: home.quickBuys,
      pop: pops.get(key) ?? null, onBuy: inactive.has(key) ? () => {} : onBuy, standout: standouts.get(key),
    });
  }
  const nodes = shown.map((row, index) => {
    const key = homeCoinKey(row);
    return <div data-list-row={key} data-stat={observe ? statKey(row.coin_type) : undefined}
      ref={inactive.has(key) ? undefined : observe} inert={inactive.has(key)} key={key}>{content(row, key, index + 1)}</div>;
  });
  return <PhoneListCard empty={shown.length === 0 ? empty : null} heading={heading} loading={loading} more={more} view="list" pages={[{
    empty: !shown.length && !empty ? settledEmpty : null,
    key: heading,
    label: heading,
    rows: <RankMotion anchor={anchor} group={`${rankGroup}:${motionVersion}`} order={JSON.stringify(shown.map(homeCoinKey))} {...controls}>
      {nodes}
    </RankMotion>,
  }]} />;
}
