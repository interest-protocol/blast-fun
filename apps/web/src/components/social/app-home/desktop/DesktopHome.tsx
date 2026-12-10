"use client";

/*
 * Home on a desktop (761 px and wider): the board's page. The rail, the header with the latest buy,
 * the tabs row with search, filters and the view switch, the open tab (Launches' three live lanes,
 * Trending with its Following chip, or Posts). The header carries your money (balance and ⚡ Preset) and
 * you; the portfolio slides in from the right. Every control runs on what the phone Home and the shell
 * already read; nothing here polls.
 */
import clsx from "clsx";
import { useRouter } from "next/navigation";
import { useContext, useEffect, useEffectEvent, useMemo, useState } from "react";

import { HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import { APP_HOME_COLUMNS, type AppHome as AppHomeRead } from "@blast/core/modules/social/contracts/app-home.ts";
import type { SocialTradeCoin } from "@blast/core/modules/social/contracts/trades.ts";
import { useSoundEnabled } from "#web/components/blast-feel/feel-sound-pref.ts";
import { FeedbackSheet } from "#web/components/blast-ui/FeedbackSheet.tsx";
import { ServiceStatus } from "#web/components/blast-ui/ServiceStatus.tsx";
import { HomeIcon, MoonIcon, SearchIcon, SunIcon, SwapIcon } from "#web/components/blast-ui/Icons.tsx";
import { KitDefs } from "#web/components/blast-ui/kit/icons-coin.tsx";
import { FeedbackIcon, InvitesIcon, ProfileIcon, SettingsIcon, VestingIcon } from "#web/components/blast-ui/kit/icons-overlay.tsx";
import { DesktopCorner } from "#web/components/blast-ui/blocks/home/desktop/DesktopCorner.tsx";
import { DesktopHeader, type DesktopAccountItem } from "#web/components/blast-ui/blocks/home/desktop/DesktopHeader.tsx";
import { DesktopHotkeys } from "#web/components/blast-ui/blocks/home/desktop/DesktopHotkeys.tsx";
import { DesktopBalance } from "#web/components/blast-ui/blocks/home/desktop/DesktopPortfolio.tsx";
import type { WalletTab } from "#web/components/blast-ui/blocks/home/wallet/wallet-icons.tsx";
import { DesktopPreset } from "#web/components/blast-ui/blocks/home/desktop/DesktopPreset.tsx";
import { DesktopRail, type DesktopRailItem } from "#web/components/blast-ui/blocks/home/desktop/DesktopRail.tsx";
import { KeyboardIcon } from "#web/components/blast-ui/blocks/home/desktop/desktop-icons.tsx";
import type { PayCoin } from "#web/components/blast-ui/kit/icons-coin.tsx";
import { useViewerAvatar } from "../use-viewer-avatar.ts";
import { useAccountSwitchPending, useHeaderAccountState } from "../../use-header-account-state";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { HomeWalletSwitcher } from "../../AccountSwitchItems";
import { kitToast } from "#web/components/blast-ui/kit/kit-toast.tsx";
import { useHomeHeaderWallet } from "../use-trading-portfolio";
import { DesktopFilterPopover } from "#web/components/blast-ui/blocks/home/desktop/DesktopSearch.tsx";
import { LaneFiltersPopover } from "#web/components/blast-ui/blocks/home/desktop/DesktopLane.tsx";
import { trendingRanges, TRENDING_SORTS } from "#web/components/blast-ui/blocks/home/desktop/home-filter-options.ts";
import { DESKTOP_TAB_NAME, DESKTOP_TAB_ORDER } from "#web/components/blast-ui/blocks/home/desktop/desktop-tabs.ts";
import { DesktopTabs, type DesktopHomeTab } from "#web/components/blast-ui/blocks/home/desktop/DesktopTabs.tsx";
import { keysInOrder, type HomeAction, type HomeHotkeys } from "#web/components/blast-ui/blocks/home/desktop/hotkeys.ts";
import { useRoutePush } from "#web/components/blast-ui/RouteFeedback.tsx";
import { CLAIMS_PATH, HOME_PATH, INVITES_PATH, LAUNCH_PATH, NOTIFICATIONS_PATH, profilePath, SETTINGS_PATH } from "#web/components/blast-ui/nav.ts";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { applyTheme, useIsDark, useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useNow } from "#web/components/presale-pages/presales-client.ts";
import { publicErrorMessage } from "#web/lib/errors.ts";
import { compactFigure } from "#web/lib/market-format.ts";
import { SITE_DOCS_URL, SITE_TELEGRAM_URL, SITE_X_URL } from "#web/lib/site.ts";

import { WarmAccountSettingsContext } from "../../settings/use-account-settings-sync";
import { useSoundSwitch } from "../../settings/use-sound-switch";
import { useShellPortfolioContext } from "../../shell-portfolio-context";
import { useSignInGate, useSocialViewer } from "../../SignInGate";
import { followingWindow, LANE_WORD, NO_TAB_FILTER, SLIPPAGE_CHOICES, type FilterTab, type QuickPay, type TabFilter, type TrendingWindow } from "../app-home-model";
import { openBuy } from "../buy-dialog";
import { quickPercentPresets, tickerTrade } from "../phone-home-model";
import { usePortfolio } from "../portfolio";
import { HomePosts } from "../posts";
import { HomeSearch, openHomeSearch } from "../search";
import { SwapHost, useSwap } from "../swap";
import { SUI_COIN, USDC_COIN } from "../swap/swap-dialog-model.ts";
import { useSignedOut } from "../use-following-rows";
import { useHomeBoard, useHomeTradeHistory } from "../use-home-board";
import type { HomeController } from "../use-home-controller";
import { usePayBalances } from "../use-home-rows";
import type { QuickBuyTap } from "../use-quick-buy";
import { closeWallet, openWallet, useWallet, WalletHost } from "../wallet";
import { boardCoins, desktopBuyOf, hotkeyTarget, laneFilterOf, moveTab, nextLaneChoice, shownRows, UNBACKED_FIELDS, withRange } from "./desktop-home-model";
import { DEFAULT_DESKTOP_PREFS, saveDesktopPrefs, useDesktopPrefs } from "./desktop-prefs";
import { LaunchesPanel, TrendingPanel, type DesktopListContext, type TabListing } from "./DesktopHomeLists";
import styles from "./DesktopHome.module.css";

const PAY_COIN = { sui: "SUI", usdc: "USDC" } as const;
const PAY_DECIMALS: Readonly<Record<QuickPay, number>> = { sui: 9, usdc: 6 };
const slippageText = (bps: number) => String(bps / 100);

type HeaderPopover = "preset" | "hotkeys";
/** Blast mode is out of this Home (desktop board only, not built yet): its hotkey row stays hidden. */
const HIDDEN_ACTIONS: readonly HomeAction[] = ["blast"];

/** The tabs with a list that grows: Launches, and Trending (with a tabs-row Filters). */
type ListTab = "launches" | FilterTab;
/** Show more presses per list tab, none at first. */
const NO_PRESSES: Readonly<Record<ListTab, number>> = { launches: 0, trending: 0 };

export type DesktopHomeProps = Readonly<{
  home: HomeController;
  initial: AppHomeRead | null;
  /** The display clock's start (the server time on first paint). */
  nowMs: number;
  trading: boolean;
  unreadPosts: boolean;
  tap: QuickBuyTap;
  /** False until the width is known to be a desktop's: the lane stream waits for it. */
  live: boolean;
}>;

/**
 * The header's money: your balance pill, which opens the portfolio drawer (its Deposit, Withdraw and Bridge
 * open as pages inside it, drawn by a wallet host of their own), then the ⚡ Preset. A guest sees the Preset only.
 */
function HeaderMoney({ home, keys, balances, desktop, loading, signedIn, walletReady, onCashSwap, preset }: Readonly<{
  home: HomeController;
  keys: HomeHotkeys;
  balances: Readonly<Record<QuickPay, string>> | null;
  desktop: ReturnType<typeof usePortfolio>["desktop"];
  loading: boolean;
  signedIn: boolean;
  walletReady: boolean;
  onCashSwap: (key: string) => void;
  preset: Readonly<{ open: boolean; onOpenChange: (open: boolean) => void }>;
}>) {
  const { amountsHidden } = useShellPrefs();
  const payBalances = usePayBalanceText(walletReady, balances);
  const pages = useDrawerPages(walletReady && desktop?.open === true);
  const { quick } = home;
  const presetPop = (
    <DesktopPreset
      amount={quick.amount || null} amountsHidden={amountsHidden} balances={payBalances}
      onAmount={(amount) => home.setQuick({ ...quick, amount })}
      onPay={(coin) => home.setPay(coin === "SUI" ? "sui" : "usdc")}
      onSlippage={(text) => home.setQuick({ ...quick, slippageBps: Math.round(Number(text) * 100) })}
      pay={PAY_COIN[quick.pay]} payKey={keys.actions.pay} presets={quickPercentPresets(quick.pay, balances?.[quick.pay])}
      slippage={slippageText(quick.slippageBps)} slippages={SLIPPAGE_CHOICES.map(slippageText)}
      {...preset}
    />
  );
  if (!signedIn) return presetPop;
  const portfolio = walletReady && desktop ? { ...desktop, hotkey: keys.actions.portfolio, onSwap: onCashSwap, ...pages } : null;
  return <>
    <DesktopBalance loading={!walletReady || loading} onWallet={() => openWallet("deposit")} portfolio={portfolio} />
    {presetPop}
  </>;
}

/** The portfolio drawer's money pages: the open one, and a wallet host of their own to draw its panel. */
function useDrawerPages(open: boolean) {
  const wallet = useWallet();
  return {
    page: wallet.place === "drawer" && wallet.view !== "wallet" ? wallet.view : null,
    onPage: (next: WalletTab | null) => (next ? openWallet(next, "drawer") : closeWallet("drawer")),
    pageBody: <WalletHost active={open} frame="desktop" place="drawer" />,
  };
}

/**
 * Typing in a field, the search panel open, a dialog over the page, or focus in a popover (Filters,
 * Preset): Home's keys stay quiet. A field in a dialog that is animating out (`data-closed`) keeps
 * focus until the exit ends; a key then is not typing.
 */
function keysQuiet(target: EventTarget | null): boolean {
  if (document.querySelector('dialog[open], [aria-modal="true"], [role="dialog"][data-open]')) return true;
  if (!(target instanceof HTMLElement) || target.closest("[data-closed]")) return false;
  if (target.closest('[role="dialog"]')) return true;
  return /^(input|textarea|select)$/i.test(target.tagName) || target.isContentEditable;
}

export function DesktopHome({ home, initial, nowMs: serverNowMs, trading, live: streaming, unreadPosts, tap }: DesktopHomeProps) {
  const nowMs = useNow(serverNowMs, 30_000);
  const router = useRouter();
  const run = useShellActions();
  const viewer = useSocialViewer();
  const warmSettings = useContext(WarmAccountSettingsContext);
  const avatar = useViewerAvatar();
  const { wallet: activeWallet, pending: walletPending } = useHomeHeaderWallet();
  const accountState = useHeaderAccountState(walletPending);
  const switchingWallet = useAccountSwitchPending();
  const walletReady = accountState === "signed-in" && !switchingWallet;
  const gate = useSignInGate();
  const dark = useIsDark();
  const soundOn = useSoundEnabled();
  const setSound = useSoundSwitch();
  const { keys, tabs } = useDesktopPrefs();
  const balances = usePayBalances();
  const swap = useSwap();

  const tab: DesktopHomeTab = home.tab;
  const launches = tab === "launches";
  const tradeHistory = useHomeTradeHistory();
  const followed = useMemo(() => streaming && launches ? APP_HOME_COLUMNS : [], [streaming, launches]);
  const { read, board, live, stats, staleLaneBoard, figuresOf, trades, announcement, observe } = useHomeBoard({ initial, initialAt: serverNowMs, nowMs, followed, tradeHistory, trackTrades: tab !== "trending" });

  const timeframe = home.trendingWindow;
  const filters = home.tabFilters;
  const [presses, setPresses] = useState(NO_PRESSES);
  const [menuOpen, setMenuOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useSlotOpen(`${tab}:${home.view}:${home.lane}`);
  const [orderOpen, setOrderOpen] = useState(false);
  const [headerOpen, setHeaderOpen] = useState<HeaderPopover | undefined>(undefined);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [feedback, setFeedback] = useState(false);

  if (!walletReady && sheetOpen) setSheetOpen(false);
  useEffect(() => {
    if (walletReady) return () => closeWallet("drawer");
  }, [walletReady]);

  const logOut = () => {
    setMenuOpen(false);
    void viewer.signOut?.().catch((error: unknown) => {
      const message = publicErrorMessage(error, "Sign-out did not finish. Try again.", "sign_out_failed");
      kitToast({ tone: "err", text: <DiagnosticText message={message} />, wrapText: true });
    });
  };
  const signIn = () => { if (!run("openSignIn")) router.push(gate.signInHref); };
  const signedOut = useSignedOut();
  // Signed out, the chip is off whatever was saved; pressing it signs in.
  const following = home.following && !signedOut;
  // A changed Following filter starts the list again from its first rows, as a new filter does.
  const restartTrending = () => setPresses((now) => ({ ...now, trending: 0 }));
  const setFollowing = (on: boolean) => {
    home.setFollowing(on);
    restartTrending();
  };
  const onFollowing = () => signedOut ? signIn() : setFollowing(!home.following);
  const portfolio = usePortfolio({
    home, tap, board: { board, figuresOf }, balances, trading, nowMs, open: sheetOpen, onOpenChange: setSheetOpen,
    rowTrades: trading && tab !== "posts",
  });
  const signedIn = viewer.signedIn && !viewer.sessionPending;
  const { views: searchCoins, markets } = useMemo(() => boardCoins(board, figuresOf, nowMs), [board, figuresOf, nowMs]);
  const traded = useTradedRefresh();
  const openHotkeys = () => setHeaderOpen("hotkeys");
  const announce = useHomeKeys({
    keys, home, sheet: walletReady && portfolio.desktop !== null, onPortfolio: portfolio.toggle, onSwap: () => swap.open(),
    onFollowing: () => {
      if (signedOut) {
        signIn();
        return null;
      }
      // On Trending with the chip on, the key turns it off; anywhere else it opens Trending with it on.
      if (tab === "trending" && home.following) {
        setFollowing(false);
        return "Following off";
      }
      home.openFollowing();
      restartTrending();
      return "Following on";
    },
    onHelp: () => setHeaderOpen((open) => open === "hotkeys" ? undefined : "hotkeys"),
  });

  const saveTabOrder = (next: readonly DesktopHomeTab[]) => {
    // The shortcut chosen in Hotkeys stays with its position in the strip.
    saveDesktopPrefs({ tabs: next, keys: { actions: keys.actions, tabs: keysInOrder(tabs, next, keys.tabs) } });
  };
  const ordered = tabs.some((each, index) => each !== DESKTOP_TAB_ORDER[index]);

  const railItems: readonly DesktopRailItem[] = [
    { id: "home", label: "Home", icon: <HomeIcon />, href: HOME_PATH },
    { id: "search", label: "Search", icon: <SearchIcon />, hotkey: keys.actions.search, onPress: openHomeSearch },
    { id: "swap", label: "Swap", icon: <SwapIcon />, hotkey: keys.actions.swap, onPress: () => swap.open() },
    { id: "vesting", label: "Vesting", icon: <VestingIcon />, href: CLAIMS_PATH },
  ];
  const { preferences, account } = desktopAccountMenu(dark, viewer.callsign, () => setFeedback(true), openHotkeys);
  const popover = (name: HeaderPopover) => ({ open: headerOpen === name, onOpenChange: (open: boolean) => setHeaderOpen(open ? name : undefined) });
  const money = (
    <HeaderMoney balances={walletReady ? balances : null} desktop={portfolio.desktop} home={home} keys={keys} loading={portfolio.state.status === "loading"}
      onCashSwap={(key) => swap.open({ from: cashTradeCoin(key) })} preset={popover("preset")} signedIn={signedIn} walletReady={walletReady} />
  );

  const ctx: DesktopListContext = {
    home, nowMs, trading, balances, quickSell: portfolio.quickSell,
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
   * lane's own filters, the same ones its title opens. Posts: empty. An empty slot keeps its room.
   */
  const tabsRowFilters = () => {
    if (tab === "trending") {
      return <TabFilters filter={filters[tab]} key={tab} home={home} onChange={(next) => setFilter(tab, next)} onOpenChange={setFiltersOpen} open={filtersOpen} timeframe={following ? followingWindow(timeframe) : timeframe} />;
    }
    if (tab !== "launches" || home.view !== "grid") return undefined;
    const lane = home.lane;
    return <LaneFiltersPopover filter={laneFilterOf(lane, home.choice(lane))} hidden={UNBACKED_FIELDS[lane]} key={lane} lane={lane}
      onFilterChange={(next, changed) => home.setChoice(lane, nextLaneChoice(lane, home.choice(lane), next, changed))}
      onOpenChange={setFiltersOpen} open={filtersOpen} place="tabs" title={LANE_WORD[lane]} />;
  };
  const pickTimeframe = (next: TrendingWindow) => {
    home.setTrendingWindow(next);
    restartTrending();
  };
  return <div className={styles.page} data-desktop-home="">
    <div className={styles.kit} data-kit="">
      <KitDefs />
      <DesktopRail launch={{ href: LAUNCH_PATH, hotkey: keys.actions.launch }} active="home" blastMode={null} homeHref={HOME_PATH}
        hotkeys={{ shortcut: keys.actions.help, onOpen: openHotkeys }} items={railItems} more={[]} notificationsHref={NOTIFICATIONS_PATH} profileHref={null} />
    </div>
    <div className={styles.column}>
      <div className={styles.kit} data-kit="">
        <DesktopHeader
          money={money}
          walletSwitcher={<HomeWalletSwitcher activeWallet={activeWallet} />}
          buy={desktopBuyOf(tickerTrade(trades.latestTrade))} onSignIn={signIn}
          accountState={accountState}
          switchingWallet={switchingWallet}
          guestMenu={preferences}
          account={viewer.signedIn ? {
            avatar: avatar.src, avatarCard: avatar.card, menu: account, menuOpen,
            onMenuOpenChange: (open) => {
              setMenuOpen(open);
              if (open) warmSettings();
            },
            onLogOut: logOut,
          } : null}
        />
      </div>
      <main className={`gut ${styles.gut}`}>
        <h1 className="vh">Home</h1>
        <section aria-label="Lists" className={styles.lists} data-lane-switch={tab === "launches" && home.view === "grid" ? "" : undefined}>
          <div className={styles.kit} data-kit="">
            <DesktopTabs
              filters={tabsRowFilters()}
              keys={keys.tabs} onTab={home.openTab} onView={home.setView} tab={tab} tabs={tabs} unread={{ posts: unreadPosts }}
              view={home.view} viewKey={keys.actions.view}
              search={<HomeSearch coins={searchCoins} helpKey={keys.actions.help} hotkey={keys.actions.search} nowMs={nowMs} onHotkeys={openHotkeys} />}
              order={{
                onMove: (moved, to) => saveTabOrder(moveTab(tabs, moved, to)),
                onReset: () => saveTabOrder(DEFAULT_DESKTOP_PREFS.tabs),
                changed: ordered,
                open: orderOpen,
                onOpenChange: setOrderOpen,
              }}
            />
          </div>
          <div className={styles.body}>
            <span className="vh" ref={announcement} role="status" />
            {tab === "posts"
              // Posts draws its own tab panel inside the kit's resets.
              ? <HomePosts balances={balances} frame="desktop" home={home} nowMs={nowMs} onBuy={tap} trading={trading} view={home.view} />
              : <div className={styles.kit} data-kit="">
                {/*
                  * The board's list surface (`k-card list`). A grid of cards sits bare on the page, and so
                  * does Launches: each of its three lanes carries its own surface (`DesktopLane`), so a lane
                  * that wraps under another at 1024 reads as its own list instead of the one above continuing.
                  */}
                <div className={clsx("k-card list", (home.view === "grid" || tab === "launches") && "bare")}>
                {tab === "launches" ? <LaunchesPanel {...ctx} {...growing("launches")} board={board} figuresOf={figuresOf} live={live} observe={observe} pops={trades.pops} read={read} staleLaneBoard={staleLaneBoard} stats={stats} view={home.view} />
                  : <TrendingPanel {...ctx} {...listing("trending")} board={board} following={following} live={streaming} onAll={() => setFollowing(false)}
                    onFollowing={onFollowing} onWindow={pickTimeframe} signedOut={signedOut} tradeHistory={tradeHistory} view={home.view} window={timeframe} />}
                </div>
              </div>}
          </div>
        </section>
      </main>
      <div className={styles.kit} data-kit="">
        <DesktopHotkeys hotkeys={{ keys, tabOrder: tabs, onChange: (next) => saveDesktopPrefs({ keys: next }), hidden: HIDDEN_ACTIONS, ...popover("hotkeys") }} />
        <DesktopCorner links={{ docs: SITE_DOCS_URL, x: SITE_X_URL, telegram: SITE_TELEGRAM_URL }}
          sound={{ on: soundOn, onChange: (on) => setSound(on) }} soundKey={keys.actions.sound} status={<ServiceStatus corner />} />
        <span className="vh" role="status">{announce}</span>
      </div>
    </div>
    <FeedbackSheet onClose={() => setFeedback(false)} open={feedback} />
    <SwapHost {...swap.host} desktopQuickPicks markets={markets} onTraded={traded} trendingLimit={shownRows("trending", 0)} />
    <WalletHost frame="desktop" />
    {portfolio.runner}
  </div>;
}

/** A cash row's coin (SUI or USDC by its type), as the Swap dialog takes it: the dialog fills in what you hold. */
function cashTradeCoin(coinType: string): SocialTradeCoin {
  const coin = coinType === USDC_COIN.coinType ? USDC_COIN : SUI_COIN;
  return { coin_type: coin.coinType, symbol: coin.symbol, name: coin.name, decimals: coin.decimals, icon_url: null, usd_price: null, presale_id: null };
}

function desktopAccountMenu(dark: boolean, callsign: string | null, openFeedback: () => void, openHotkeys: () => void) {
  const preferences: readonly DesktopAccountItem[] = [
    { label: dark ? "Light theme" : "Dark theme", icon: dark ? <SunIcon /> : <MoonIcon />, onPress: () => applyTheme(dark ? "light" : "dark", document.activeElement) },
    { label: "Feedback", icon: <FeedbackIcon />, onPress: () => openFeedback() },
    { label: "Hotkeys", icon: <KeyboardIcon />, onPress: openHotkeys },
  ];
  const account: readonly DesktopAccountItem[] = [
    ...(callsign ? [{ label: "Profile", href: profilePath(callsign), icon: <ProfileIcon /> }] : []),
    { label: "Invites", href: INVITES_PATH, icon: <InvitesIcon /> },
    { label: "Settings", href: SETTINGS_PATH, icon: <SettingsIcon /> },
    ...preferences,
  ];
  return { preferences, account };
}

type HomeKeysInput = Readonly<{
  keys: HomeHotkeys;
  home: HomeController;
  /** Signed in with a portfolio: its key opens the sheet. */
  sheet: boolean;
  onPortfolio: () => void;
  onSwap: () => void;
  onHelp: () => void;
  /** The Following key: what it did, for the dock to read out (null when it only opened sign-in). */
  onFollowing: () => string | null;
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
 * takes its own) and Blast mode (no host yet). Quiet while typing, in a dialog or with a modifier.
 * Returns what the last key did, for the page to read out.
 */
function useHomeKeys({ keys, home, sheet, onPortfolio, onSwap, onHelp, onFollowing }: HomeKeysInput): string {
  const pushRoute = useRoutePush();
  const soundOn = useSoundEnabled();
  const setSound = useSoundSwitch();
  const [said, setSaid] = useState("");
  const act = (action: HomeAction): string | null => {
    switch (action) {
      case "launch": pushRoute(LAUNCH_PATH); return "Launch";
      case "swap": onSwap(); return "Swap";
      case "portfolio":
        if (!sheet) return null;
        onPortfolio();
        return "Portfolio";
      case "sound": setSound(!soundOn); return soundOn ? "Sound off" : "Sound on";
      case "pay": {
        const next = home.quick.pay === "sui" ? "usdc" : "sui";
        home.setPay(next);
        return `Pay with ${PAY_COIN[next]}`;
      }
      case "following": return onFollowing();
      case "view":
        home.setView(home.view === "list" ? "grid" : "list");
        return home.view === "list" ? "Grid" : "List";
      case "help": onHelp(); return "Hotkeys";
      default: return null;
    }
  };
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    const target = hotkeyTarget(event, keys, keysQuiet(event.target));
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

/** The signing wallet's pay balances as the Preset shows them, even when its portfolio total is unavailable; null signed out. */
function usePayBalanceText(signedIn: boolean, balances: Readonly<Record<QuickPay, string>> | null): Readonly<Record<PayCoin, string>> | null {
  const { amountsHidden } = useShellPrefs();
  if (!signedIn) return null;
  const balance = (coin: QuickPay) => amountsHidden ? HIDDEN_AMOUNT : compactFigure(balances?.[coin] ?? null, PAY_DECIMALS[coin]) ?? "";
  return { SUI: balance("sui"), USDC: balance("usdc") };
}

/**
 * A filled swap reads the portfolio once more, so the header's total takes the trade. The trade path
 * already toasts the fill (as quick buy and Sell do), so there is no second toast here.
 */
function useTradedRefresh(): () => void {
  return useShellPortfolioContext().refresh;
}

type TrendingSortValue = (typeof TRENDING_SORTS)[number]["value"];

/**
 * The tabs row's Filters. Trending: its sort, then market cap and volume ranges (Liquidity stays out:
 * no read carries it), over every coin or the followed ones. Launches' lanes have their own (`tabsRowFilters`).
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
  const sort = TRENDING_SORTS.find((option) => option.value === home.sort)?.value ?? "trending";
  return <DesktopFilterPopover<TrendingSortValue> {...shared} ranges={trendingRanges(timeframe)}
    onReset={() => { onChange(NO_TAB_FILTER); home.setSort("trending"); }} sort={{ options: TRENDING_SORTS, value: sort, onChange: home.setSort }} />;
}
