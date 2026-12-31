"use client";

import { HomeDisplay } from "#web/components/blast-ui/controls.ts";
import { useKitPopoverTrigger } from "#web/components/blast-ui/kit/KitPopover.tsx";
import { HomeDock } from "../../HomeDock.tsx";
import type { AppHomeScreenProps } from "../AppHomeScreen.tsx";
import { HomeStrip } from "../HomeRankings.tsx";
import { TopCoins } from "#web/components/blast-ui/blocks/home/Display.tsx";

/*
 * Home on a desktop (761 px and wider): the board below the shared header, including
 * the tabs row with search, filters and the view switch, the open tab (Launches' three live lanes,
 * Trending with its lists, or Posts). The dock carries available balances and the buy preset. The header shows your total and
 * you; the portfolio slides in from the right. Every control runs on what the phone Home and the shell
 * already read; nothing here polls.
 */
import { initialListContent, useListContent } from "#web/components/blast-ui/list-restoration.ts";
import fadeCard from "#web/components/blast-ui/FadeCard.module.css";
import clsx from "clsx";
import { useCallback, useContext, useEffect, useEffectEvent, useMemo, useState, type ComponentProps, type ReactNode } from "react";

import { APP_HOME_COLUMNS, type AppHome as AppHomeRead } from "@blast/core/modules/social/contracts/app-home.ts";
import { useShellAction, useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { quickPayCoin } from "#web/components/blast-ui/coin-brand.ts";
import { KitDefs } from "#web/components/blast-ui/kit/icons-coin.tsx";
import { usePublishHeaderExtras } from "#web/components/blast-ui/header-extras.tsx";
import { DesktopHotkeys } from "#web/components/blast-ui/blocks/home/desktop/DesktopHotkeys.tsx";
import { useAccountSwitchPending, useHeaderAccountState } from "../../use-header-account-state";
import { DesktopFilterPopover } from "#web/components/blast-ui/blocks/home/desktop/DesktopSearch.tsx";
import { LaneFiltersPopover } from "#web/components/blast-ui/blocks/home/desktop/DesktopLane.tsx";
import { TRENDING_AGE } from "#web/components/blast-ui/blocks/home/phone/home-filters.ts";
import { trendingRanges } from "#web/components/blast-ui/blocks/home/money-range.ts";
import { TRENDING_SORTS, trendingSortOf, type TrendingSortKey } from "#web/components/blast-ui/blocks/home/trending-orders.ts";
import { DESKTOP_TAB_NAME } from "#web/components/blast-ui/blocks/home/desktop/desktop-tabs.ts";
import { BuyModeFaces } from "#web/components/blast-ui/blocks/home/desktop/buy-mode-faces.ts";
import controls from "#web/components/blast-ui/kit/Toolbar.module.css";
import { DesktopTabs, type DesktopHomeTab } from "#web/components/blast-ui/blocks/home/desktop/DesktopTabs.tsx";
import type { HomeAction, HomeHotkeys } from "#web/components/blast-ui/blocks/home/desktop/hotkeys.ts";
import { useRoutePush } from "#web/components/blast-ui/RouteFeedback.tsx";
import { LAUNCH_PATH, LEADERBOARD_PATH, NOTIFICATIONS_PATH, shortcutBlocked } from "#web/components/blast-ui/nav.ts";
import { useNow } from "#web/components/presale-pages/presales-client.ts";

import { useShellPortfolioContext } from "../../shell-portfolio-context";
import { ShellHeaderMoney } from "../../shell-header-money.tsx";
import { NO_TAB_FILTER, type FilterTab, type TabFilter, type TrendingWindow } from "../app-home-model";
import { openBuy } from "../buy-dialog";
import { rankedListOf, tickerTrade } from "../phone-home-model";
import { usePortfolio } from "../portfolio";
import { HomePosts } from "../posts/HomePosts.tsx";
import { ThesisOrderSwitch } from "../posts/ThesisOrderSwitch.tsx";
import { HomeSearch, openHomeSearch } from "../search";
import { SwapHost, useSwap, useSwapActions } from "../swap";
import { useLaunchFilters, useLaunchSwitches } from "../LaunchFilters";
import { useTrendingFilters } from "../use-trending-filters";
import { useTapeNames } from "../../buy-alerts/tape-names";
import { AddThesis } from "../../theses/AddThesis.tsx";
import { useHomeBoard, useHomeMarketTicker, useHomeTradeHistory } from "../use-home-board";
import { useSettledLine, useSettledTrade } from "../use-last-trade.ts";
import { useAnnounceTickerHint, useTickerHint } from "../use-ticker-hint.ts";
import type { HomeController } from "../use-home-controller";
import { usePinnedFor } from "../use-pinned-for.ts";
import { namedFill, useShownName } from "../use-shown-name.ts";
import { useSideRoom } from "../use-side-room.ts";
import { usePayBalances } from "../use-home-rows";
import type { QuickBuyTap } from "../use-quick-buy";
import { useHomeWalletIdentity } from "../use-trading-portfolio";
import { closeWallet, WalletHost } from "../wallet";
import { HomeBlastBar } from "../buy-mode/HomeBlastBar.tsx";
import { useAmountDraft } from "../buy-mode/use-amount-draft.ts";
import { useBuyMode } from "../buy-mode/use-buy-mode.ts";
import { boardCoins, desktopBuyOf, desktopPaid, hotkeyTarget, laneFilterOf, nextLaneChoice, shownRows, UNBACKED_FIELDS } from "./desktop-home-model";
import { ageOf, trendingFiltersOn, withAge, withRange } from "../tab-filters";
import { tabOrderControls, saveDesktopPrefs, useDesktopPrefs } from "./desktop-prefs";
import { DesktopSide } from "./DesktopSide.tsx";
import { LaunchesPanel, TrendingPanel, type DesktopListContext, type TabListing } from "./DesktopHomeLists";
import styles from "./DesktopHome.module.css";

/** The tabs with a list that grows: Launches, and Trending (with a tabs-row Filters). */
type ListTab = "launches" | FilterTab;
/** Show more presses per list tab, none at first. */
const NO_PRESSES: Readonly<Record<ListTab, number>> = { launches: 0, trending: 0 };

export type DesktopHomeProps = Readonly<{
  home: HomeController;
  topSeed?: AppHomeScreenProps["topSeed"];
  initial: AppHomeRead | null;
  /** The display clock's start (the server time on first paint). */
  nowMs: number;
  trading: boolean;
  unreadPosts: boolean;
  tap: QuickBuyTap;
  /** False until the width is known to be a desktop's: the lane stream waits for it. */
  live: boolean;
}>;

function useWalletSheet() {
  const accountState = useHeaderAccountState();
  const switchingWallet = useAccountSwitchPending();
  const walletReady = accountState === "signed-in" && !switchingWallet;
  const [sheetOpen, setSheetOpen] = useState(false);
  if (!walletReady && sheetOpen) setSheetOpen(false);
  useEffect(() => {
    if (walletReady) return () => closeWallet("drawer");
  }, [walletReady]);

  return { guest: accountState === "guest" || accountState === "guest-pending", walletReady, sheetOpen, setSheetOpen };
}

function hiddenWalletActions(walletReady: boolean, canOpenPortfolio: boolean): HomeAction[] {
  if (!walletReady) return ["portfolio", "preset", "pay"];
  return canOpenPortfolio ? [] : ["portfolio"];
}

/** What the open tab lets you do, next to the tabs. */
function tabAction(tab: DesktopHomeTab) {
  return tab === "posts" ? <AddThesis /> : null;
}

/** Opens and closes the portfolio panel, once there is one to open. */
const portfolioToggle = (ready: boolean, { state, desktop, toggle }: ReturnType<typeof usePortfolio>) =>
  ready && state.status !== "loading" && desktop ? toggle : undefined;

/** The open tab lists your positions: a column of the board, or Trending's own filter. */
const showsPositions = ({ tab, view, columns }: HomeController, own: Readonly<{ positions: boolean }>) =>
  tab === "trending" ? own.positions : tab === "launches" && view === "list" && columns.includes("positions");

/** A tab's lists, with Your coins and Live beside them (`shown`) while there is room and the reader has not hidden them. */
function Beside({ shown, on, children, ...side }: Omit<ComponentProps<typeof DesktopSide>, "onHide"> & Readonly<{ shown: boolean; children: ReactNode }>) {
  const display = useContext(HomeDisplay);
  const room = useSideRoom();
  const sided = shown && display?.side === true;
  return <div className={styles.beside} data-side={sided || undefined}>
    <div className={styles.body}>{children}</div>
    {sided && <div className={styles.side}><DesktopSide {...side} on={on && room} onHide={() => display.setSide(false)} /></div>}
  </div>;
}

export function DesktopHome({ home, initial, topSeed, nowMs: serverNowMs, trading, live: streaming, unreadPosts, tap }: DesktopHomeProps) {
  const nowMs = useNow(serverNowMs, 30_000);
  const { guest, walletReady, sheetOpen, setSheetOpen } = useWalletSheet();
  const { keys, tabs } = useDesktopPrefs();
  const balances = usePayBalances();
  const swap = useSwap();

  const tab: DesktopHomeTab = home.tab;
  const launches = tab === "launches";
  // Your coins and Live stand beside every coin list.
  const sides = tab !== "posts";
  const tradeHistory = useHomeTradeHistory();
  useHomeMarketTicker(tradeHistory, streaming);
  // A trade by any public Blast account carries their callsign and face on the pill.
  const tapeNames = useTapeNames();
  const pinnedFor = usePinnedFor(tapeNames);
  useShownName(namedFill(tradeHistory.latestTrade));
  // A market event the lane feed found (a coin bonding, a buy rush...) holds the pill for its moment.
  const hint = useTickerHint();
  const followed = useMemo(() => streaming && launches ? APP_HOME_COLUMNS : [], [streaming, launches]);
  const { read, board, live, stats, staleLaneBoard, priceStatus, figuresOf, trades, paid, announcement, observe } = useHomeBoard({ initial, initialAt: serverNowMs, nowMs, followed, tradeHistory, trackTrades: tab !== "trending" });
  useAnnounceTickerHint(announcement);

  const latest = useSettledTrade(trades.latestTrade);
  const settle = useSettledLine(desktopPaid);
  const filters = home.tabFilters;
  const [presses, setPresses] = useState(() => initialListContent("home-desktop-pages", NO_PRESSES));
  useListContent("home-desktop-pages", presses, setPresses);
  const [filtersOpen, setFiltersOpen] = useSlotOpen(`${tab}:${home.view}:${home.lane}`);
  const presetTrigger = useKitPopoverTrigger();
  const [hotkeysOpen, setHotkeysOpen] = useState(false);

  const restartTrending = () => setPresses((now) => ({ ...now, trending: 0 }));
  const { signIn, shown, bar, own, onAll } = useTrendingFilters(home, { restart: restartTrending });
  const switches = useLaunchSwitches(launches);
  const portfolio = usePortfolio({
    quick: home.quick, quickBuys: home.quickBuys, tap, board: { board, figuresOf, nowMs }, balances, trading, open: sheetOpen, onOpenChange: setSheetOpen,
    rowTrades: trading,
    filterPositions: switches.onlyHeld || showsPositions(home, own),
  });
  const personal = useLaunchFilters(switches, portfolio, signIn);
  const onPortfolio = portfolioToggle(walletReady, portfolio);
  const onPreset = () => {
    presetTrigger.ref.current?.focus({ preventScroll: true });
    presetTrigger.ref.current?.click();
  };
  // Read by Search and the Swap dialog while they are open.
  const searchCoins = useCallback(() => boardCoins(board, figuresOf, nowMs).views, [board, figuresOf, nowMs]);
  const markets = useCallback(() => boardCoins(board, figuresOf, nowMs).markets, [board, figuresOf, nowMs]);
  const traded = useTradedRefresh();
  const display = useContext(HomeDisplay);
  const openDisplay = () => display?.setOpen(true);
  const openHotkeys = () => setHotkeysOpen(true);
  // Posts holds no coin lists, so the mode has no place there.
  const { address } = useHomeWalletIdentity();
  const buyMode = useBuyMode({ place: trading && tab !== "posts", ready: walletReady && streaming, wallet: address, guest, onSignIn: signIn });
  const { blank, ...typing } = useAmountDraft(buyMode.on);
  const announce = useHomeKeys({
    keys, home, walletReady, onPortfolio, onPreset, onBuyMode: buyMode.toggle, onSwap: () => swap.open({ fromShortcut: true }),
    onDisplay: openDisplay,
    onHelp: () => setHotkeysOpen((open) => !open),
  });

  useSwapActions(swap.open);
  useShellAction("openHomeSearch", openHomeSearch);
  /*
   * Home's money, lent to the shell's header. The same component every other page draws
   * (`ShellHeaderMoney`); what is Home's about it is behind it -- the board's prices move the
   * drawer's coins, its cash rows open Home's own swap, and its two pills carry the letters the
   * board teaches.
   */
  const money = (
    <ShellHeaderMoney balances={balances} portfolio={portfolio}
      keys={{ pay: keys.actions.pay, portfolio: keys.actions.portfolio }}
      presetTrigger={presetTrigger} />
  );
  usePublishHeaderExtras({
    prices: priceStatus,
    buy: desktopBuyOf(tickerTrade(latest, tapeNames)),
    hint,
    pinnedFor,
    settle,
    railKeys: keys.actions,
    payKey: keys.actions.pay,
    portfolioKey: keys.actions.portfolio,
    onDisplay: openDisplay,
    displayKey: keys.actions.display,
    buyMode: buyMode.entry,
    onHotkeys: openHotkeys,
    money,
    soundKey: keys.actions.sound,
  });

  const ctx: DesktopListContext = {
    home, nowMs, trading, balances, quickSell: portfolio.quickSell, buyMode: buyMode.wallet, blank,
    // Shift opens the buy dialog for a coin that trades; a presale has none, so Shift joins as a press does.
    tap: (buy, coin, dialog) => dialog && buy.route !== "join" ? openBuy(swap, buy.action.coin) : tap(buy, coin),
  };
  // A changed filter or timeframe starts the list again from its first rows (the board's).
  const setFilter = (list: FilterTab, next: TabFilter) => {
    home.setTabFilter(list, next);
    setPresses((now) => ({ ...now, [list]: 0 }));
  };
  const growing = (list: ListTab) => ({
    presses: presses[list],
    onMore: () => setPresses((now) => ({ ...now, [list]: now[list] + 1 })),
  });
  const listing = (list: FilterTab): TabListing => ({ filter: filters[list], ...growing(list) });
  /**
   * The tabs row's Filters slot. Trending: its Filters. Launches as a list: empty
   * (each lane's title has its own). Launches as a grid (one lane's cards, no titles): the chosen
   * lane's own filters, the same ones its title opens. Theses: their order. An empty slot keeps its room.
   */
  const tabsRowFilters = () => {
    if (tab === "trending") {
      return <TabFilters filter={filters[tab]} key={tab} home={home} onChange={(next) => setFilter(tab, next)} onOpenChange={setFiltersOpen} open={filtersOpen} timeframe={shown} />;
    }
    if (tab === "posts") return <ThesisOrderSwitch className={controls.control} home={home} />;
    if (tab !== "launches" || home.view !== "grid") return undefined;
    const lane = home.lane;
    return <LaneFiltersPopover filter={laneFilterOf(lane, home.choice(lane))} hidden={UNBACKED_FIELDS[lane]} key={lane} lane={lane}
      onFilterChange={(next, changed) => home.setChoice(lane, nextLaneChoice(lane, home.choice(lane), next, changed))}
      onOpenChange={setFiltersOpen} open={filtersOpen} place="tabs" />;
  };
  return <div className={styles.page} data-desktop-home="" data-launches={launches ? "" : undefined}>
    <div className={styles.kit} data-kit="">
      <KitDefs />
      {buyMode.on
        ? <HomeBlastBar {...typing} aim={buyMode.aim} balances={balances} news={buyMode.news} onExit={buyMode.leave}
          presetKey={keys.actions.preset} presetTrigger={presetTrigger} wallet={address} />
        : <HomeDock guest={guest} suiPrice={portfolio.suiPrice} balances={balances} ready={walletReady} loading={!walletReady || portfolio.balancesLoading}
          onPortfolio={onPortfolio} presetTrigger={presetTrigger}
          portfolioKey={keys.actions.portfolio} presetKey={keys.actions.preset} />}
    </div>
    <div className={styles.column} data-home-lists="">
      <div className={clsx("gut", styles.gut)}>
        <h1 className="vh">Home</h1>
        <section aria-label="Lists" className={styles.lists}>
          <div className={styles.kit} data-kit="">
            <DesktopTabs
              filters={tabsRowFilters()}
              keys={keys.tabs} onTab={home.openTab} onView={home.setView} tab={tab} tabs={tabs} unread={{ posts: unreadPosts }}
              view={home.view} viewKey={keys.actions.view}
              launchFilters={launches && personal.controls}
              sides={sides}
              beside={tabAction(tab)}
              search={<HomeSearch coins={searchCoins} hotkey={keys.actions.search} nowMs={nowMs} />}
              order={tabOrderControls({ keys, tabs })}
            />
          </div>
          <BuyModeFaces value={buyMode.register}>
            {launches && <TopCoins>
              <HomeStrip ctx={ctx} topSeed={topSeed} live={streaming} nowMs={nowMs} trading={trading} />
            </TopCoins>}
            <Beside board={board} guest={guest} latest={trades.latestTrade} nowMs={nowMs} on={streaming} portfolio={portfolio} shown={sides} signIn={signIn}>
              <span className="vh" ref={announcement} role="status" />
              {tab === "posts"
                // Posts draws its own tab panel inside the kit's resets.
                ? <HomePosts quickSell={portfolio.quickSell} balances={balances} frame="desktop" home={home} nowMs={nowMs} onBuy={ctx.tap} trading={trading} view={home.view} />
                : <div className={styles.kit} data-kit="">
                  {/*
                    * The board's list surface (`k-card list`). A grid of cards sits bare on the page, and so
                    * does Launches: each of its three lanes carries its own surface (`DesktopLane`), so a lane
                    * that collapses to a single lane under the threshold reads as its own list instead of the one above continuing.
                    */}
                  <div className={clsx("k-card list", home.view === "grid" || tab === "launches" ? "bare" : fadeCard.surface)}>
                  {tab === "launches" ? <LaunchesPanel personal={personal} portfolio={portfolio} signIn={signIn} streaming={streaming} {...ctx} {...growing("launches")} board={board} figuresOf={figuresOf} live={live} observe={observe} paid={paid} pops={trades.pops} read={read} staleLaneBoard={staleLaneBoard} stats={stats} tradeHistory={tradeHistory} view={home.view} />
                    : <TrendingPanel {...ctx} {...listing("trending")} bar={{ ...bar, filtersOn: trendingFiltersOn(filters.trending, shown, (next) => setFilter("trending", next)) }} board={board} live={streaming} onAll={onAll} own={own} portfolio={portfolio}
                      tradeHistory={tradeHistory} view={home.view} />}
                  </div>
                </div>}
            </Beside>
          </BuyModeFaces>
        </section>
      </div>
      <div className={styles.kit} data-kit="">
        <DesktopHotkeys hotkeys={{ keys, tabOrder: tabs, onChange: (next) => saveDesktopPrefs({ keys: next }), hidden: hiddenWalletActions(walletReady, !!onPortfolio), open: hotkeysOpen, onOpenChange: setHotkeysOpen }} />
        <span className="vh" role="status">{announce}</span>
      </div>
    </div>
    <SwapHost {...swap.host} desktopQuickPicks markets={markets} onTraded={traded} trendingLimit={shownRows("trending", 0)} />
    <WalletHost frame="desktop" />
  </div>;
}

type HomeKeysInput = Readonly<{
  keys: HomeHotkeys;
  home: HomeController;
  walletReady: boolean;
  onPortfolio?: () => void;
  onPreset: () => void;
  onSwap: () => void;
  onBuyMode: () => string | null;
  onDisplay: () => void;
  onHelp: () => void;
}>;

/**
 * Open state that belongs to the slot it opened in: a new slot (tab, view or lane) closes it, so a
 * popover that unmounted while open never reopens by itself on a later visit.
 */
function useSlotOpen(slot: string): readonly [boolean, (open: boolean) => void] {
  const [openIn, setOpenIn] = useState<string | null>(null);
  if (openIn !== null && openIn !== slot) setOpenIn(null);
  return [openIn === slot, (open: boolean) => setOpenIn(open ? slot : null)] as const;
}

/**
 * Home's keys anywhere on the page (the board's): the tabs and every action but Search (the field
 * takes its own). Quiet while typing, in a dialog or with a modifier.
 * Returns what the last key did, for the page to read out.
 */
function useHomeKeys({ keys, home, walletReady, onPortfolio, onPreset, onSwap, onBuyMode, onDisplay, onHelp }: HomeKeysInput): string {
  const pushRoute = useRoutePush();
  const run = useShellActions();
  const [said, setSaid] = useState("");
  const togglePay = () => {
    const next = home.quick.pay === "sui" ? "usdc" : "sui";
    home.setPay(next);
    return `Pay with ${quickPayCoin(next).symbol}`;
  };
  const openPanel = (panel: "openAccountMenu" | "openSound" | "openMore" | "openServiceStatus", label: string) => run(panel) ? label : null;
  const act = (action: HomeAction): string | null => {
    if (!walletReady && (action === "preset" || action === "pay")) return null;
    switch (action) {
      case "account": return openPanel("openAccountMenu", walletReady ? "Account" : "Home settings");
      case "notifications": pushRoute(NOTIFICATIONS_PATH); return "Signals";
      case "leaderboard": pushRoute(LEADERBOARD_PATH); return "Leaderboard";
      case "launch": pushRoute(LAUNCH_PATH); return "Launch";
      case "swap": onSwap(); return "Swap";
      case "buyMode": return onBuyMode();
      case "portfolio":
        if (!onPortfolio) return null;
        onPortfolio();
        return "Portfolio";
      case "sound": return openPanel("openSound", "Sound");
      case "service": return openPanel("openServiceStatus", "Service status");
      case "more": return openPanel("openMore", "More");
      case "preset":
        onPreset();
        return "Buy preset";
      case "pay": return togglePay();
      case "view": {
        const grid = home.view === "list";
        home.setView(grid ? "grid" : "list");
        return grid ? "Grid" : "List";
      }
      case "display": onDisplay(); return "Display";
      case "help": onHelp(); return "Hotkeys";
      default: return null;
    }
  };
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    const target = hotkeyTarget(event, keys, shortcutBlocked(event.target));
    if (!target) return;
    if (target.kind === "tab") home.openTab(target.tab);
    const done = target.kind === "tab" ? DESKTOP_TAB_NAME[target.tab] : act(target.action);
    if (done === null) return;
    event.preventDefault();
    setSaid(done);
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey(event);
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, []);
  return said;
}

/**
 * A filled swap reads the portfolio once more, so the header's total takes the trade. The trade path
 * already toasts the fill (as quick buy and Sell do), so there is no second toast here.
 */
function useTradedRefresh(): () => void {
  return useShellPortfolioContext().refresh;
}

/**
 * The tabs row's Filters. Trending: its sort, then market cap, volume and liquidity ranges and age, over
 * every coin or the followed ones. Launches' lanes have their own (`tabsRowFilters`).
 */
function TabFilters({ home, filter, onChange, timeframe, open, onOpenChange }: Readonly<{
  home: HomeController;
  filter: TabFilter;
  onChange: (next: TabFilter) => void;
  timeframe: TrendingWindow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}>) {
  const shared = {
    onOpenChange, open, values: filter.ranges,
    onRangeChange: (id: string, end: "min" | "max", text: string) => onChange(withRange(filter, id, end, text)),
  } as const;
  // Movers and Most holders have one order each: there Reset clears the ranges and keeps the list.
  const ranked = rankedListOf(home.sort) !== null;
  return <DesktopFilterPopover<TrendingSortKey> {...shared} ranges={trendingRanges(timeframe)}
    age={{ options: TRENDING_AGE.options, value: ageOf(filter), onChange: (next) => onChange(withAge(filter, next)) }}
    onReset={() => { onChange(NO_TAB_FILTER); if (!ranked) home.setSort("trending"); }}
    sort={ranked ? undefined : { options: TRENDING_SORTS, value: trendingSortOf(home.sort), onChange: home.setSort }} />;
}
