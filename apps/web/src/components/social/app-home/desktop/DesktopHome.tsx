"use client";

/*
 * Home on a desktop (761 px and wider): the board's page. The rail, the header with the latest buy,
 * the tabs row with search, filters and the view switch, the open tab (Launches' three live lanes,
 * Trending, Following or Posts), and the dock with your portfolio and the ⚡ amount. Every control
 * runs on what the phone Home and the shell already read; nothing here polls.
 */
import clsx from "clsx";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";

import { HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import type { SocialTradeCoin } from "@blast/core/web/contracts/trades.ts";
import { APP_HOME_COLUMNS, type AppHome as AppHomeRead } from "@blast/core/modules/social/contracts/app-home.ts";
import { useSoundEnabled } from "#web/components/blast-feel/feel-sound-pref.ts";
import { FeedbackSheet } from "#web/components/blast-ui/FeedbackSheet.tsx";
import { HomeIcon, SearchIcon, SwapIcon } from "#web/components/blast-ui/Icons.tsx";
import { KitDefs } from "#web/components/blast-ui/kit/icons-coin.tsx";
import { FeedbackIcon, InvitesIcon, ProfileIcon, SettingsIcon, VestingIcon } from "#web/components/blast-ui/kit/icons-overlay.tsx";
import { DocsIcon } from "#web/components/blast-ui/blocks/home/desktop/desktop-icons.tsx";
import { DesktopDock, type DesktopDockProps } from "#web/components/blast-ui/blocks/home/desktop/DesktopDock.tsx";
import { DesktopHeader, type DesktopAccountItem } from "#web/components/blast-ui/blocks/home/desktop/DesktopHeader.tsx";
import { DesktopRail, type DesktopRailItem, type DesktopRailMoreItem } from "#web/components/blast-ui/blocks/home/desktop/DesktopRail.tsx";
import { useViewerAvatar } from "../use-viewer-avatar.ts";
import { DesktopFilterPopover, HOME_RANGES, trendingRanges, TRENDING_SORTS } from "#web/components/blast-ui/blocks/home/desktop/DesktopSearch.tsx";
import { DESKTOP_TAB_NAME, DESKTOP_TAB_ORDER, DesktopTabs, type DesktopHomeTab } from "#web/components/blast-ui/blocks/home/desktop/DesktopTabs.tsx";
import { DEFAULT_HOTKEYS, keysInOrder, hotkeysChanged, setHotkey, type HomeAction, type HomeHotkeys } from "#web/components/blast-ui/blocks/home/desktop/hotkeys.ts";
import { HOME_PATH, INVITES_PATH, LAUNCH_PATH, NOTIFICATIONS_PATH, profilePath, SETTINGS_PATH, VESTING_PATH } from "#web/components/blast-ui/nav.ts";
import { kitToast } from "#web/components/blast-ui/kit/KitToast.tsx";
import { useShellAction, useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { applyTheme, useIsDark, useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useNow } from "#web/components/presale-pages/presales-client.ts";
import { compactFigure } from "#web/lib/market-format.ts";
import { SITE_DOCS_URL, SITE_TELEGRAM_URL, SITE_X_URL } from "#web/lib/site.ts";

import { useSoundSwitch } from "../../settings/use-sound-switch";
import { useShellPortfolioContext } from "../../shell-portfolio-context";
import { useSignInGate, useSocialViewer } from "../../SignInGate";
import { NO_TAB_FILTER, QUICK_PRESETS, SLIPPAGE_CHOICES, type FilterTab, type QuickPay, type TabFilter, type TrendingWindow } from "../app-home-model";
import { openBuy } from "../buy-dialog";
import { tickerBuy } from "../phone-home-model";
import { usePortfolio, type Portfolio } from "../portfolio";
import { HomePosts } from "../posts";
import { focusHomeSearch, HomeSearch, isHomeSearchOpen } from "../search";
import { SwapHost, useSwap } from "../swap";
import { useHomeBoard } from "../use-home-board";
import type { HomeController } from "../use-home-controller";
import { usePayBalances } from "../use-home-rows";
import { useQuickBuy } from "../use-quick-buy";
import { openWallet, WalletHost } from "../wallet";
import { boardCoins, desktopBuyOf, hotkeyTarget, moveTab, withRange } from "./desktop-home-model";
import { DEFAULT_DESKTOP_PREFS, keysFrom, saveDesktopPrefs, useDesktopPrefs } from "./desktop-prefs";
import { FollowingPanel, LaunchesPanel, TrendingPanel, type DesktopListContext, type TabListing } from "./DesktopHomeLists";
import styles from "./DesktopHome.module.css";

const PAY_COIN = { sui: "SUI", usdc: "USDC" } as const;
const PAY_DECIMALS: Readonly<Record<QuickPay, number>> = { sui: 9, usdc: 6 };
const slippageText = (bps: number) => String(bps / 100);

const RAIL_MORE: readonly (readonly DesktopRailMoreItem[])[] = [
  [{ label: "Vesting", href: VESTING_PATH, icon: <VestingIcon /> }],
  [{ label: "Docs", href: SITE_DOCS_URL, icon: <DocsIcon />, external: true }],
];

type DockPopover = "quick-buy" | "sound" | "hotkeys";
/** Blast mode is out of this Home (desktop board only, not built yet): its hotkey row stays hidden. */
const HIDDEN_ACTIONS: readonly HomeAction[] = ["blast"];

/** Show more presses per list tab, none at first. */
const NO_PRESSES: Readonly<Record<FilterTab, number>> = { launches: 0, trending: 0, following: 0 };

export type DesktopHomeProps = Readonly<{
  home: HomeController;
  initial: AppHomeRead | null;
  /** The display clock's start (the server time on first paint). */
  nowMs: number;
  trading: boolean;
  unreadPosts: boolean;
  /** False until the width is known to be a desktop's: the lane stream waits for it. */
  live: boolean;
}>;

/**
 * Typing in a field, the search panel open, a dialog over the page, or focus in a popover (Filters, Quick
 * buy, Hotkeys): Home's keys stay quiet. A field in a dialog that is animating out (`data-closed`) keeps
 * focus until the exit ends; a key then is not typing.
 */
function keysQuiet(target: EventTarget | null): boolean {
  if (isHomeSearchOpen() || document.querySelector('dialog[open], [aria-modal="true"]')) return true;
  if (!(target instanceof HTMLElement) || target.closest("[data-closed]")) return false;
  if (target.closest('[role="dialog"]')) return true;
  return /^(input|textarea|select)$/i.test(target.tagName) || target.isContentEditable;
}

export function DesktopHome({ home, initial, nowMs: serverNowMs, trading, live: streaming, unreadPosts }: DesktopHomeProps) {
  const nowMs = useNow(serverNowMs, 30_000);
  const router = useRouter();
  const run = useShellActions();
  const viewer = useSocialViewer();
  const avatar = useViewerAvatar();
  const gate = useSignInGate();
  const dark = useIsDark();
  const soundOn = useSoundEnabled();
  const setSound = useSoundSwitch();
  const { keys, tabs } = useDesktopPrefs();
  const { tap, runner } = useQuickBuy(home);
  const balances = usePayBalances();
  const swap = useSwap();

  const tab: DesktopHomeTab = home.tab;
  const launches = tab === "launches";
  // The board streams all three lanes while Launches shows; the header's buy pill reads its trades on every tab.
  const followed = useMemo(() => streaming && launches ? APP_HOME_COLUMNS : [], [streaming, launches]);
  const [viewed, setViewed] = useState<Readonly<{ key: string; rows: ReadonlySet<string> }>>({ key: "", rows: new Set() });
  const { read, board, live, figuresOf, trades, announcement } = useHomeBoard({ initial, initialAt: serverNowMs, followed, viewed: viewed.rows });
  const onViewed = useCallback((rows: readonly string[]) => {
    const key = rows.join(",");
    setViewed((now) => now.key === key ? now : { key, rows: new Set(rows) });
  }, []);

  const timeframe = home.trendingWindow;
  const filters = home.tabFilters;
  const [presses, setPresses] = useState(NO_PRESSES);
  const [moreOpen, setMoreOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [orderOpen, setOrderOpen] = useState(false);
  const [dockOpen, setDockOpen] = useState<DockPopover | undefined>(undefined);
  const [sheetOpen, setSheetOpen] = useState(false);
  const recoverQuickBuy = useRef(false);
  const [feedback, setFeedback] = useState(false);

  const signIn = () => { if (!run("openSignIn")) router.push(gate.signInHref); };
  const quick = home.quick;
  const viewable = tab === "launches" || tab === "trending";
  const { open: openSwap } = swap;
  const trade = useCallback((side: "buy" | "sell", coin: SocialTradeCoin) => openSwap(side === "buy" ? { to: coin } : { from: coin }), [openSwap]);
  const portfolio = usePortfolio({
    home, tap, board: { board, figuresOf }, balances, trading, nowMs, open: sheetOpen, onOpenChange: setSheetOpen, trade,
    funds: { onDeposit: () => openWallet("deposit"), onWithdraw: () => openWallet("withdraw"), onBridge: () => openWallet("bridge") },
  });
  const dockAccount = useDockAccount(portfolio.desktop, balances, (open) => {
    if (open || !recoverQuickBuy.current) return;
    recoverQuickBuy.current = false;
    setDockOpen("quick-buy");
  });
  const { views: searchCoins, markets } = useMemo(() => boardCoins(board, figuresOf, nowMs), [board, figuresOf, nowMs]);
  const traded = useTradedRefresh();
  const openHotkeys = () => setDockOpen("hotkeys");
  // A short or unset amount opens the dock's amount with the board's toast (the ⚡ and the portfolio's bolts).
  useShellAction("openQuickBuy", () => {
    const amount = Number(quick.amount);
    const other = quick.pay === "sui" ? "USDC" : "SUI";
    kitToast({ text: amount > 0 ? `Not enough ${PAY_COIN[quick.pay]}. Lower the amount, flip to ${other} or top up.` : "Set a quick buy amount first." }, { id: "quick-buy-amount" });
    if (sheetOpen) {
      // The modal keeps focus during its exit. Let it finish before opening the amount field.
      recoverQuickBuy.current = true;
      setSheetOpen(false);
      return;
    }
    setDockOpen("quick-buy");
  });
  const announce = useHomeKeys({
    keys, home, viewable, sheet: portfolio.desktop !== null, onPortfolio: portfolio.toggle, onSwap: () => swap.open(),
    onHelp: () => setDockOpen((open) => open === "hotkeys" ? undefined : "hotkeys"),
  });

  const keyChange = (changed: DesktopHomeTab, key: string) => {
    const next = setHotkey(keys, `t:${changed}`, key);
    if ("why" in next) return next.why;
    saveDesktopPrefs({ keys: next.keys });
    return null;
  };
  const ordered = tabs.some((each, index) => each !== DESKTOP_TAB_ORDER[index]);

  const railItems: readonly DesktopRailItem[] = [
    { id: "home", label: "Home", icon: <HomeIcon />, href: HOME_PATH },
    { id: "swap", label: "Swap", icon: <SwapIcon />, hotkey: keys.actions.swap, onPress: () => swap.open() },
    { id: "search", label: "Search", icon: <SearchIcon />, hotkey: keys.actions.search, onPress: focusHomeSearch },
  ];
  const account: readonly DesktopAccountItem[] = [
    ...(viewer.callsign ? [{ label: "Profile", href: profilePath(viewer.callsign), icon: <ProfileIcon /> }] : []),
    { label: "Invites", href: INVITES_PATH, icon: <InvitesIcon /> },
    { label: "Vesting", href: VESTING_PATH, icon: <VestingIcon /> },
    { label: "Settings", href: SETTINGS_PATH, icon: <SettingsIcon /> },
    { label: "Feedback", icon: <FeedbackIcon />, onPress: () => setFeedback(true) },
  ];
  const popover = (name: DockPopover) => ({ open: dockOpen === name, onOpenChange: (open: boolean) => setDockOpen(open ? name : undefined) });

  const ctx: DesktopListContext = {
    home, nowMs, trading, balances,
    tap: (buy, coin, dialog) => dialog ? openBuy(swap, buy.action.coin) : tap(buy, coin),
  };
  // A changed filter or timeframe starts the list again from its first rows (the board's).
  const setFilter = (list: FilterTab, next: TabFilter) => {
    home.setTabFilter(list, next);
    setPresses((now) => ({ ...now, [list]: 0 }));
  };
  const listing = (list: FilterTab): TabListing => ({
    filter: filters[list],
    presses: presses[list],
    onMore: () => setPresses((now) => ({ ...now, [list]: now[list] + 1 })),
  });
  const pickTimeframe = (next: TrendingWindow) => {
    home.setTrendingWindow(next);
    setPresses((now) => ({ ...now, trending: 0 }));
  };
  return <div className={styles.page} data-desktop-home="">
    <div className={styles.kit} data-kit="">
      <KitDefs />
      <DesktopRail
        active="home" avatar={avatar} blastMode={null} items={railItems} more={RAIL_MORE} moreOpen={moreOpen} notificationsHref={NOTIFICATIONS_PATH}
        onFeedback={() => setFeedback(true)} onMoreOpenChange={setMoreOpen} profileHref={viewer.callsign ? profilePath(viewer.callsign) : null}
        theme={{ current: dark ? "dark" : "light", onToggle: () => applyTheme(dark ? "light" : "dark", document.activeElement) }}
      />
    </div>
    <div className={styles.column}>
      <div className={styles.kit} data-kit="">
        <DesktopHeader
          buy={desktopBuyOf(tickerBuy(trades.buy))} homeHref={HOME_PATH} launch={{ href: LAUNCH_PATH, hotkey: keys.actions.launch }} onSignIn={signIn}
          account={viewer.signedIn ? { avatar, menu: account, menuOpen, onMenuOpenChange: setMenuOpen, onLogOut: () => void viewer.signOut?.() } : null}
        />
      </div>
      <main className={`gut ${styles.gut}`}>
        <h1 className="vh">Home</h1>
        <section aria-label="Lists" className={styles.lists}>
          <div className={styles.kit} data-kit="">
            <DesktopTabs
              filters={tab === "posts" ? undefined
                : <TabFilters filter={filters[tab]} home={home} onChange={(next) => setFilter(tab, next)} onOpenChange={setFiltersOpen} open={filtersOpen} tab={tab} timeframe={timeframe} />}
              keys={keys.tabs} onTab={home.openTab} onView={home.setView} tab={tab} tabs={tabs} unread={{ posts: unreadPosts }}
              view={viewable ? home.view : null} viewKey={keys.actions.view}
              search={<HomeSearch coins={searchCoins} helpKey={keys.actions.help} hotkey={keys.actions.search} nowMs={nowMs} onHotkeys={openHotkeys} />}
              order={{
                onMove: (moved, to) => {
                  // The keys move with the places, not with the tabs: see `keysInOrder`.
                  const next = moveTab(tabs, moved, to);
                  saveDesktopPrefs({ tabs: next, keys: { actions: keys.actions, tabs: keysInOrder(tabs, next, keys.tabs) } });
                },
                onKeyChange: keyChange,
                // A tab key an action took meanwhile clashes: then every key goes back to the board's.
                onReset: () => saveDesktopPrefs({ tabs: DEFAULT_DESKTOP_PREFS.tabs, keys: keysFrom({ ...keys, tabs: DEFAULT_HOTKEYS.tabs }) }),
                changed: ordered || hotkeysChanged({ actions: DEFAULT_HOTKEYS.actions, tabs: keys.tabs }),
                open: orderOpen,
                onOpenChange: setOrderOpen,
              }}
            />
          </div>
          <div className={styles.body}>
            <span className="vh" ref={announcement} role="status" />
            {tab === "posts"
              // Posts draws its own tab panel inside the kit's resets.
              ? <HomePosts balances={balances} frame="desktop" home={home} nowMs={nowMs} onBuy={tap} trading={trading} />
              : <div className={styles.kit} data-kit="">
                {/* The board's list surface (`k-card list`); a grid of cards sits bare on the page. */}
                <div className={clsx("k-card list", home.view === "grid" && tab !== "following" && "bare")}>
                {tab === "launches" ? <LaunchesPanel {...ctx} {...listing("launches")} board={board} figuresOf={figuresOf} live={live} onViewed={onViewed} pops={trades.pops} read={read} view={home.view} />
                  : tab === "trending" ? <TrendingPanel {...ctx} {...listing("trending")} live={streaming} onWindow={pickTimeframe} view={home.view} window={timeframe} />
                    : <FollowingPanel {...ctx} {...listing("following")} onSignIn={signIn} />}
                </div>
              </div>}
          </div>
        </section>
      </main>
      <div className={styles.kit} data-kit="">
        <DesktopDock
          account={dockAccount}
          announce={announce}
          hotkeys={{ keys, tabOrder: tabs, onChange: (next) => saveDesktopPrefs({ keys: next }), hidden: HIDDEN_ACTIONS, ...popover("hotkeys") }}
          links={{ x: SITE_X_URL, telegram: SITE_TELEGRAM_URL }}
          onPay={(coin) => home.setPay(coin === "SUI" ? "sui" : "usdc")}
          onSwap={() => swap.open()}
          pay={PAY_COIN[quick.pay]}
          quickBuy={{
            amount: quick.amount || null, presets: QUICK_PRESETS.desktop[quick.pay], onAmount: (amount) => home.setQuick({ ...quick, amount }),
            slippage: slippageText(quick.slippageBps), slippages: SLIPPAGE_CHOICES.map(slippageText),
            onSlippage: (text) => home.setQuick({ ...quick, slippageBps: Math.round(Number(text) * 100) }), ...popover("quick-buy"),
          }}
          sound={{ on: soundOn, onChange: (on) => setSound(on), ...popover("sound") }}
        />
      </div>
    </div>
    <FeedbackSheet onClose={() => setFeedback(false)} open={feedback} />
    <SwapHost {...swap.host} markets={markets} onTraded={traded} />
    <WalletHost frame="desktop" />
    {runner}
    {portfolio.runner}
  </div>;
}

type HomeKeysInput = Readonly<{
  keys: HomeHotkeys;
  home: HomeController;
  /** The open tab has the list and grid switch. */
  viewable: boolean;
  /** Signed in with a portfolio: its key opens the sheet. */
  sheet: boolean;
  onPortfolio: () => void;
  onSwap: () => void;
  onHelp: () => void;
}>;

/**
 * Home's keys anywhere on the page (the board's): the tabs and every action but Search (the field
 * takes its own) and Blast mode (no host yet). Quiet while typing, in a dialog or with a modifier.
 * Returns what the last key did, for the dock to read out.
 */
function useHomeKeys({ keys, home, viewable, sheet, onPortfolio, onSwap, onHelp }: HomeKeysInput): string {
  const router = useRouter();
  const soundOn = useSoundEnabled();
  const setSound = useSoundSwitch();
  const [said, setSaid] = useState("");
  const act = (action: HomeAction): string | null => {
    switch (action) {
      case "launch": router.push(LAUNCH_PATH); return "Launch";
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
      case "view":
        if (!viewable) return null;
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

/** The dock's account side: the portfolio (`usePortfolio`) and each pay coin's balance; null signed out or before the read. */
function useDockAccount(
  portfolio: Portfolio["desktop"],
  balances: Readonly<Record<QuickPay, string>> | null,
  onOpenChangeComplete: (open: boolean) => void,
): DesktopDockProps["account"] {
  const { amountsHidden } = useShellPrefs();
  if (!portfolio) return null;
  const balance = (coin: QuickPay) => amountsHidden ? HIDDEN_AMOUNT : compactFigure(balances?.[coin] ?? null, PAY_DECIMALS[coin]) ?? "";
  return { portfolio: { ...portfolio, onOpenChangeComplete }, balances: { SUI: balance("sui"), USDC: balance("usdc") } };
}

/**
 * A filled swap reads the portfolio once more, so the dock's total takes the trade. The trade path
 * already toasts the fill (as quick buy and Sell do), so there is no second toast here.
 */
function useTradedRefresh(): () => void {
  return useShellPortfolioContext().refresh;
}

type TrendingSortValue = (typeof TRENDING_SORTS)[number]["value"];

/**
 * The tabs row's Filters on every list: market cap and volume ranges, Verified (not on Trending,
 * whose rows are all Blast's own), and Trending's sort. Liquidity stays out: no read carries it.
 */
function TabFilters({ tab, home, filter, onChange, timeframe, open, onOpenChange }: Readonly<{
  tab: FilterTab;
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
  if (tab !== "trending") {
    return <DesktopFilterPopover {...shared} onReset={() => onChange(NO_TAB_FILTER)} onVerifiedOnlyChange={(on) => onChange({ ...filter, verified: on })}
      ranges={HOME_RANGES} verifiedOnly={filter.verified} />;
  }
  const sort = TRENDING_SORTS.find((option) => option.value === home.sort)?.value ?? "trending";
  return <DesktopFilterPopover<TrendingSortValue> {...shared} ranges={trendingRanges(timeframe).filter((range) => range.id !== "liq")}
    onReset={() => { onChange(NO_TAB_FILTER); home.setSort("trending"); }} sort={{ options: TRENDING_SORTS, value: sort, onChange: home.setSort }} />;
}
