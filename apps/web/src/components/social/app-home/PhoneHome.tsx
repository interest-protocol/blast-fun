"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react";

import { APP_HOME_COLUMNS, type AppHome as AppHomeRead, type AppHomeCoin, type AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_DEFAULT_WINDOW, HOME_PAGE_DEFAULT, HOME_PAGE_MAX } from "@blast/core/modules/social/contracts/home.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { KitDefs } from "#web/components/blast-ui/kit/icons-coin.tsx";
import { HomeGridEmpty } from "#web/components/blast-ui/blocks/home/BlastGirlDance.tsx";
import type { Standouts, TradePop } from "#web/components/blast-ui/blocks/home/desktop/coin.ts";
import type { QuickSellControl } from "#web/components/blast-ui/blocks/home/portfolio/PortfolioSell.tsx";
import type { PhoneCoin, PhoneLane } from "#web/components/blast-ui/blocks/home/phone/coin.ts";
import { ANY, TRENDING_SORT } from "#web/components/blast-ui/blocks/home/phone/home-filters.ts";
import { LanePill } from "#web/components/blast-ui/blocks/home/phone/LanePill.tsx";
import { PhoneCoinCard } from "#web/components/blast-ui/blocks/home/phone/PhoneCoinCard.tsx";
import { PhoneCoinRow } from "#web/components/blast-ui/blocks/home/phone/PhoneCoinRow.tsx";
import { PhoneFilterSheet } from "#web/components/blast-ui/blocks/home/phone/PhoneFilterSheet.tsx";
import { PhoneHeader } from "#web/components/blast-ui/blocks/home/phone/PhoneHeader.tsx";
import { PhoneListCard } from "#web/components/blast-ui/blocks/home/phone/PhoneListCard.tsx";
import { PhoneProfileMenu } from "#web/components/blast-ui/blocks/home/phone/PhoneProfileMenu.tsx";
import { useViewerAvatar } from "./use-viewer-avatar.ts";
import { PhoneQuickBuySheet } from "#web/components/blast-ui/blocks/home/phone/PhoneQuickBuySheet.tsx";
import { PhoneTabBar } from "#web/components/blast-ui/blocks/home/phone/PhoneTabBar.tsx";
import { PhoneTabs, type PhoneHomeTab, type PhoneTabsFilter } from "#web/components/blast-ui/blocks/home/phone/PhoneTabs.tsx";
import { PhoneTicker } from "#web/components/blast-ui/blocks/home/phone/PhoneTicker.tsx";
import { TrendingBar, type TrendingTimeframe } from "#web/components/blast-ui/blocks/home/phone/TrendingBar.tsx";
import { RankMotion } from "#web/components/blast-ui/blocks/home/RankMotion.tsx";
import { useRankHold } from "#web/components/blast-ui/blocks/home/use-rank-hold.ts";
import { HOME_PATH, LAUNCH_PATH, NOTIFICATIONS_PATH, profilePath } from "#web/components/blast-ui/nav.ts";
import type { PortfolioSummaryState } from "#web/components/blast-ui/portfolio.ts";
import { useShellAction, useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useNow } from "#web/components/presale-pages/presales-client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { withoutTestCoins } from "#web/lib/test-launches.ts";
import { HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";

import { followingCoinPagesQuery } from "../coin-home/home-client";
import { homeCoinKey } from "../coin-home/home-model";
import { useUnreadNotifications } from "../notifications/use-unread-notifications";
import { useSignInGate, useSocialViewer } from "../SignInGate";
import { useFilteredLaunches } from "./use-filtered-launches";
import { appHomeQuery } from "./app-home-client";
import { followingColumn, followingNeedsMore, followingRows } from "./app-home-following";
import { heldLane, statKey, type Trail } from "./app-home-live";
import {
  APP_HOME_TABS, DEFAULT_QUICK_AMOUNT, isQuickAmount, LANE_WORD, LAUNCHES_WINDOW, liveFigures, NO_CHOICE, QUICK_PRESETS, quickAmountOf, TRENDING_WINDOWS, type LaneChoice, type LiveFigures, type QuickPay,
} from "./app-home-model";
import { canRetryLaunches, HomeRetry, LaunchesFilterFailure, LaunchesStaleNotice, TrendingDetailsNotice } from "./HomeRetry";
import { choiceOn, homeCoinView, laneStandouts, phoneFilterGroups, rankedHomeCoinView, rankedHomeColumn } from "./home-coin-view";
import { ListEnd } from "./ListEnd";
import {
  filterLabel, phoneWallet, quickBuySheetView, rowBuy, tickerTrade, trendingRows, trendingSort,
  type RowBuy,
  gridHoldings,
  gridSell,
} from "./phone-home-model";
import { useHomeBoard, useHomeTradeHistory, useLaneHold, useVisibleArrivals, type HomeTradeHistory } from "./use-home-board";
import type { HomeController } from "./use-home-controller";
import { shellWallet } from "../use-shell-portfolio";
import { useAccountSwitchPending, useHeaderAccountState } from "../use-header-account-state";
import { HomeWalletSwitcher } from "../AccountSwitchItems";
import { useHomeTradingPortfolio, useHomeHeaderWallet } from "./use-trading-portfolio";
import { usePayBalances, useRowFigures } from "./use-home-rows";
import { useTrendingPage, type TrendingCoin } from "./use-trending-page.ts";
import type { QuickBuyTap } from "./use-quick-buy";
import { boardCoins } from "./desktop/desktop-home-model";
import { SwapHost, useSwap } from "./swap";
import { useShellPortfolioContext } from "../shell-portfolio-context";
import { usePortfolio, type PortfolioInput } from "./portfolio/index.ts";
import { HomePosts } from "./posts/index.ts";
import { openWallet, useWalletOpen, WalletHost } from "./wallet/index.ts";
import styles from "./PhoneHome.module.css";

const LANES: readonly PhoneLane[] = APP_HOME_COLUMNS;
/** An empty lane's one line: where its coins come from. */
const EMPTY_WORD: Readonly<Record<AppHomeColumn, string>> = {
  new: "New launches land here live",
  graduating: "Coins past 40% land here live",
  graduated: "Graduations land here live",
};
/** The Following read's one window, rows and page size (as the desktop tab reads it). */
const FOLLOWING_ROWS = 20;
const FOLLOWING_READ_LIMIT = 50;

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
 * Trending, Following or Posts) and the floating tab bar. Only the open tab is mounted, so only its
 * reads and live streams run.
 */
export function PhoneHome({ initial, initialAt, nowMs: serverNowMs, trading, home, live, unreadPosts, tap }: PhoneHomeProps) {
  const nowMs = useNow(serverNowMs, 30_000);
  const tradeHistory = useHomeTradeHistory();
  const balances = usePayBalances();
  // The wallet pill and the wallet sheet's money: one live summary. Launches lends its live board, so a
  // held coin on it moves the total with the row; elsewhere the holdings price on their own stream.
  const [board, setBoard] = useState<PortfolioInput["board"]>(null);
  const swap = useSwap({ guestPreview: true });
  const client = useAppQueryClient();
  const { refresh: traded } = useShellPortfolioContext();
  const launchRead = useQuery({
    ...appHomeQuery(LAUNCHES_WINDOW),
    enabled: swap.host.request !== null && home.tab !== "launches" && home.tab !== "posts" && board?.board == null,
    initialData: initial?.window === LAUNCHES_WINDOW ? initial : undefined,
    initialDataUpdatedAt: initialAt,
  }, client);
  const markets = useMemo(() => boardCoins(board?.board ?? launchRead.data?.columns ?? null, board?.figuresOf ?? liveFigures, nowMs).markets,
    [board, launchRead.data, nowMs]);
  const onSwap = () => swap.open();
  const portfolio = usePortfolio({
    home, tap, board, balances, trading, nowMs,
    rowTrades: gridHoldings(trading, home),
    funds: { onDeposit: () => openWallet("deposit"), onWithdraw: () => openWallet("withdraw"), onBridge: () => openWallet("bridge") },
  });
  const shared = { home, nowMs, trading, tap, balances, portfolio: portfolio.state, quickSell: portfolio.quickSell, unreadPosts, onSwap, tradeHistory } as const;
  // The buys and sells in flight outlive a tab switch.
  return <>
    {home.tab === "launches" ? <LaunchesTab {...shared} initial={initial} initialAt={initialAt} live={live} onBoard={setBoard} />
      : home.tab === "trending" ? <TrendingTab {...shared} live={live} />
        : home.tab === "following" ? <FollowingTab {...shared} />
          : <PostsTab {...shared} initial={initial} initialAt={initialAt} onBuy={tap} />}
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
  const view = quickBuySheetView(draft, pay, wallet, atoms, QUICK_PRESETS.phone[pay]);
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
    balances={amountsHidden ? { SUI: view.balances.SUI && HIDDEN_AMOUNT, USDC: view.balances.USDC && HIDDEN_AMOUNT } : view.balances}
    coin={coin}
    onAmount={onAmount}
    onCoin={onCoin}
    onOpenChange={(next) => {
      setOpen(next);
      if (!next) setDraft(home.quick.amount);
    }}
    open={open}
    presets={QUICK_PRESETS.phone[pay]}
    receipt={amountsHidden ? null : view.receipt}
  />;
}

type TabProps = Readonly<{
  tradeHistory: HomeTradeHistory;
  home: HomeController;
  nowMs: number;
  trading: boolean;
  tap: (buy: RowBuy, coin: PhoneCoin) => void;
  balances: Readonly<Record<QuickPay, string>> | null;
  /** The live portfolio summary: the header's wallet pill. */
  portfolio: PortfolioSummaryState;
  /** A held coin's quick sell, for the grid cards' Sell. */
  quickSell: (coinType: string) => QuickSellControl;
  unreadPosts: boolean;
  onSwap: () => void;
}>;

type ScreenProps = Readonly<{
  home: HomeController;
  children: ReactNode;
  /**
   * Above the tabs: the latest trade. Every tab draws it (Posts and Following too), so the tabs row and
   * the list never move up or down when the tab changes.
   */
  ticker?: ReactNode;
  /** Floats over the screen with the tab bar: Launches' lane pill. */
  pill?: ReactNode;
  /** The tab's Filters sheet. */
  sheet?: ReactNode;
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
function PhoneScreen({ home, children, ticker, pill, sheet, filter, onFilter, onSwap, portfolio, unreadPosts }: ScreenProps) {
  const viewer = useSocialViewer();
  const avatar = useViewerAvatar();
  const { wallet: activeWallet, pending: walletPending } = useHomeHeaderWallet();
  const accountState = useHeaderAccountState(walletPending);
  const switchingWallet = useAccountSwitchPending();
  const gate = useSignInGate();
  const run = useShellActions();
  const router = useRouter();
  const { amountsHidden } = useShellPrefs();
  const walletOpen = useWalletOpen();
  const unread = useUnreadNotifications().count > 0;
  const [over, setOver] = useState<HTMLDivElement | null>(null);
  const [menu, setMenu] = useState(false);
  const [stuck, stuckAt] = useStuck();
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!tabFocusMoves) return;
    tabFocusMoves = false;
    section.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
  }, []);
  const openTab = (tab: PhoneHomeTab) => {
    // Only a new tab remounts the screen; pressing the selected one must not leave the flag set.
    tabFocusMoves = tab !== home.tab && (section.current?.contains(document.activeElement) ?? false);
    home.openTab(tab);
  };
  const signIn = () => { if (!run("openSignIn")) router.push(gate.signInHref); };
  return <div className={styles.screen} data-kit="" data-phone-home="">
    <KitDefs />
    <PhoneHeader
      homeHref={HOME_PATH} notificationsHref={NOTIFICATIONS_PATH} onSignIn={signIn} onWallet={() => { if (!switchingWallet) openWallet(); }} unread={unread}
      accountState={accountState} switchingWallet={switchingWallet}
      walletSwitcher={<HomeWalletSwitcher activeWallet={activeWallet} />}
      wallet={accountState === "signed-in" ? phoneWallet(portfolio, amountsHidden) : null} walletOpen={walletOpen}
    />
    {ticker}
    <section className={styles.section} ref={section}>
      <span aria-hidden="true" className={styles.sentinel} ref={stuckAt} />
      <PhoneTabs
        filter={filter} onFilter={onFilter} onTab={openTab} onView={home.setView} stuck={stuck}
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
          container={over} onOpenChange={setMenu} onQuickBuySettings={() => run("openQuickBuy")} open={menu}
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
  busy: boolean;
  bought: number | undefined;
  pop: TradePop | null;
  arrival?: number;
  showChart?: boolean;
  standout?: Standouts;
  /** The grid card's Sell; the card shows it only while the trader holds the coin. */
  quickSell?: QuickSellControl;
  onBuy: (buy: RowBuy, coin: PhoneCoin) => void;
}>;

/** One coin as a list row or a grid card, from the read and its live figures. */
function coinNode(row: AppHomeCoin, { column, figures, hot, nowMs, trail, view, buy, busy, bought, pop, arrival, showChart, quickSell, onBuy, standout }: RowContext) {
  const coin: PhoneCoin = homeCoinView(row, figures, { column, hot, nowMs, trail, standout, ...(figures.asOfMs === null ? {} : { tick: figures.asOfMs }) });
  const onQuickBuy = () => { if (buy) onBuy(buy, coin); };
  const shared = { bought, busy, coin, onQuickBuy, pop, quickBuy: buy?.pill ?? null } as const;
  return view === "grid"
    ? <PhoneCoinCard key={coin.key} quickSell={quickSell} {...shared} />
    : <PhoneCoinRow arrival={arrival} key={coin.key} lane={column} showChart={showChart} {...shared} />;
}

function phoneLaunchesGridEmpty(column: AppHomeColumn, rows: readonly AppHomeCoin[] | null, status: { current: boolean; active: boolean }) {
  if (!status.current || rows?.length !== 0) return undefined;
  return status.active ? "No match" : EMPTY_WORD[column];
}

function phoneLaunchesPresentation(column: AppHomeColumn, view: HomeController["view"], rows: readonly AppHomeCoin[] | null,
  status: { active: boolean; current: boolean; failed: boolean }) {
  const emptyLane = !rows?.length;
  const failed = emptyLane && !status.current && status.failed;
  const loading = emptyLane && !status.current && !failed;
  const empty = failed ? (status.active ? "Filters did not load" : "Home did not load")
    : view === "list" && status.current && rows?.length === 0 ? (status.active ? "No match" : EMPTY_WORD[column]) : null;
  return { empty, loading };
}

/**
 * Posts: the posts list under the same live board desktop Posts keeps, so the ticker carries every
 * board trade (not only trades on coins a post names) and each post finds its coin's row.
 */
function PostsTab({ home, nowMs, trading, onBuy, balances, portfolio, unreadPosts, onSwap, initial, initialAt, tradeHistory }: TabProps & Readonly<{
  initial: AppHomeRead | null;
  initialAt: number;
  onBuy: ComponentProps<typeof HomePosts>["onBuy"];
}>) {
  const { trades } = useHomeBoard({ initial, initialAt, nowMs, followed: NO_LANES, tradeHistory });
  return <PhoneScreen filter={null} home={home} onFilter={() => undefined} onSwap={onSwap} portfolio={portfolio} unreadPosts={unreadPosts}
    ticker={<PhoneTicker buy={tickerTrade(trades.latestTrade)} />}>
    <HomePosts balances={balances} frame="phone" home={home} nowMs={nowMs} onBuy={onBuy} trading={trading} />
  </PhoneScreen>;
}

const NO_LANES: readonly AppHomeColumn[] = [];

/** Launches: the board's three lanes (one shown, swipe or the pill for the others), live. */
function LaunchesTab({ home, nowMs, trading, tap, balances, portfolio, quickSell, unreadPosts, onSwap, initial, initialAt, live: streaming, onBoard, tradeHistory }: TabProps & Readonly<{
  initial: AppHomeRead | null;
  initialAt: number;
  live: boolean;
  /** Lends the live board to the portfolio while this tab is open. */
  onBoard: (board: PortfolioInput["board"]) => void;
}>) {
  const lane = home.lane;
  const { choices } = home;
  const followed = useMemo(() => streaming ? [lane] : [], [streaming, lane]);
  const { read, board, live, staleLaneBoard, announcement, figuresOf, trades, observe } = useHomeBoard({ initial, initialAt, nowMs, followed, tradeHistory });
  useEffect(() => onBoard({ board, figuresOf }), [onBoard, board, figuresOf]);
  useEffect(() => () => onBoard(null), [onBoard]);
  const filtered = useFilteredLaunches({ board, live, read }, choices);
  const { lanes } = filtered;

  const { held, hold, releaseSoon } = useLaneHold(lanes, filtered.holdKey);
  const heldView = useMemo(() => {
    const current = held && lanes[held.column];
    return held && current ? heldLane(held.rows, current) : null;
  }, [lanes, held]);
  const shown = held && heldView ? { ...lanes, [held.column]: heldView.rows } : lanes;
  const isInactive = (column: AppHomeColumn, key: string) => held?.column === column && heldView?.inactive.has(key);
  const glow = useVisibleArrivals(live.arrivals, shown, held?.column ?? null);
  const [position, setPosition] = useState<number | null>(null);
  const [sheet, setSheet] = useState(false);

  const choice = home.choice(lane);
  const on = choiceOn(lane, choice);
  const choose = (next: LaneChoice) => home.setChoice(lane, next);
  const page = (column: AppHomeColumn) => {
    const rows = shown[column];
    const figures = rows?.map(figuresOf) ?? [];
    const standout = rows ? laneStandouts(rows, figures) : [];
    return {
      key: column,
      label: LANE_WORD[column],
      emptyGridTitle: phoneLaunchesGridEmpty(column, rows, filtered.status(column)),
      rows: rows?.length ? <RankMotion
        className={home.view === "grid" ? styles.gridRank : undefined}
        group={JSON.stringify(["launches", column, home.view, choices[column]])}
        order={JSON.stringify(rows.map(homeCoinKey))}
        paused={held?.column === column}
      >
        {rows.map((row, index) => {
          const key = homeCoinKey(row);
          const stat = statKey(row.coin_type);
          const inactive = isInactive(column, stat);
          const buy = inactive ? null : rowBuy(row, home.quick, nowMs, trading, balances);
          return <div data-list-row={key} data-stat={stat} inert={inactive} key={key}
            ref={column === lane && !inactive ? observe : undefined}>{coinNode(row, {
            column, figures: figures[index]!, hot: row.hot ?? false, nowMs, trail: live.trails.get(stat), view: home.view, standout: standout[index],
            buy, busy: home.buys.busy.has(key), bought: home.buys.bought.get(key),
            quickSell: gridSell(home.view, buy) ? quickSell(row.coin_type) : undefined,
            pop: trades.pops.get(key) ?? null, arrival: glow.rows.has(stat) ? glow.seq : undefined, onBuy: tap,
          })}</div>;
        })}
      </RankMotion> : null,
    };
  };
  const rows = shown[lane];
  const status = filtered.status(lane);
  const { empty, loading } = phoneLaunchesPresentation(lane, home.view, rows, status);
  const pick = (next: AppHomeColumn) => { setPosition(null); home.pickLane(next); };

  return <PhoneScreen
    unreadPosts={unreadPosts} onSwap={onSwap}
    filter={{ "aria-label": filterLabel("launches", on, lane, home.sort), on, open: sheet }}
    home={home}
    onFilter={() => setSheet((open) => !open)}
    portfolio={portfolio}
    pill={<LanePill arrival={glow.lanes.has("new") ? glow.seq : 0} lane={lane} onLane={pick} position={position} />}
    sheet={<PhoneFilterSheet
      onOpenChange={setSheet}
      onReset={on ? () => choose(NO_CHOICE) : null}
      onRow={(key, value) => choose({ ...choice, rows: { ...choice.rows, [key]: value } })}
      open={sheet}
      marketCap={{ bounds: choice.rows, onChange: (rows) => choose({ ...choice, rows }) }}
      rows={phoneFilterGroups(lane).map((group) => ({ ...group, value: choice.rows[group.key] ?? ANY }))}
      tabs={APP_HOME_TABS}
      verified={{ on: choice.known, onChange: (known) => choose({ ...choice, known }) }}
    />}
    ticker={<PhoneTicker buy={tickerTrade(trades.latestTrade)} />}
  >
    <span className="vh" ref={announcement} role="status" />
    <LaunchesStaleNotice visible={staleLaneBoard} />
    <LaunchesFilterFailure failed={status.active && status.failed} fetching={status.fetching}
      hasRows={!!rows?.length} lane={LANE_WORD[lane]} onRetry={status.retry} stale={status.stale} />
    <div className={styles.lanes} onTouchCancel={releaseSoon} onTouchEnd={releaseSoon} onTouchStart={() => hold(lane)}>
      <PhoneListCard
        empty={empty} heading="Launches" loading={loading}
        onPage={(index) => pick(APP_HOME_COLUMNS[index] ?? lane)} onSwipe={setPosition}
        page={APP_HOME_COLUMNS.indexOf(lane)} pages={LANES.map(page)} view={home.view}
      />
    </div>
    <HomeRetry className={styles.retry} failed={!status.active && canRetryLaunches(read.isError, status.current || (rows?.length ?? 0) > 0, staleLaneBoard)}
      fetching={status.fetching} name="Launches" onRetry={status.retry} />
  </PhoneScreen>;
}

/** Trending: the Home read's coins over 1 h or 24 h, in the Filters sheet's order, live. */
function TrendingTab({ home, nowMs, trading, tap, balances, portfolio, unreadPosts, onSwap, live, tradeHistory }: TabProps & Readonly<{ live: boolean }>) {
  const window = home.trendingWindow;
  const [sheet, setSheet] = useState(false);
  const sort = trendingSort(home.sort);
  // Ten more rows as the reader reaches the end, up to the read's most; a new timeframe or order
  // starts again at ten.
  const order = `${window}:${sort}`;
  const [more, setMore] = useState({ order, limit: HOME_PAGE_DEFAULT });
  const limit = more.order === order ? more.limit : HOME_PAGE_DEFAULT;
  const page = useTrendingPage(window, sort, limit, live, trading);
  const { rows } = page;
  const { figuresOf, pops, latestTrade } = useRowFigures(rows, { window, nowMs, rankMetrics: page.rankMetrics, tradeHistory });
  const ordered = trendingRows(page.entries, sort, (row) => "activity" in row ? figuresOf(row).changeBps : null);
  const on = sort !== "trending";
  return <PhoneScreen
    unreadPosts={unreadPosts} onSwap={onSwap}
    filter={{ "aria-label": filterLabel("trending", on, home.lane, sort), on, open: sheet }}
    home={home}
    onFilter={() => setSheet((open) => !open)}
    portfolio={portfolio}
    ticker={<PhoneTicker buy={tickerTrade(latestTrade)} />}
    sheet={<PhoneFilterSheet
      onOpenChange={setSheet} onReset={on ? () => home.setSort("trending") : null} onSort={home.setSort}
      open={sheet} sort={{ ...TRENDING_SORT, value: sort }} tabs={APP_HOME_TABS}
    />}
  >
    <TrendingBar onTimeframe={(next: TrendingTimeframe) => home.setTrendingWindow(next === "24h" ? "24h" : "1h")} timeframe={window} timeframes={TRENDING_WINDOWS} />
    <TrendingDetailsNotice stale={page.rankStale} visible={page.compact.length > 0 && page.failed} />
    <ListCard
      empty={page.data || page.shownRank ? "Nothing trending yet" : page.failed ? "Trending did not load" : null}
      figuresOf={figuresOf} heading="Trending" home={home} loading={page.loading} nowMs={nowMs} onBuy={tap} pops={pops}
      rankGroup={`${order}:${page.motionVersion}`} rows={ordered} showChart={window === "24h"} trading={trading} balances={balances}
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
  </PhoneScreen>;
}

/** One list of Home rows (Trending, Following), each drawn in its own lane's style. */
function ListCard({ heading, rows, figuresOf, pops, home, nowMs, trading, balances, onBuy, loading, empty, more, rankGroup, showChart }: Readonly<{
  heading: string;
  rows: readonly TrendingCoin[];
  figuresOf: (coin: AppHomeCoin) => LiveFigures;
  pops: ReadonlyMap<string, TradePop>;
  home: HomeController;
  nowMs: number;
  trading: boolean;
  balances: Readonly<Record<QuickPay, string>> | null;
  onBuy: (buy: RowBuy, coin: PhoneCoin) => void;
  loading: boolean;
  empty: string | null;
  more?: ReactNode;
  rankGroup?: string;
  showChart?: boolean;
}>) {
  const { rows: held, controls, paused, inactive } = useRankHold(rows, homeCoinKey);
  const shown = rankGroup ? held : rows;
  const nodes = shown.map((row) => {
    const key = homeCoinKey(row);
    if (!("activity" in row)) {
      return <PhoneCoinRow coin={rankedHomeCoinView(row, nowMs)} detailsPending key={key} lane={rankedHomeColumn(row)} onQuickBuy={() => {}} quickBuy={null} />;
    }
    return coinNode(row, {
      column: followingColumn(row), figures: figuresOf(row), hot: false, nowMs, showChart, view: "list",
      buy: rowBuy(row, home.quick, nowMs, trading, balances), busy: home.buys.busy.has(key), bought: home.buys.bought.get(key),
      pop: pops.get(key) ?? null, onBuy: inactive.has(key) ? () => {} : onBuy,
    });
  });
  return <PhoneListCard empty={shown.length === 0 ? empty : null} heading={heading} loading={loading} more={more} view="list" pages={[{
    key: heading,
    label: heading,
    rows: rankGroup ? <RankMotion group={rankGroup} order={JSON.stringify(shown.map(homeCoinKey))} paused={paused} {...controls}>
      {nodes.map((node, index) => {
        const key = homeCoinKey(shown[index]!);
        const missing = inactive.has(key);
        return <div data-list-row={key} inert={missing} key={key}>{node}</div>;
      })}
    </RankMotion> : nodes,
  }]} />;
}

function usePhoneFollowing(viewer: ReturnType<typeof useSocialViewer>) {
  const client = useAppQueryClient();
  const token = viewer.getAccessToken;
  const enabled = viewer.signedIn && token !== undefined && viewer.callsign !== null;
  const read = useInfiniteQuery({
    ...followingCoinPagesQuery(token ?? (async () => null), viewer.callsign ?? "", HOME_DEFAULT_WINDOW, FOLLOWING_READ_LIMIT),
    enabled,
  }, client);
  const data = read.isPlaceholderData ? undefined : read.data;
  const all = useMemo(() => followingRows(data ? data.pages.flatMap((one) => withoutTestCoins(one).coins) : []).slice(0, FOLLOWING_ROWS), [data]);
  const available = enabled && !read.isError;
  const more = data !== undefined && followingNeedsMore(all.length, FOLLOWING_ROWS, data.pages, available && !read.isFetching);
  const { fetchNextPage } = read;
  useEffect(() => { if (more) void fetchNextPage(); }, [more, fetchNextPage]);
  const failed = read.isError && all.length === 0;
  const waiting = available && (data === undefined || (all.length === 0 && (more || read.isFetchingNextPage)));
  return { all, enabled, failed, waiting, refetch: read.refetch, fetching: read.fetchStatus !== "idle" };
}

/** Following: the bonding and graduated coins the people you follow traded today, newest first, live. */
function FollowingTab({ home, nowMs, trading, tap, balances, portfolio, unreadPosts, onSwap, tradeHistory }: TabProps) {
  const viewer = useSocialViewer();
  const gate = useSignInGate();
  const run = useShellActions();
  const router = useRouter();
  const { all, enabled, failed, waiting, refetch, fetching } = usePhoneFollowing(viewer);
  // The same Verified switch as the desktop's Following Filters, kept with the Home prefs.
  const filter = home.tabFilters.following;
  const verified = filter.verified;
  const setVerified = (on: boolean) => home.setTabFilter("following", { ...filter, verified: on });
  const [sheet, setSheet] = useState(false);
  const rows = useMemo(() => verified ? all.filter((row) => row.verified_team === true) : all, [all, verified]);
  const { figuresOf, pops, latestTrade } = useRowFigures(rows, { window: HOME_DEFAULT_WINDOW, nowMs, tradeHistory });
  const signedOut = !viewer.signedIn && !viewer.sessionPending;
  const pending = viewer.sessionPending || waiting;
  const empty = followingEmpty({ signedOut, failed, pending, rows: rows.length, all: all.length, verified });
  return <PhoneScreen
    unreadPosts={unreadPosts} onSwap={onSwap}
    filter={{ "aria-label": filterLabel("following", verified, home.lane, home.sort), on: verified, open: sheet }}
    home={home}
    onFilter={() => setSheet((open) => !open)}
    portfolio={portfolio}
    ticker={<PhoneTicker buy={tickerTrade(latestTrade)} />}
    sheet={<PhoneFilterSheet
      onOpenChange={setSheet} onReset={verified ? () => setVerified(false) : null} open={sheet} tabs={APP_HOME_TABS}
      verified={{ on: verified, onChange: setVerified }}
    />}
  >
    {empty === FOLLOWING_EMPTY
      ? <HomeGridEmpty title={FOLLOWING_EMPTY} />
      : <ListCard
          balances={balances} empty={empty} figuresOf={figuresOf} heading="Following" home={home} loading={pending} nowMs={nowMs}
          onBuy={tap} pops={pops} rows={signedOut ? [] : rows} trading={trading}
        />}

    {signedOut ? <KitButton className={styles.retry} onClick={() => { if (!run("openSignIn")) router.push(gate.signInHref); }} size="sm" variant="primary">Sign in</KitButton> : null}
    <HomeRetry className={styles.retry} key={viewer.callsign} failed={enabled && failed} fetching={fetching} name="Following" onRetry={refetch} />
  </PhoneScreen>;
}


const FOLLOWING_EMPTY = "Follow traders to see their coins";

/** Following's one line over an empty list, or null while it loads or has rows. */
function followingEmpty({ signedOut, failed, pending, rows, all, verified }: Readonly<{ signedOut: boolean; failed: boolean; pending: boolean; rows: number; all: number; verified: boolean }>): string | null {
  if (signedOut) return "Sign in to see what the people you follow buy";
  if (failed) return "Following did not load";
  if (pending || rows > 0) return null;
  return verified && all > 0 ? "No match" : FOLLOWING_EMPTY;
}
