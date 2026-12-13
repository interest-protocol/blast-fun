"use client";

import { useKitSheetHandle } from "#web/components/blast-ui/kit/KitSheet.tsx";
import { useListContent } from "#web/components/blast-ui/list-restoration.ts";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { APP_HOME_COLUMNS, type AppHome as AppHomeRead, type AppHomeCoin, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_PAGE_DEFAULT, HOME_PAGE_MAX } from "@blast/core/modules/social/contracts/home.ts";
import { KitDefs } from "#web/components/blast-ui/kit/icons-coin.tsx";
import type { Standouts, TradePop } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import type { QuickSellControl } from "#web/components/blast-ui/blocks/home/portfolio/PortfolioSell.tsx";
import type { PhoneCoin, PhoneLane } from "#web/components/blast-ui/blocks/home/phone/coin.ts";
import { ANY, TRENDING_SORT } from "#web/components/blast-ui/blocks/home/phone/home-filters.ts";
import { LanePill } from "#web/components/blast-ui/blocks/home/phone/LanePill.tsx";
import { PhoneCoinCard } from "#web/components/blast-ui/blocks/home/phone/PhoneCoinCard.tsx";
import { PhoneCoinRow } from "#web/components/blast-ui/blocks/home/phone/PhoneCoinRow.tsx";
import { PhoneFilterSheet } from "#web/components/blast-ui/blocks/home/phone/PhoneFilterSheet.tsx";
import { ServiceStatus } from "#web/components/blast-ui/ServiceStatus.tsx";
import type { PriceStatus } from "#web/components/blast-ui/service-status.ts";
import { AudioMenu } from "#web/components/blast-ui/AudioMenu.tsx";
import { useSoundSwitch } from "../settings/use-sound-switch";
import { PhoneHeader } from "#web/components/blast-ui/blocks/home/phone/PhoneHeader.tsx";
import { PhoneListCard } from "#web/components/blast-ui/blocks/home/phone/PhoneListCard.tsx";
import { PhoneProfileMenu } from "#web/components/blast-ui/blocks/home/phone/PhoneProfileMenu.tsx";
import { useViewerAvatar } from "./use-viewer-avatar.ts";
import { PhoneQuickBuySheet } from "#web/components/blast-ui/blocks/home/phone/PhoneQuickBuySheet.tsx";
import { PhoneTabBar } from "#web/components/blast-ui/blocks/home/phone/PhoneTabBar.tsx";
import type { TabMotion } from "#web/components/blast-ui/blocks/home/UnderlineTabs.tsx";
import { PhoneTabs, type PhoneHomeTab, type PhoneTabsFilter } from "#web/components/blast-ui/blocks/home/phone/PhoneTabs.tsx";
import { PhoneTicker } from "#web/components/blast-ui/blocks/home/phone/PhoneTicker.tsx";
import { isQuickAmount } from "#web/components/blast-ui/blocks/home/quick-preset.ts";
import { TrendingBar } from "#web/components/blast-ui/blocks/home/phone/TrendingBar.tsx";
import { RankMotion } from "#web/components/blast-ui/blocks/home/RankMotion.tsx";
import { useRankHold } from "#web/components/blast-ui/blocks/home/use-rank-hold.ts";
import { HOME_PATH, LAUNCH_PATH, NOTIFICATIONS_PATH, profilePath } from "#web/components/blast-ui/nav.ts";
import type { PortfolioSummaryState } from "#web/components/blast-ui/portfolio.ts";
import { useShellAction, useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useNow } from "#web/components/presale-pages/presales-client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";

import { homeCoinKey } from "../coin-home/home-model";
import { useUnreadNotifications } from "../notifications/use-unread-notifications";
import { useWarmProfile } from "../use-warm-profile";
import { useOpenSignIn, useSignInGate, useSocialViewer } from "../SignInGate";
import { useLaunchFilters, useLaunchSwitches, type LaunchSelection } from "./LaunchFilters";
import { useFilteredLaunches } from "./use-filtered-launches";
import { appHomeQuery } from "./app-home-client";
import { followedOrder, followingColumn } from "./app-home-following";
import { statKey, type Trail } from "./app-home-live";
import {
  APP_HOME_TABS, DEFAULT_QUICK_AMOUNT, FOLLOWING_UNAVAILABLE, followingWindow, LANE_EMPTY_WORD, LANE_WORD, LAUNCHES_WINDOW, liveFigures, NO_CHOICE, quickAmountOf, TRENDING_WINDOWS, type LaneChoice, type LiveFigures, type QuickPay, type TrendingWindow,
} from "./app-home-model";
import { canRetryLaunches, HomeRetry, LaunchesFilterFailure, TrendingDetailsNotice } from "./HomeRetry";
import { choiceOn, homeCoinView, laneStandouts, listStandouts, phoneFilterGroups, rankedHomeCoinView, rankedHomeColumn } from "./home-coin-view";
import { ListEnd } from "./ListEnd";
import {
  chipSort, filterLabel, launchHoldings, phoneWallet, quickBuySheetView, rowBuy, rowSell, TICKER_MOVERS_FRESH_MS, tickerMovers, tickerTrade, trendingRows,
  type RowBuy,
} from "./phone-home-model";
import { FeedLive } from "#web/components/blast-ui/blocks/home/feed-live.tsx";
import { useHomeBoard, useHomeMarketTicker, useHomeTradeHistory, useLaneHold, useVisibleArrivals, type HomeTradeHistory } from "./use-home-board";
import { useCoinBuy, type HomeController, type QuickBuys } from "./use-home-controller";
import { shellWallet } from "../use-shell-portfolio";
import { useAccountSwitchPending, useHeaderAccountState } from "../use-header-account-state";
import { HomeWalletSwitcher } from "../AccountSwitchItems";
import { useTapeNames } from "../buy-alerts/tape-names";
import { useKeptTrade } from "./use-kept-trade";
import { useHomeTradingPortfolio, useHomeHeaderWallet } from "./use-trading-portfolio";
import { usePayBalances, useRowFigures } from "./use-home-rows";
import { useTrendingPage, type TrendingCoin } from "./use-trending-page.ts";
import { quickBuyPill, type QuickBuyTap } from "./use-quick-buy";
import { boardCoins } from "./desktop/desktop-home-model";
import { followedFigure, windowMove } from "./desktop/trending-rows";
import { FollowingEmpty, FollowingFailed } from "./FollowingEmpty";
import { useFollowingRows, useSignedOut } from "./use-following-rows";
import { SwapHost, useSwap } from "./swap";
import { useShellPortfolioContext } from "../shell-portfolio-context";
import { usePortfolio, type PortfolioInput } from "./portfolio/index.ts";
import { HomePosts } from "./posts/index.ts";
import { openWallet, useWalletSheetOpen, WalletHost } from "./wallet/index.ts";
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
 * Trending with its Following chip, or Posts) and the floating tab bar. Only the open tab is mounted, so only its
 * reads and live streams run.
 */
export function PhoneHome({ initial, initialAt, nowMs: serverNowMs, trading, home, live, unreadPosts, tap }: PhoneHomeProps) {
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
  const client = useAppQueryClient();
  const { refresh: traded } = useShellPortfolioContext();
  const launchRead = useQuery({
    ...appHomeQuery(LAUNCHES_WINDOW),
    enabled: swap.host.request !== null && home.tab !== "launches" && board?.board == null,
    initialData: initial?.window === LAUNCHES_WINDOW ? initial : undefined,
    initialDataUpdatedAt: initialAt,
  }, client);
  const read = board?.board ?? launchRead.data?.columns ?? null;
  const { markets, views } = useMemo(() => boardCoins(read, board?.figuresOf ?? liveFigures, nowMs), [read, board, nowMs]);
  // Off Launches the board is gone and this read no longer refreshes, so its figures are only the
  // market for as long as they are fresh. Past that the slot goes quiet rather than age in silence.
  const liveBoard = board?.board != null || nowMs - launchRead.dataUpdatedAt < TICKER_MOVERS_FRESH_MS;
  const onSwap = () => swap.open();
  const switches = useLaunchSwitches(home.tab === "launches");
  const portfolio = usePortfolio({
    quick: home.quick, quickBuys: home.quickBuys, tap, balances, trading,
    // The clock rides with the board, which is read nowhere else (`use-portfolio.tsx`).
    board: board ? { ...board, nowMs } : null,
    rowTrades: launchHoldings(trading, home),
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
  // The read, not the board: `useHomeBoard` puts an empty board up while its data is still out, and
  // this query observes that same key, so its data is the one thing that says the read came back.
  const answered = launchRead.data !== undefined;
  // Named even while a trade holds the slot: a trade landing under a finger hands the slot back to
  // the quiet row, which must still have its coins to show (it costs one pass over the rows in view).
  const movers = useMemo(() => (liveBoard ? tickerMovers(views) : []), [liveBoard, views]);
  const ticker = (
    <PhoneTicker
      buy={trade}
      names={tapeNames}
      fresh={tradeHistory.latestTrade !== null}
      movers={movers}
      moversWindow={LAUNCHES_WINDOW}
      nowMs={nowMs}
      startHref={answered && views.length === 0 ? LAUNCH_PATH : undefined}
    />
  );
  const tabMotion: TabMotion = useRef(null);
  const shared = { tabMotion, home, nowMs, trading, tap, balances, portfolio: portfolio.state, quickSell: portfolio.quickSell, unreadPosts, onSwap, tradeHistory, ticker } as const;
  // The buys and sells in flight outlive a tab switch.
  return <>
    {home.tab === "launches" ? <LaunchesTab personal={personal} {...shared} initial={initial} initialAt={initialAt} live={live} onBoard={setBoard} />
      : home.tab === "trending" ? <TrendingTab {...shared} live={live} />
        : <PhoneScreen tabMotion={tabMotion} filter={null} home={home} onFilter={() => undefined} onSwap={onSwap} portfolio={portfolio.state} ticker={ticker} unreadPosts={unreadPosts}>
          <HomePosts balances={balances} frame="phone" home={home} nowMs={nowMs} onBuy={(buy, coin) => tap(buy, coin)} tradeHistory={postsHistory} trading={trading} />
        </PhoneScreen>}
    <SwapHost {...swap.host} markets={markets} onTraded={traded} />
    <QuickBuySheet home={home} />
    <WalletHost frame="phone" portfolio={portfolio.phone} />
    {portfolio.runner}
  </>;
}

const PAY_OF = { SUI: "sui", USDC: "usdc" } as const;

/**
 * The footer amount opens the Quick Buy sheet. It sets
 * the amount and pay coin every ⚡ spends, saved in Home's quick-buy choice the desktop dock also
 * uses. A good amount saves as it is typed; closing with none keeps the last good one.
 */
function QuickBuySheet({ home }: Readonly<{ home: HomeController }>) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(home.quick.amount);
  const { amountsHidden } = useShellPrefs();
  const tradingPortfolio = useHomeTradingPortfolio();
  const atoms = tradingPortfolio?.balances ? { sui: tradingPortfolio.balances.sui.atoms, usdc: tradingPortfolio.balances.usdc.atoms } : null;
  const { pay } = home.quick;
  useShellAction("openQuickBuy", () => {
    setDraft(home.quick.amount);
    setOpen(true);
  });
  const wallet = tradingPortfolio ? shellWallet(tradingPortfolio) ?? null : null;
  const view = quickBuySheetView(draft, pay, wallet, atoms);
  const coin = pay === "sui" ? "SUI" : "USDC";
  const onAmount = (typed: string) => {
    const amount = quickAmountOf(typed).replace(/[^0-9.]/g, "");
    setDraft(amount);
    if (isQuickAmount(amount)) home.setQuick({ ...home.quick, amount });
  };
  const onCoin = (next: "SUI" | "USDC") => {
    const to = PAY_OF[next];
    if (to === pay) return;
    home.setPay(to);
    setDraft(home.quick.amounts?.[to] ?? DEFAULT_QUICK_AMOUNT[to]);
  };
  return <PhoneQuickBuySheet
    {...view}
    amount={draft}
    amountsHidden={amountsHidden}
    balances={amountsHidden ? { SUI: view.balances.SUI && HIDDEN_AMOUNT, USDC: view.balances.USDC && HIDDEN_AMOUNT } : view.balances}
    coin={coin}
    onAmount={onAmount}
    onCoin={onCoin}
    onOpenChange={(next) => {
      setOpen(next);
      if (!next) setDraft(home.quick.amount);
    }}
    open={open}
    receipt={amountsHidden ? null : view.receipt}
  />;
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
  quickSell: (coinType: string) => QuickSellControl;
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
function PhoneScreen({ tabMotion, home, children, priceStatus, ticker, pill, sheet, filter, onFilter, onSwap, portfolio, unreadPosts }: ScreenProps) {
  const viewer = useSocialViewer();
  const warmProfile = useWarmProfile();
  const avatar = useViewerAvatar();
  const { wallet: activeWallet, pending: walletPending } = useHomeHeaderWallet();
  const accountState = useHeaderAccountState(walletPending || (viewer.signedIn && portfolio.status === "loading"));
  const switchingWallet = useAccountSwitchPending();
  const gate = useSignInGate();
  const run = useShellActions();
  const { amountsHidden } = useShellPrefs();
  const walletOpen = useWalletSheetOpen();
  const unread = useUnreadNotifications().count > 0;
  const [over, setOver] = useState<HTMLDivElement | null>(null);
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
  const signIn = useOpenSignIn();
  const setSound = useSoundSwitch();
  return <div className={styles.screen} data-kit="" data-phone-home="">
    <KitDefs />
    <PhoneHeader
      status={<ServiceStatus corner prices={priceStatus} />}
      homeHref={HOME_PATH} onSignIn={signIn} onWallet={() => { if (!switchingWallet) openWallet(); }}
      accountState={accountState} switchingWallet={switchingWallet}
      walletSwitcher={<HomeWalletSwitcher activeWallet={activeWallet} />}
      wallet={accountState === "signed-in" ? phoneWallet(portfolio, amountsHidden) : null} walletOpen={walletOpen}
    />
    <div className={styles.tickerRow}>
      <div>{ticker}</div>
      <AudioMenu onToggle={setSound} />
    </div>
    <section className={styles.section} ref={section}>
      <span aria-hidden="true" className={styles.sentinel} ref={stuckAt} />
      <PhoneTabs
        filter={filter} motion={tabMotion} onFilter={onFilter} onTab={openTab} onView={home.setView} stuck={stuck}
        tab={home.tab} tabs={APP_HOME_TABS} unread={{ posts: unreadPosts }} view={home.tab === "launches" ? home.view : null}
      />
      {children}
    </section>
    {sheet}
    <div className={styles.over} ref={setOver}>
      {pill}
      <PhoneTabBar
        current="home" homeHref={HOME_PATH} launchHref={LAUNCH_PATH} onSearch={() => run("openSearch")} onSwap={onSwap} searchHref={HOME_PATH}
        profile={<PhoneProfileMenu
          container={over} notificationsHref={NOTIFICATIONS_PATH} unread={unread}
          onOpenChange={(open) => { if (open) warmProfile(); }}
          onQuickBuySettings={() => run("openQuickBuy")}
          onSignIn={accountState === "guest" ? signIn : undefined}
          avatar={avatar.src} avatarCard={avatar.card}
          pending={accountState === "loading" || accountState === "guest-pending"} switchingWallet={switchingWallet}
          profileHref={viewer.callsign ? profilePath(viewer.callsign) : gate.signInHref}
        />}
      />
    </div>
  </div>;
}

/** The tabs row is stuck once its resting place (the sentinel just above it) scrolls under the 60 px header. */
function useStuck() {
  const [on, setOn] = useState(false);
  const [node, setNode] = useState<HTMLSpanElement | null>(null);
  useEffect(() => {
    if (!node || typeof IntersectionObserver !== "function") return;
    const observer = new IntersectionObserver(([entry]) => setOn(entry ? !entry.isIntersecting && entry.boundingClientRect.top < 61 : false), { rootMargin: "-61px 0px 0px 0px" });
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
  showChart?: boolean;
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

function PhoneBuyCoin({ row, column, figures, hot, nowMs, trail, view, buy, quickBuys, pop, arrival, showChart, quickSell, pinned, onBuy, standout }: RowContext & Readonly<{ row: AppHomeCoin }>) {
  const { busy, bought } = useCoinBuy(quickBuys, homeCoinKey(row));
  const coin: PhoneCoin = homeCoinView(row, figures, { column, hot, nowMs, trail, standout, ...(figures.asOfMs === null ? {} : { tick: figures.asOfMs }) });
  const onQuickBuy = () => { if (buy) onBuy(buy, coin); };
  const shared = { bought, busy, coin, onQuickBuy, pop, quickBuy: quickBuyPill(buy) } as const;
  return view === "grid"
    ? <PhoneCoinCard key={coin.key} pinned={pinned} quickSell={quickSell} {...shared} />
    : <PhoneCoinRow arrival={arrival} key={coin.key} lane={column} pinned={pinned} quickSell={quickSell} showChart={showChart} {...shared} />;
}

function phoneLaunchesGridEmpty(column: AppHomeColumn, rows: readonly AppHomeCoin[] | null, status: { current: boolean; active: boolean }) {
  if (!status.current || rows?.length !== 0) return undefined;
  return status.active ? "No match" : LANE_EMPTY_WORD[column];
}

function phoneLaunchesPresentation(column: AppHomeColumn, view: HomeController["view"], rows: readonly AppHomeCoin[] | null,
  status: { active: boolean; current: boolean; failed: boolean }) {
  const emptyLane = !rows?.length;
  const failed = emptyLane && !status.current && status.failed;
  const loading = emptyLane && !status.current && !failed;
  const empty = failed ? (status.active ? "Filters did not load" : "Home did not load")
    : view === "list" && status.current && rows?.length === 0 ? (status.active ? "No match" : LANE_EMPTY_WORD[column]) : null;
  return { empty, loading };
}

/** Launches: the board's three lanes (one shown, swipe or the pill for the others), live. */
/** The lane board as the Launches tab hands it up: no clock, which only a sale plan reads and the screen adds. */
type LaneBoard = Omit<NonNullable<PortfolioInput["board"]>, "nowMs">;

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
  const followed = useMemo(() => streaming ? [lane] : [], [streaming, lane]);
  const { read, board, live, stats, staleLaneBoard, priceStatus, announcement, figuresOf, trades, observe } = useHomeBoard({ initial, initialAt, nowMs, followed, tradeHistory });
  useEffect(() => onBoard({ board, figuresOf }), [onBoard, board, figuresOf]);
  useEffect(() => () => onBoard(null), [onBoard]);
  const filtered = useFilteredLaunches({ board, live, read, stats }, choices, personal.key);
  const lanes = personal.filter(filtered.lanes);

  const { shown, ranks } = useLaneHold(lanes, home.view + lane, filtered.rankKey);
  const glow = useVisibleArrivals(live.arrivals, shown);
  const [position, setPosition] = useState<number | null>(null);
  const handle = useKitSheetHandle();
  const [sheet, setSheet] = useState(false);

  const choice = home.choice(lane);
  const on = choiceOn(lane, choice);
  const choose = (next: LaneChoice) => home.setChoice(lane, next);
  const page = (column: AppHomeColumn) => {
    const rows = shown[column];
    const figures = rows?.map((row) => figuresOf(row)) ?? [];
    const standout = rows ? laneStandouts(rows, figures) : [];
    return {
      key: column,
      label: LANE_WORD[column],
      emptyGridTitle: phoneLaunchesGridEmpty(column, rows, { ...filtered.status(column), active: filtered.status(column).active || personal.active }),
      rows: rows?.length ? <RankMotion
        className={home.view === "grid" ? styles.gridRank : undefined}
        group={JSON.stringify(["launches", column, home.view, choices[column], personal.key])}
        order={JSON.stringify(rows.map(homeCoinKey))}
        anchor={ranks[column].anchor} {...ranks[column].controls}
      >
        {rows.map((row, index) => {
          const key = homeCoinKey(row);
          const stat = statKey(row.coin_type);
          const inactive = ranks[column].inactive.has(key);
          // An inert slot still needs its action line so the next Buy stays under the same finger.
          const buy = rowBuy(row, home.quick, nowMs, trading, balances);
          const sell = rowSell(buy) ? quickSell(row.coin_type) : undefined;
          return <div data-list-row={key} data-list-lane={column} data-stat={stat} inert={inactive} key={key}
            ref={column === lane && !inactive ? observe : undefined}>{coinNode(row, {
            column, figures: figures[index]!, hot: row.hot ?? false, nowMs, trail: live.trails.get(stat), view: home.view, standout: standout[index],
            buy, quickBuys: home.quickBuys,
            pinned: ranks[column].anchor?.key === key, quickSell: inactive && sell ? { ...sell, onSell: () => {} } : sell,
            pop: trades.pops.get(key) ?? null, arrival: glow.rows.get(column)?.has(stat) ? glow.seq : undefined, onBuy: inactive ? () => {} : tap,
          })}</div>;
        })}
      </RankMotion> : null,
    };
  };
  const rows = shown[lane];
  const status = filtered.status(lane);
  const { empty, loading } = phoneLaunchesPresentation(lane, home.view, rows, { ...status, active: status.active || personal.active });
  const pick = (next: AppHomeColumn) => { setPosition(null); home.pickLane(next); };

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
    pill={<LanePill arrival={glow.rows.has("new") ? glow.seq : 0} lane={lane} onLane={pick} position={position} />}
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
    {personal.controls}
    {personal.notice}
    <LaunchesFilterFailure failed={status.active && status.failed} fetching={status.fetching}
      hasRows={!!rows?.length} lane={LANE_WORD[lane]} onRetry={status.retry} stale={status.stale} />
    {!personal.failed && <div className={styles.lanes}>
      <PhoneListCard
        flush empty={personal.waiting ? null : empty} heading="Launches" loading={loading || !!personal.waiting}
        onPage={(index) => pick(APP_HOME_COLUMNS[index] ?? lane)} onSwipe={setPosition}
        page={APP_HOME_COLUMNS.indexOf(lane)} pages={LANES.map(page)} view={home.view}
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
function TrendingTab({ home, nowMs, trading, tap, balances, portfolio, tabMotion, unreadPosts, onSwap, ticker, live, tradeHistory }: TabProps & Readonly<{ live: boolean }>) {
  const window = home.trendingWindow;
  const handle = useKitSheetHandle();
  const [sheet, setSheet] = useState(false);
  const sort = chipSort(home.sort);
  const signedOut = useSignedOut();
  const signIn = useOpenSignIn();
  // Signed out, the chip is off whatever was saved; pressing it signs in.
  const following = home.following && !signedOut;
  const on = sort !== "trending";
  // Following reads 1h or 24h only: it shows the one covering the pick, which stays saved for the full list.
  const shown = following ? followingWindow(window) : window;
  const list = { home, nowMs, trading, tap, balances, tradeHistory, window: shown, sort };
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
      following={{ on: following, signedOut, onPress: signedOut ? signIn : () => home.setFollowing(!home.following) }}
      onTimeframe={home.setTrendingWindow} timeframe={shown} timeframes={TRENDING_WINDOWS} unavailable={following ? FOLLOWING_UNAVAILABLE : undefined} />
    {following ? <FollowedList {...list} /> : <TrendingList {...list} live={live} />}
  </PhoneScreen>;
}

type TrendingListProps = Readonly<{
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
function TrendingList({ home, nowMs, trading, tap, balances, tradeHistory, window, sort, live }: TrendingListProps & Readonly<{ live: boolean }>) {
  const order = `${window}:${sort}`;
  const [more, setMore] = useState({ order, limit: HOME_PAGE_DEFAULT });
  useListContent("home-phone-trending", more, setMore);
  const limit = more.order === order ? more.limit : HOME_PAGE_DEFAULT;
  const page = useTrendingPage(window, sort, limit, live, trading);
  const { rows } = page;
  const { figuresOf, feedLive, pops, observe } = useRowFigures(rows, { trending: true, window, nowMs, rankMetrics: page.rankMetrics, tradeHistory });
  const ordered = trendingRows(page.entries, sort, (row) => "activity" in row ? windowMove(row, figuresOf(row), window, nowMs) : null);
  return <FeedLive live={feedLive}>
    <TrendingDetailsNotice stale={page.rankStale} visible={page.compact.length > 0 && page.failed} />
    <ListCard
      empty={page.data || page.shownRank ? "Nothing trending yet" : page.failed ? "Trending did not load" : null}
      figuresOf={figuresOf} observe={observe} heading="Trending" home={home} loading={page.loading} nowMs={nowMs} onBuy={tap} pops={pops}
      rankGroup={order} motionVersion={page.motionVersion} rows={ordered} showChart={window === "24h"} trading={trading} window={window} balances={balances}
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
function FollowedList({ home, nowMs, trading, tap, balances, tradeHistory, window, sort }: TrendingListProps) {
  const order = `${window}:${sort}`;
  const [more, setMore] = useState({ order, want: FOLLOWED_FIRST });
  useListContent("home-phone-following", more, setMore);
  const want = more.order === order ? more.want : FOLLOWED_FIRST;
  const read = useFollowingRows(followingWindow(window));
  const { figuresOf, feedLive, pops, observe } = useRowFigures(read.all, { trending: true, window, nowMs, tradeHistory });
  const ordered = followedOrder(read.all, sort, (row, by) => followedFigure(row, figuresOf(row), by, window, nowMs));
  const empty = read.state === "none" || read.state === "quiet" ? read.state : null;
  return <FeedLive live={feedLive}>
    {empty ? <FollowingEmpty onAll={() => home.setFollowing(false)} why={empty} /> : <ListCard
      empty={read.state === "failed" ? <FollowingFailed error={read.error} /> : null}
      figuresOf={figuresOf} observe={observe} heading="Following" home={home} loading={read.state === "loading"} nowMs={nowMs} onBuy={tap} pops={pops}
      rankGroup={`following:${read.callsign}:${order}`} rows={ordered.slice(0, want)} showChart={window === "24h"} trading={trading} window={window} balances={balances}
      more={<ListEnd
        key={order} label="Loading more coins"
        more={read.all.length > want || read.unread}
        onMore={() => setMore({ order, want: want + FOLLOWED_STEP })}
        pending={read.pending}
        retry={read.retryMore}
        shown={want}
      />}
    />}
    <HomeRetry className={styles.retry} key={read.callsign} failed={read.state === "failed"} fetching={read.fetching} name="Following" onRetry={read.refetch} />
  </FeedLive>;
}

/** One list of Home rows (Trending, or the coins your traders bought), each drawn in its own lane's style. */
function ListCard({ heading, rows, observe, figuresOf, window, pops, home, nowMs, trading, balances, onBuy, loading, empty, more, rankGroup, motionVersion = 0, showChart }: Readonly<{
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
  more?: ReactNode;
  rankGroup: string;
  motionVersion?: number;
  showChart?: boolean;
}>) {
  const { rows: shown, controls, inactive, anchor } = useRankHold(rows, homeCoinKey, rankGroup);
  const standouts = listStandouts(rows, figuresOf, (row, figures) => windowMove(row, figures, window, nowMs));
  function content(row: TrendingCoin, key: string) {
    if (!("activity" in row)) {
      return <PhoneCoinRow coin={rankedHomeCoinView(row, nowMs)} detailsPending key={key} lane={rankedHomeColumn(row)} onQuickBuy={() => {}} quickBuy={null} />;
    }
    const figures = figuresOf(row);
    return coinNode(row, {
      column: followingColumn(row), figures: figures.changeWindow === window ? figures : { ...figures, changeWindow: window, changeBps: null }, hot: false, nowMs, showChart, view: "list",
      buy: rowBuy(row, home.quick, nowMs, trading, balances), quickBuys: home.quickBuys,
      pop: pops.get(key) ?? null, onBuy: inactive.has(key) ? () => {} : onBuy, standout: standouts.get(key),
    });
  }
  const nodes = shown.map((row) => {
    const key = homeCoinKey(row);
    return <div data-list-row={key} data-stat={observe ? statKey(row.coin_type) : undefined}
      ref={inactive.has(key) ? undefined : observe} inert={inactive.has(key)} key={key}>{content(row, key)}</div>;
  });
  return <PhoneListCard empty={shown.length === 0 ? empty : null} heading={heading} loading={loading} more={more} view="list" pages={[{
    key: heading,
    label: heading,
    rows: <RankMotion anchor={anchor} group={`${rankGroup}:${motionVersion}`} order={JSON.stringify(shown.map(homeCoinKey))} {...controls}>
      {nodes}
    </RankMotion>,
  }]} />;
}
