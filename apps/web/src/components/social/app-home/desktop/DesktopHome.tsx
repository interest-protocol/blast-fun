"use client";

import { HomeDisplay, HomeDockTools } from "#web/components/blast-ui/controls.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";

import dockStyles from "#web/components/blast-ui/HomeDock.module.css";
import Link from "next/link";
import { usePresetPrefs } from "#web/components/blast-ui/use-preset-prefs.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { headerToken } from "#web/components/blast-ui/header-figures.ts";
import { PAY_COIN_ICON } from "#web/components/blast-ui/kit/icons-coin.tsx";

import { TopCoins } from "#web/components/blast-ui/blocks/home/Display.tsx";

/*
 * Home on a desktop (761 px and wider): the board below the shared header, including
 * the tabs row with search, filters and the view switch, the open tab (Launches' three live lanes,
 * Trending with its Following chip, or Posts). The header carries your money (balance and ⚡ Preset) and
 * you; the portfolio slides in from the right. Every control runs on what the phone Home and the shell
 * already read; nothing here polls.
 */
import { initialListContent, useListContent } from "#web/components/blast-ui/list-restoration.ts";
import fadeCard from "#web/components/blast-ui/FadeCard.module.css";
import clsx from "clsx";
import { useContext, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";

import { APP_HOME_COLUMNS, type AppHome as AppHomeRead } from "@blast/core/modules/social/contracts/app-home.ts";
import type { SocialTradeCoin } from "@blast/core/modules/social/contracts/trades.ts";
import { FeedbackSheet } from "#web/components/blast-ui/FeedbackSheet.tsx";
import { useShellAction } from "#web/components/blast-ui/shell-actions.tsx";
import { KitDefs } from "#web/components/blast-ui/kit/icons-coin.tsx";
import { GuestSettings } from "#web/components/blast-ui/blocks/home/desktop/DesktopHeader.tsx";
import { usePublishHeaderExtras } from "#web/components/blast-ui/header-extras.tsx";
import { DesktopHotkeys } from "#web/components/blast-ui/blocks/home/desktop/DesktopHotkeys.tsx";
import { useAccountSwitchPending, useHeaderAccountState } from "../../use-header-account-state";
import { DesktopFilterPopover } from "#web/components/blast-ui/blocks/home/desktop/DesktopSearch.tsx";
import { LaneFiltersPopover } from "#web/components/blast-ui/blocks/home/desktop/DesktopLane.tsx";
import { trendingRanges, TRENDING_SORTS } from "#web/components/blast-ui/blocks/home/desktop/home-filter-options.ts";
import { DESKTOP_TAB_NAME, DESKTOP_TAB_ORDER } from "#web/components/blast-ui/blocks/home/desktop/desktop-tabs.ts";
import { DesktopTabs, type DesktopHomeTab } from "#web/components/blast-ui/blocks/home/desktop/DesktopTabs.tsx";
import { keysInOrder, type HomeAction, type HomeHotkeys } from "#web/components/blast-ui/blocks/home/desktop/hotkeys.ts";
import { useRoutePush } from "#web/components/blast-ui/RouteFeedback.tsx";
import { LAUNCH_PATH } from "#web/components/blast-ui/nav.ts";
import { useNow } from "#web/components/presale-pages/presales-client.ts";

import { useShellPortfolioContext } from "../../shell-portfolio-context";
import { useOpenSignIn } from "../../SignInGate";
import { ShellHeaderMoney } from "../../shell-header-money.tsx";
import { followingWindow, LANE_WORD, NO_TAB_FILTER, type FilterTab, type TabFilter, type TrendingWindow } from "../app-home-model";
import { openBuy } from "../buy-dialog";
import { tickerTrade } from "../phone-home-model";
import { usePortfolio } from "../portfolio";
import { HomePosts } from "../posts";
import { HomeSearch, openHomeSearch } from "../search";
import { SwapHost, useSwap } from "../swap";
import { SUI_COIN, USDC_COIN } from "../swap/swap-dialog-model.ts";
import { useLaunchFilters, useLaunchSwitches } from "../LaunchFilters";
import { useSignedOut } from "../use-following-rows";
import { useTapeNames } from "../../buy-alerts/tape-names";
import { useHomeBoard, useHomeMarketTicker, useHomeTradeHistory } from "../use-home-board";
import { useAnnounceTickerHint, useTickerHint } from "../use-ticker-hint.ts";
import type { HomeController } from "../use-home-controller";
import { usePayBalances } from "../use-home-rows";
import type { QuickBuyTap } from "../use-quick-buy";
import { closeWallet, WalletHost } from "../wallet";
import { boardCoins, desktopBuyOf, hotkeyTarget, laneFilterOf, moveTab, nextLaneChoice, shownRows, UNBACKED_FIELDS, withRange } from "./desktop-home-model";
import { DEFAULT_DESKTOP_PREFS, saveDesktopPrefs, useDesktopPrefs } from "./desktop-prefs";
import { LaunchesPanel, TrendingPanel, type DesktopListContext, type TabListing } from "./DesktopHomeLists";
import styles from "./DesktopHome.module.css";

const PAY_COIN = { sui: "SUI", usdc: "USDC" } as const;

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

export function DesktopHome({ home, initial, nowMs: serverNowMs, trading, live: streaming, unreadPosts, tap }: DesktopHomeProps) {
  const nowMs = useNow(serverNowMs, 30_000);
  const { guest, walletReady, sheetOpen, setSheetOpen } = useWalletSheet();
  const { keys, tabs } = useDesktopPrefs();
  const balances = usePayBalances();
  const swap = useSwap();

  const tab: DesktopHomeTab = home.tab;
  const launches = tab === "launches";
  const tradeHistory = useHomeTradeHistory();
  useHomeMarketTicker(tradeHistory, streaming);
  // A trade by any public Blast account carries their callsign and face on the pill.
  const tapeNames = useTapeNames();
  // A market event the lane feed found (a coin bonding, a buy rush...) holds the pill for its moment.
  const hint = useTickerHint();
  const followed = useMemo(() => streaming && launches ? APP_HOME_COLUMNS : [], [streaming, launches]);
  const { read, board, live, stats, staleLaneBoard, priceStatus, figuresOf, trades, announcement, observe } = useHomeBoard({ initial, initialAt: serverNowMs, nowMs, followed, tradeHistory, trackTrades: tab !== "trending" });
  useAnnounceTickerHint(announcement);

  const timeframe = home.trendingWindow;
  const filters = home.tabFilters;
  const [presses, setPresses] = useState(() => initialListContent("home-desktop-pages", NO_PRESSES));
  useListContent("home-desktop-pages", presses, setPresses);
  const [filtersOpen, setFiltersOpen] = useSlotOpen(`${tab}:${home.view}:${home.lane}`);
  const [orderOpen, setOrderOpen] = useState(false);
  const presetTrigger = useRef<HTMLButtonElement | null>(null);
  const [fromDock, setFromDock] = useState(false);
  const [headerOpen, setHeaderOpen] = useState<HeaderPopover | undefined>(undefined);
  const [feedback, setFeedback] = useState(false);

  const signIn = useOpenSignIn();
  const signedOut = useSignedOut();
  // Signed out, the chip is off whatever was saved; pressing it signs in.
  const following = home.following && !signedOut;
  const myCoins = home.myCoins && !signedOut;
  // A changed Following filter starts the list again from its first rows, as a new filter does.
  const restartTrending = () => setPresses((now) => ({ ...now, trending: 0 }));
  const onMyCoins = () => {
    if (signedOut) return signIn();
    home.setMyCoins(!myCoins);
    restartTrending();
  };
  const setFollowing = (on: boolean) => {
    home.setFollowing(on);
    restartTrending();
  };
  const onFollowing = () => signedOut ? signIn() : setFollowing(!home.following);
  const switches = useLaunchSwitches(launches);
  const portfolio = usePortfolio({
    quick: home.quick, quickBuys: home.quickBuys, tap, board: { board, figuresOf, nowMs }, balances, trading, open: sheetOpen, onOpenChange: setSheetOpen,
    rowTrades: (trading && tab !== "posts"),
    filterPositions: switches.onlyHeld,
  });
  const personal = useLaunchFilters(switches, portfolio, signIn);
  const moneyPending = !walletReady || portfolio.state.status === "loading";
  const { views: searchCoins, markets } = useMemo(() => boardCoins(board, figuresOf, nowMs), [board, figuresOf, nowMs]);
  const traded = useTradedRefresh();
  const display = useContext(HomeDisplay);
  const openDisplay = () => display?.setOpen(true);
  const openHotkeys = () => setHeaderOpen("hotkeys");
  const announce = useHomeKeys({
    keys, home, moneyPending, sheet: !moneyPending && portfolio.desktop !== null, onPortfolio: portfolio.toggle, onSwap: () => swap.open(),
    onDisplay: openDisplay,
    onHelp: () => setHeaderOpen((open) => open === "hotkeys" ? undefined : "hotkeys"),
  });

  const saveTabOrder = (next: readonly DesktopHomeTab[]) => {
    // The shortcut chosen in Hotkeys stays with its position in the strip.
    saveDesktopPrefs({ tabs: next, keys: { actions: keys.actions, tabs: keysInOrder(tabs, next, keys.tabs) } });
  };
  const ordered = tabs.some((each, index) => each !== DESKTOP_TAB_ORDER[index]);

  useShellAction("openHomeSwap", () => swap.open());
  useShellAction("openHomeSearch", openHomeSearch);
  const popover = (name: HeaderPopover) => ({ open: headerOpen === name, onOpenChange: (open: boolean) => { if (open) setFromDock(false); setHeaderOpen(open ? name : undefined); } });
  /*
   * Home's money, lent to the shell's header. The same component every other page draws
   * (`ShellHeaderMoney`); what is Home's about it is behind it -- the board's prices move the
   * drawer's coins, its cash rows open Home's own swap, and its two pills carry the letters the
   * board teaches.
   */
  const money = (
    <ShellHeaderMoney balances={balances} portfolio={portfolio}
      keys={{ pay: keys.actions.pay, portfolio: keys.actions.portfolio }}
      onCashSwap={(key) => swap.open({ from: cashTradeCoin(key) })} preset={{ ...popover("preset"), anchor: fromDock ? presetTrigger : undefined }} />
  );
  usePublishHeaderExtras({
    prices: priceStatus,
    buy: desktopBuyOf(tickerTrade(trades.latestTrade, tapeNames)),
    hint,
    names: tapeNames,
    railKeys: keys.actions,
    payKey: keys.actions.pay,
    portfolioKey: keys.actions.portfolio,
    onDisplay: openDisplay,
    displayKey: keys.actions.display,
    onHotkeys: openHotkeys,
    money,
    soundKey: keys.actions.sound,
  });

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
      return <TabFilters filter={filters[tab]} key={tab} home={home} onChange={(next) => setFilter(tab, next)} onOpenChange={setFiltersOpen} open={filtersOpen} timeframe={following || myCoins ? followingWindow(timeframe) : timeframe} />;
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
  return <div className={styles.page} data-desktop-home="" data-launches={launches ? "" : undefined}>
    <div className={styles.kit} data-kit="">
      <KitDefs />
      <HomeDock guest={guest} suiPrice={portfolio.suiPrice} balances={balances} ready={walletReady} onPreset={(button) => { presetTrigger.current = button; setFromDock(true); setHeaderOpen("preset"); }} launchKey={keys.actions.launch} />
    </div>
    <div className={styles.column}>
      <div className={clsx("gut", styles.gut)}>
        <h1 className="vh">Home</h1>
        {launches && <TopCoins />}
        <section aria-label="Lists" className={styles.lists}>
          <div className={styles.kit} data-kit="">
            <DesktopTabs
              filters={tabsRowFilters()}
              keys={keys.tabs} onTab={home.openTab} onView={home.setView} tab={tab} tabs={tabs} unread={{ posts: unreadPosts }}
              view={home.view} viewKey={keys.actions.view}
              launchFilters={launches && personal.controls}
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
              ? <HomePosts balances={balances} frame="desktop" home={home} nowMs={nowMs} onBuy={ctx.tap} trading={trading} view={home.view} />
              : <div className={styles.kit} data-kit="">
                {/*
                  * The board's list surface (`k-card list`). A grid of cards sits bare on the page, and so
                  * does Launches: each of its three lanes carries its own surface (`DesktopLane`), so a lane
                  * that collapses to a single lane under the threshold reads as its own list instead of the one above continuing.
                  */}
                <div className={clsx("k-card list", home.view === "grid" || tab === "launches" ? "bare" : fadeCard.surface)}>
                {tab === "launches" ? <LaunchesPanel personal={personal} {...ctx} {...growing("launches")} board={board} figuresOf={figuresOf} live={live} observe={observe} pops={trades.pops} read={read} staleLaneBoard={staleLaneBoard} stats={stats} view={home.view} />
                  : <TrendingPanel {...ctx} {...listing("trending")} board={board} following={following} myCoins={myCoins} onMyCoins={onMyCoins} live={streaming} onAll={() => setFollowing(false)}
                    onFollowing={onFollowing} onWindow={pickTimeframe} signedOut={signedOut} tradeHistory={tradeHistory} view={home.view} window={timeframe} />}
                </div>
              </div>}
          </div>
        </section>
      </div>
      <div className={styles.kit} data-kit="">
        <DesktopHotkeys hotkeys={{ keys, tabOrder: tabs, onChange: (next) => saveDesktopPrefs({ keys: next }), hidden: walletReady ? HIDDEN_ACTIONS : [...HIDDEN_ACTIONS, "pay"], ...popover("hotkeys") }} />
        <span className="vh" role="status">{announce}</span>
      </div>
    </div>
    <FeedbackSheet onClose={() => setFeedback(false)} open={feedback} />
    <SwapHost {...swap.host} desktopQuickPicks markets={markets} onTraded={traded} trendingLimit={shownRows("trending", 0)} />
    <WalletHost frame="desktop" />
  </div>;
}

/** A cash row's coin (SUI or USDC by its type), as the Swap dialog takes it: the dialog fills in what you hold. */
function cashTradeCoin(coinType: string): SocialTradeCoin {
  const coin = coinType === USDC_COIN.coinType ? USDC_COIN : SUI_COIN;
  return { coin_type: coin.coinType, symbol: coin.symbol, name: coin.name, decimals: coin.decimals, icon_url: null, usd_price: null, presale_id: null };
}

type HomeKeysInput = Readonly<{
  keys: HomeHotkeys;
  home: HomeController;
  /** Signed in with a portfolio: its key opens the sheet. */
  sheet: boolean;
  moneyPending: boolean;
  onPortfolio: () => void;
  onSwap: () => void;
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
 * takes its own) and Blast mode (no host yet). Quiet while typing, in a dialog or with a modifier.
 * Returns what the last key did, for the page to read out.
 */
function useHomeKeys({ keys, home, moneyPending, sheet, onPortfolio, onSwap, onDisplay, onHelp }: HomeKeysInput): string {
  const pushRoute = useRoutePush();
  const [said, setSaid] = useState("");
  const act = (action: HomeAction): string | null => {
    switch (action) {
      case "launch": pushRoute(LAUNCH_PATH); return "Launch";
      case "swap": onSwap(); return "Swap";
      case "portfolio":
        if (!sheet) return null;
        onPortfolio();
        return "Portfolio";
      case "sound": {
        const speaker = document.querySelector<HTMLButtonElement>("[data-desktop-corner] [data-sound-trigger]");
        if (!speaker) return null;
        speaker.click();
        return "Sound";
      }
      case "pay": {
        if (moneyPending) return null;
        const next = home.quick.pay === "sui" ? "usdc" : "sui";
        home.setPay(next);
        return `Pay with ${PAY_COIN[next]}`;
      }
      case "view":
        home.setView(home.view === "list" ? "grid" : "list");
        return home.view === "list" ? "Grid" : "List";
      case "display": onDisplay(); return "Display";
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

function PayMark({ pay }: { pay: keyof typeof PAY_COIN_ICON }) {
  // eslint-disable-next-line @next/next/no-img-element -- Local 14px SVG, as in the Quick Buy sheet.
  return <img alt="" src={PAY_COIN_ICON[pay]} width={14} height={14} />;
}

function HomeDock({ guest, balances, ready, onPreset, launchKey, suiPrice }: {
  guest: boolean;
  suiPrice?: number | null;
  balances: ReturnType<typeof usePayBalances>;
  ready: boolean;
  onPreset: (button: HTMLButtonElement) => void;
  launchKey?: string;
}) {
  const [quick] = usePresetPrefs();
  const { amountsHidden } = useShellPrefs();
  const pay = quick.pay === "sui" ? "SUI" : "USDC";
  const tools = useContext(HomeDockTools);
  return <footer className={clsx(styles.dock, dockStyles.dock)} aria-label="Trading dock">
    <Link href={LAUNCH_PATH} data-header-launch="" aria-keyshortcuts={launchKey} className={dockStyles.launch}><span aria-hidden="true">+</span> Launch</Link>
    <div className={styles.dockTools}>{tools}{guest && <GuestSettings />}</div>
    {suiPrice != null && Number.isFinite(suiPrice) && suiPrice > 0 &&
      <span className={styles.quote}>SUI <b>${suiPrice.toFixed(4)}</b></span>}
    {ready && <>
      <KitButton variant="text" type="button" className={styles.preset} onClick={(event) => onPreset(event.currentTarget)}>
        <span className={styles.quickLabel}>Quick Buy</span> <b>{amountsHidden ? "•••" : quick.amount} <PayMark pay={pay} /> {pay} ⌃</b>
      </KitButton>
      {balances && !amountsHidden && <span className={styles.cash}>
        <span className={styles.available}>Available</span>
        {(["SUI", "USDC"] as const).map((token) => <span key={token}>
          <PayMark pay={token} />
          {token === "SUI" ? headerToken(balances.sui, 9) : headerToken(balances.usdc, 6)} {token}
        </span>)}
      </span>}
    </>}
  </footer>;
}
