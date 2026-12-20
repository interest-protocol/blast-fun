"use client";

import { HomeAppearanceMenu, HomeDockTools } from "#web/components/blast-ui/controls.ts";
import dockStyles from "./HomeDock.module.css";
import { HomeAppearance } from "./Appearance.tsx";
import { actionClasses } from "#web/components/blast-ui/control-classes.ts";
import { AudioMenu } from "./AudioMenu.tsx";
import clsx from "clsx";
import { Button, IconButton, IconButtonLink, type ControlSize } from "./Button";
import { usePathname } from "next/navigation";
import { useContext, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from "react";
import { useNotificationFeedback, type SubscribeNotificationArrivals } from "./notification-feedback";

import { publicErrorMessage } from "#web/lib/errors.ts";
import type { HeaderAccountState } from "#web/components/blast-ui/header-account-state.ts";
import { HeaderPendingProfile, HeaderWalletFeedback, HeaderWalletSkeleton } from "./HeaderAccountSlots";
import { AccountMenu } from "./AccountMenu";
import { PhoneHeader } from "./blocks/home/phone/PhoneHeader";
import { PhoneProfileMenu } from "./blocks/home/phone/PhoneProfileMenu";
import { PhoneTabBar } from "./blocks/home/phone/PhoneTabBar";
import { ServiceStatus } from "./ServiceStatus";
import styles from "./AppShell.module.css";
import type { BlastMenuPlacement } from "./menu-placement.ts";
import { BlastMenu, BlastMenuItem, BlastMenuLinkItem, BlastMenuTrigger, useMenuHandle, type MenuHandle } from "./BlastMenu";
import { DiagnosticText } from "./DiagnosticText";
import { FeedbackSheet } from "./FeedbackSheet";
import {
  BellIcon,
  BoltIcon,
  DotsIcon,
  PencilIcon,
  HelmetMark,
  HomeIcon,
  MoonIcon,
  PanelRightIcon,
  PlusIcon,
  SearchIcon,
  SunIcon,
  SwapIcon,
  UserIcon,
} from "./Icons";
import { MissingPageProvider } from "./shell-missing-page";
import { LeaderboardIcon } from "./kit/icons.tsx";
import { isMoreTool, MORE_TOOLS } from "./more-tools.ts";
import { AIRDROP_PATH, HOME_PATH, isHomePath, LAUNCH_PATH, LEADERBOARD_PATH, NOTIFICATIONS_PATH, profileCallsignOf, profilePath, profileSectionNavigate, SETTINGS_PATH, shellNavKeyFor, shortcutFor, type ShellActionName, type ShellNavKey } from "./nav";
import { PrimaryLink as Link, RouteLink } from "./NavigationLink";
import { SettingsIcon } from "./kit/icons-overlay.tsx";
import { useProfileSection } from "./use-profile-section.ts";
import { useIdlePreparation, useRoutePush } from "./RouteFeedback.tsx";
import { CoinPageWalletContext } from "./CoinPageWallet";
import { AccountBalance, type WalletActions } from "./AccountBalance";
import type { PortfolioSummaryState } from "./portfolio";
import { nextTheme } from "./prefs";
import { ShellActionsProvider, useShellActions } from "./shell-actions";
import type { ShellViewer } from "./shell-viewer";
import { LaunchPlus, PersonGlyph, TabGlyph } from "./blocks/home/phone/phone-icons.tsx";
import { kitSlots } from "./kit/board-slots.ts";
import { ShellAvatar } from "./ShellAvatar";
import { ShellAvatarRenderer, type RenderAvatar } from "./shell-avatar-renderer.ts";
import { ToastProvider, useToast } from "./Toasts";
import { useToastAfterReload } from "./reload-toast";
import { TooltipGroup } from "./TooltipGroup";
import { useListRestoration } from "./list-restoration.ts";
import { useHeaderExtras } from "./header-extras.tsx";
import { useRailOpen } from "./use-rail-open.ts";
import { applyTheme, setShellPref, useIsDark, useShellPrefs } from "./use-shell-prefs";
import { HistoryIcon } from "./kit/icons.tsx";
import { HISTORY_PATH } from "./nav.ts";
import { IconButton as DockButton, IconButtonLink as DockLink } from "./kit/IconButton.tsx";
import { BoardAction } from "./kit/BoardAction.tsx";
import { SITE_DOCS_URL, SITE_MAP_URL, SITE_TELEGRAM_URL, SITE_X_URL } from "#web/lib/site.ts";
import { MapIcon } from "./Icons.tsx";
import { DocsIcon, KeyboardIcon, TelegramIcon, XIcon } from "./blocks/home/desktop/desktop-icons.tsx";
import { keyShortcuts } from "./blocks/home/desktop/hotkeys.ts";

/**
 * The canonical UI's app shell (the V2 Home boards, 2026-12-02): a flush rail
 * of icons on the page's own background that opens over the page to show their
 * names (Jose, 2026-12-08), the top bar (the wallet pill, Launch and the
 * account; the helmet on phones), the page column centred beside the
 * rail, the sticky right column (Home's collapses to a 44px button), and on
 * phones a floating glass tab bar. It hosts the account menu, the toasts and the shell actions that
 * later sections fill (`shell-actions.tsx`). Layout and preferences are pure
 * CSS on the page root's attributes (`prefs.ts`), so the first paint is
 * already right; React only keeps the ARIA state in step.
 */
export type AppShellProps = Readonly<{
  /** The session is signed in (the account below may still be loading). */
  signedIn: boolean;
  /** The signed-in account; null for a visitor or while it loads. */
  viewer: ShellViewer | null;
  renderAvatar?: RenderAvatar;
  headerActions?: Readonly<{ state: HeaderAccountState; switchingWallet: boolean; accountError?: string }>;
  accountMenuItems?: (closeMenu: () => void) => ReactNode;
  onAccountMenuOpen?: () => void;
  /** The session or account is still being read: reserve its controls without offering Sign in. */
  viewerLoading?: boolean;
  viewerError?: boolean;
  onRetryAccount?: () => void;
  onRetryPortfolio?: () => void;
  /** The cross-chain bridge is on: the wallet offers Bridge beside Deposit and Withdraw. */
  bridge?: boolean;
  /** Where "Sign in" goes without a sign-in sheet: `/sign-in?next=…`. */
  signInHref: string;
  /** Ends the session; the page stays and reads as a visitor's. */
  onSignOut?: () => Promise<void>;
  portfolio: PortfolioSummaryState;
  /** Unread notifications: the account bar’s bell badge and accessible count. */
  unreadCount?: number;
  subscribeNotificationArrivals?: SubscribeNotificationArrivals;
  /** The notifications page; until it exists the item runs the `openNotifications` action. */
  notificationsHref?: string | null;
  /** Content above the page (empty by default). */
  banner?: ReactNode;
  /** The right column's cards (≥1220px). On Home they sit under "What's happening"; `null` on Home draws no column at all. */
  aside?: ReactNode;
  /** The collapsed column's own content, below its expand button (Home passes none since the coin rows). */
  asideMini?: ReactNode;
  /** Home's column header controls before the collapse button (R3-77: the "Choose cards" menu). */
  asideActions?: ReactNode;
  /** Whether this is Home (its right column has a header and collapses); by default from the path. */
  home?: boolean;
  /** Home uses the board header even while its server data is streaming. */
  homeHeader?: boolean;
  /**
   * The desktop header on every app page from 761px up.
   */
  desktopHeader?: ReactNode;
  /** Application pages share Home’s phone controls. */
  phoneChrome?: ReactNode;
  /**
   * The right-edge dock (`social/ShellCorner.tsx`): Sound, social links, documentation and service status,
   * from 761px up. Home was the only page that drew it, so the right gutter every other page keeps
   * for it stood empty.
   */
  desktopDock?: ReactNode;
  /** The current rail and tab item; by default from the path. */
  currentItem?: ShellNavKey | null;
  /**
   * Sheets and dialogs that outlive a page (sign-in, onboarding): rendered
   * after the shell, outside the route transition, inside the shell's
   * actions and toasts.
   */
  overlays?: ReactNode;
  children: ReactNode;
}>;

function useHasNavigated(pathname: string | null): boolean {
  const [firstPath] = useState(pathname);
  const [navigated, setNavigated] = useState(false);
  if (!navigated && pathname !== firstPath) setNavigated(true);
  return navigated;
}

/** A page's first surface: the right column's first card lines up with it. */
const SURFACE = "[data-surface], .card, .sbox, .seg";

function isEditable(target: EventTarget | null): target is HTMLElement {
  return target instanceof HTMLElement;
}

/** Whether a modal layer (a later section's sheet) is open; shortcuts then stay quiet. */
function dialogOpen(): boolean {
  return document.querySelector('dialog[open], [aria-modal="true"], [role="dialog"][data-open]') !== null;
}

export function AppShell({ renderAvatar, ...props }: AppShellProps) {
  return (
    <ShellActionsProvider>
      <ToastProvider>
        <ShellAvatarRenderer value={renderAvatar}>
          <TooltipGroup>
            <ShellFrame {...props} />
          </TooltipGroup>
        </ShellAvatarRenderer>
      </ToastProvider>
    </ShellActionsProvider>
  );
}

/** A profile fills the column itself (the 2026-12-11 board), as do these pages. */
function pageHidesAside(pathname: string | null, home: boolean, aside: ReactNode): boolean {
  return pathname === "/launch" || pathname === "/settings" || pathname === "/presale" || pathname === LEADERBOARD_PATH || pathname === "/competitions" || pathname?.startsWith("/competitions/") === true || pathname?.startsWith("/vesting") === true || pathname === AIRDROP_PATH || pathname?.startsWith("/coin/") === true || pathname?.startsWith(NOTIFICATIONS_PATH) === true || profileCallsignOf(pathname ?? "") !== null || (home && aside === null);
}

function PageAside({ hidden, ...props }: Parameters<typeof ShellAside>[0] & Readonly<{ hidden: boolean }>) {
  if (hidden) return null;
  return <ShellAside {...props} />;
}

/**
 * The desktop chrome around every page: the one header and the right-edge dock. A component of its
 * own so the frame below stays one readable pass of the grid, rather than growing a branch for
 * each piece of chrome the shell draws.
 */
function ShellChrome({ header, dock }: Readonly<{ header?: ReactNode; dock?: ReactNode }>) {
  return <>
    {header ? <div className={styles.deskHeader} data-shell-desk-header="">{header}</div> : null}
    {dock ? <div className={styles.deskDock}>{dock}</div> : null}
  </>;
}

/** The fallback phone header hands a focused control to the board's matching one. */
function homeHeaderFocusTarget(fallback: HTMLElement, board: HTMLElement) {
  const focused = document.activeElement;
  if (!(focused instanceof HTMLElement) || !fallback.contains(focused)) return null;
  const name = focused.getAttribute("aria-label");
  const selector = focused.hasAttribute("data-header-launch")
    ? "[data-header-launch]"
    : name ? '[aria-label="' + CSS.escape(name) + '"]' : null;
  return selector ? board.querySelector<HTMLElement>(selector) : null;
}

/** Same first paint while a page hydrates or Home streams its board. */
export function PendingPhoneFrame({ current, onSearch, onSwap }: Readonly<{
  current: "home" | "launch" | null;
  onSearch: () => void;
  onSwap: () => void;
}>) {
  return <>
    <PhoneHeader accountState="loading" homeHref={HOME_PATH} wallet={null} />
    <div className={styles.homeFallbackTabs}>
      <PhoneTabBar current={current} homeHref={HOME_PATH} launchHref={LAUNCH_PATH} onSearch={onSearch} onSwap={onSwap} profile={<PhoneProfileMenu pending profileHref={HOME_PATH} />} searchHref={HOME_PATH} />
    </div>
  </>;
}

/** The Home controls occupy their final slots while the board streams in. */
function StreamingHomeHeader({ onSearch, onSwap }: Readonly<{
  onSearch: () => void;
  onSwap: () => void;
}>) {
  const fallback = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const header = fallback.current;
    const shell = header?.parentElement;
    if (!header || !shell) return;

    const needsHomeMarker = !CSS.supports("selector(:has(*))");
    const sync = () => {
      const shown = [...shell.querySelectorAll<HTMLElement>("[data-desktop-home], [data-phone-home]")]
        .find((board) => (board.hasAttribute("data-desktop-home") ? board : board.querySelector("[data-header-launch]"))?.getClientRects().length);
      if (!shown) {
        delete shell.dataset.homeBoard;
        return;
      }
      const focus = shell.dataset.homeBoard ? null : homeHeaderFocusTarget(header, shown);
      shell.dataset.homeBoard = "ready";
      focus?.focus({ preventScroll: true });
      if (!needsHomeMarker) handoff.disconnect();
    };
    const handoff = new MutationObserver(sync);
    handoff.observe(shell, { attributeFilter: ["hidden"], childList: true, subtree: true });
    sync();
    return () => {
      handoff.disconnect();
      delete shell.dataset.homeBoard;
    };
  }, []);
  return (
    <div className={styles.homeHeaderFallback} ref={fallback}>
      <div className={dockStyles.dock}>
        <Link href={LAUNCH_PATH} data-header-launch="" className={dockStyles.launch}><span aria-hidden="true">+</span> Launch</Link>
      </div>
      <div className={styles.homeHeaderPhone} data-kit="">
        <PendingPhoneFrame current="home" onSearch={onSearch} onSwap={onSwap} />
      </div>
    </div>
  );
}

/** Desktop has its own dock. Guests on the phone need a profile trigger beside Sign in. */
function PhoneHeaderSound({ home, guest, handle, open, onOpenChange, profileRef }: Readonly<{
  home: boolean;
  guest: boolean;
  handle: MenuHandle<undefined>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  profileRef: RefObject<HTMLButtonElement | null>;
}>) {
  if (home) return null;
  return <>
    <AudioMenu profile={{ open, onOpenChange, trigger: profileRef }} />
    {guest ? (
      <BlastMenuTrigger
        aria-label="Profile menu"
        className={styles.topbarAvatar}
        handle={handle}
        render={<IconButton ref={profileRef} aria-label="Profile menu" size="touch" />}
      >
        <UserIcon />
      </BlastMenuTrigger>
    ) : null}
  </>;
}

/** The top bar's right side: the wallet pill (or the account's state) and the account. Launch heads the rail. */
function TopbarEnd({ profileRef, account, current, error, handle, headerActions, loading, onRetry, onSignIn, signInHref, signedIn, wallet }: {
  account: ShellViewer | null;
  current: ShellNavKey | null;
  headerActions?: AppShellProps["headerActions"];
  error: boolean;
  handle: ReturnType<typeof useMenuHandle<undefined>>;
  profileRef: RefObject<HTMLButtonElement | null>;
  loading: boolean;
  onRetry?: () => void;
  onSignIn: (event: MouseEvent<HTMLAnchorElement>) => void;
  signInHref: string;
  signedIn: boolean;
  wallet: Omit<Parameters<typeof ShellWallet>[0], "size">;
}) {
  const profile = (
    <TopbarAccount
      profileRef={profileRef}
      handle={handle}
      loading={headerActions ? false : loading}
      signedIn={signedIn && headerActions?.state !== "guest-pending"}
      stable={Boolean(headerActions)}
      signingIn={headerActions?.state === "guest-pending"}
      error={error}
      onRetry={onRetry}
      onSignIn={onSignIn}
      profileCurrent={current === "profile"}
      signInHref={signInHref}
      viewer={account}
    />
  );
  if (!headerActions) {
    return <>{account ? <ShellWallet {...wallet} size="chip" /> : <AccountMessage error={error} loading={loading} signedIn={signedIn} />}{profile}</>;
  }
  return (
    <div className={styles.headerActions} data-header-actions="">
      <div className={styles.headerAccount} data-header-account={headerActions.state}>
        {headerActions.state === "loading" ? (
          <><span data-header-wallet=""><HeaderWalletSkeleton /></span><span data-header-profile=""><HeaderPendingProfile /></span></>
        ) : (
          <>
            {account ? <ShellWallet {...wallet} size="chip" stable switchingWallet={headerActions.switchingWallet} /> : headerActions.state === "signed-in" ? (
              <HeaderWalletFeedback error={error} accountError={headerActions.accountError} />
            ) : null}
            {profile}
          </>
        )}
      </div>
    </div>
  );
}

/** Phone tab bar: Home, Swap, the raised Launch, Search and Profile, as icons on a floating glass bar. */
function PhoneTabs({ account, current, home, headerActions, loading, onSignIn, profileHref, run, signedIn }: {
  account: ShellViewer | null;
  current: ShellNavKey | null;
  home: boolean;
  headerActions?: AppShellProps["headerActions"];
  loading: boolean;
  onSignIn: (event: MouseEvent<HTMLAnchorElement>) => void;
  profileHref: string;
  run: ReturnType<typeof useShellActions>;
  signedIn: boolean;
}) {
  const prefetchLaunch = useIdlePreparation();
  const profileTab = (event: MouseEvent<HTMLAnchorElement>) => {
    // A signed-in trader whose account is still loading stays put instead of landing on sign-in.
    if ((signedIn && loading) || (headerActions && (loading || headerActions.switchingWallet))) event.preventDefault();
    else if (!signedIn && !loading) onSignIn(event);
  };
  const face = <span aria-hidden="true" className={styles.tabAvatar}>{account ? <ShellAvatar size={24} viewer={account} /> : headerActions?.state === "loading" ? <HeaderPendingProfile /> : <PersonGlyph size={15} />}</span>;
  return (
    <nav aria-label="Tabs" className={clsx("k-glass-thick glass-bar", styles.tabbar)} data-shell-tabbar="">
      <TabItem current={current} href={HOME_PATH} icon={<TabGlyph current={current === "home"} kind="home" />} item="home" label="Home" prefetch={current !== "home" ? true : undefined} />
      <button aria-haspopup="dialog" aria-label="Swap" className={styles.tabSwap} onClick={() => run("openTrade")} type="button">
        <TabGlyph kind="swap" />
      </button>
      <Link aria-current={current === "launch" ? "page" : undefined} aria-label="Launch" data-header-launch={headerActions ? "" : undefined} className={clsx(kitSlots.launchTab, styles.tabLaunch)} href={LAUNCH_PATH} prefetch={prefetchLaunch}>
        <span aria-hidden="true" className="tab-ln-c"><LaunchPlus /></span>
      </Link>
      <button aria-haspopup="dialog" aria-label="Search" className={styles.tabSwap} onClick={() => run("openSearch")} type="button">
        <TabGlyph kind="search" />
      </button>
      {/* On Home the Profile tab is a small menu: your profile, and the ⚡ amount every quick buy spends. */}
      {home && account ? (
        <BlastMenu
          anchored
          className={clsx(styles.menu, styles.tabMenu)}
          label="Profile"
          placement={tabMenuPlacement}
          trigger={<BlastMenuTrigger aria-label="Profile menu" className={styles.tabSwap} data-current={current === "profile" || undefined}>{face}</BlastMenuTrigger>}
        >
          <BlastMenuLinkItem className={styles.mitem} render={<Link href={profileHref} prefetch={false} />}>
            <UserIcon />
            Profile
          </BlastMenuLinkItem>
          <BlastMenuLinkItem className={styles.mitem} render={<Link href={LEADERBOARD_PATH} prefetch={false} />}>
            <LeaderboardIcon />
            Leaderboard
          </BlastMenuLinkItem>
          {MORE_TOOLS.map(({ href, Icon, label }) => (
            <BlastMenuLinkItem className={styles.mitem} key={href} render={<Link href={href} prefetch={false} />}>
              <Icon />
              {label}
            </BlastMenuLinkItem>
          ))}
          <BlastMenuItem className={styles.mitem} onClick={() => run("openQuickBuy")}>
            <BoltIcon />
            Quick buy
          </BlastMenuItem>
        </BlastMenu>
      ) : (
        <Link aria-current={current === "profile" ? "page" : undefined} aria-label="Your profile" href={profileHref} onClick={profileTab} prefetch={false}>
          {face}
        </Link>
      )}
    </nav>
  );
}

/** The tab bar's Profile menu opens above its tab, flush with the bar's right end. */
function tabMenuPlacement(): BlastMenuPlacement {
  return { side: "top", align: "end", sideOffset: 14, alignOffset: -6, avoid: "shift", originX: "calc(100% - 1.5rem)" };
}

function RailPlaces({ current, onSearch, onSwap }: Readonly<{
  current: ShellNavKey | null; onSearch: () => void; onSwap: () => void;
}>) {
  const keys = useHeaderExtras().railKeys;
  return <>
    <Link aria-current={current === "launch" ? "page" : undefined} aria-keyshortcuts={keys?.launch} aria-label="Launch" className={clsx(styles.navItem, styles.railLaunch)} data-header-launch="" href={LAUNCH_PATH} prefetch>
      <PlusIcon />
      <RailLabel>Launch</RailLabel>
    </Link>
    <RailItem current={current} href={HOME_PATH} icon={<HomeIcon />} item="home" label="Home" />
    <Button variant="nav" aria-haspopup="dialog" aria-keyshortcuts={keys?.swap} aria-label="Swap" title="Swap" className={styles.navItem} onClick={onSwap}>
      <SwapIcon />
      <RailLabel>Swap</RailLabel>
    </Button>
    <RailItem current={current} href={LEADERBOARD_PATH} icon={<LeaderboardIcon />} item="leaderboard" label="Leaderboard" />
    <RailMore current={current} />
    <Button variant="nav" aria-haspopup="dialog" aria-keyshortcuts={keys?.search ?? "/"} aria-label="Search" title="Search" className={styles.navItem} onClick={onSearch}>
      <SearchIcon />
      <RailLabel>Search</RailLabel>
      {!keys && <RailLabel end><kbd className={styles.railKey}>/</kbd></RailLabel>}
    </Button>
  </>;
}

/** The rail's More: Blast's tools (`more-tools.ts`), opening to the right; current on any tool's page. */
function RailMore({ current }: Readonly<{ current: ShellNavKey | null }>) {
  const home = useContext(HomeAppearanceMenu);
  return (
    <BlastMenu
      anchored
      className={clsx(styles.menu, styles.moreMenu)}
      label="More"
      placement={moreMenuPlacement}
      trigger={<BlastMenuTrigger aria-label="More" title="More" className={styles.navItem} data-current={isMoreTool(current) || undefined}><DotsIcon /><RailLabel>More</RailLabel></BlastMenuTrigger>}
    >
      {MORE_TOOLS.map(({ href, Icon, item, label }) => (
        <BlastMenuLinkItem aria-current={current === item ? "page" : undefined} className={styles.mitem} key={href} render={<Link href={href} prefetch={false} />}>
          <Icon />
          {label}
        </BlastMenuLinkItem>
      ))}
      {home && [
        { href: SITE_DOCS_URL, label: "Docs", Icon: DocsIcon },
        { href: SITE_MAP_URL, label: "How Blast works", Icon: MapIcon },
        { href: SITE_X_URL, label: "X", Icon: XIcon },
        { href: SITE_TELEGRAM_URL, label: "Telegram", Icon: TelegramIcon },
      ].map(({ href, label, Icon }) => (
        <BlastMenuLinkItem className={styles.mitem} key={href} render={<Link href={href} target="_blank" rel="noopener noreferrer" />}>
          <Icon /> {label}<span className="sr-only">, opens in a new tab</span>
        </BlastMenuLinkItem>
      ))}
    </BlastMenu>
  );
}

function moreMenuPlacement(): BlastMenuPlacement {
  return { side: "right", align: "start", sideOffset: 12, alignOffset: -6, avoid: "shift", originX: "0px" };
}

/**
 * Settings opens the profile's Settings tool, as both account menus do (Jose, 2026-12-17).
 * It reads the URL's fragment, so it is current only while that tool is open.
 */
function RailSettings({ callsign, current, pathname }: Readonly<{ callsign: string | null; current: ShellNavKey | null; pathname: string | null }>) {
  const section = useProfileSection();
  const href = callsign ? profilePath(callsign) + "#settings" : SETTINGS_PATH;
  const open = pathname === SETTINGS_PATH || (current === "profile" && section === "#settings");
  return (
    <RouteLink aria-current={open ? "page" : undefined} aria-label="Settings" className={clsx(styles.navItem, styles.railQuiet)} href={href} onNavigate={profileSectionNavigate(href)}>
      <SettingsIcon />
      <RailLabel>Settings</RailLabel>
    </RouteLink>
  );
}

/** A rail control's name, shown beside its icon while the rail is open. The control's own `aria-label` names it. */
function RailLabel({ children, end = false }: Readonly<{ children: ReactNode; end?: boolean }>) {
  return <span aria-hidden="true" className={end ? styles.navEnd : styles.navLabel}>{children}</span>;
}

function DockActions({ onFeedback }: Readonly<{ onFeedback: () => void }>) {
  const appearance = useContext(HomeAppearanceMenu);
  const { onHotkeys, railKeys } = useHeaderExtras();
  return <>
    <DockLink href={HISTORY_PATH} prefetch={false} aria-label="History" title="History" size="sm" tone="muted">
      <HistoryIcon />
    </DockLink>
    {onHotkeys && <DockButton aria-label="Hotkeys" title="Keyboard shortcuts" aria-haspopup="dialog"
      aria-keyshortcuts={railKeys?.help ? keyShortcuts(railKeys.help) : undefined} size="sm" tone="muted" onClick={onHotkeys}>
      <KeyboardIcon />
    </DockButton>}
    <DockButton aria-label="Send feedback" title="Send feedback" aria-haspopup="dialog" size="sm" tone="muted" onClick={onFeedback}>
      <PencilIcon />
    </DockButton>
    {appearance && <DockButton aria-label="Theme" title="Theme" aria-haspopup="dialog" size="sm" tone="muted" onClick={() => appearance("theme")}>
      <MoonIcon className={styles.themeMoon} />
      <SunIcon className={styles.themeSun} />
    </DockButton>}
  </>;
}

function RailTools({ onFeedback }: Readonly<{ onFeedback: () => void }>) {
  const { onHotkeys, railKeys } = useHeaderExtras();
  const dark = useIsDark();
  const className = clsx(styles.navItem, styles.railQuiet);
  return <>
    {onHotkeys && (
      <BoardAction surface="navigation" aria-haspopup="dialog" aria-keyshortcuts={railKeys?.help ? keyShortcuts(railKeys.help) : undefined} aria-label="Hotkeys" className={className} onClick={onHotkeys}>
        <KeyboardIcon />
        <RailLabel>Hotkeys</RailLabel>
      </BoardAction>
    )}
    <BoardAction surface="navigation" aria-haspopup="dialog" aria-label="Send feedback" className={className} onClick={onFeedback}>
      <PencilIcon />
      <RailLabel>Send feedback</RailLabel>
    </BoardAction>
    <Button variant="nav" aria-label="Dark theme" aria-pressed={dark} className={className} onClick={(event) => applyTheme(dark ? "light" : "dark", event.currentTarget)}>
      <MoonIcon className={styles.themeMoon} />
      <SunIcon className={styles.themeSun} />
      <RailLabel>Theme</RailLabel>
      <RailLabel end>
        <span className={styles.themeSeg}>
          <span className={styles.segSun}><SunIcon /></span>
          <span className={styles.segMoon}><MoonIcon /></span>
        </span>
      </RailLabel>
    </Button>
  </>;
}

function shellHeaderViewer({
  viewer, signedIn, viewerLoading, headerActions, signInHref,
}: Pick<AppShellProps, "viewer" | "signedIn" | "viewerLoading" | "headerActions" | "signInHref">) {
  const phoneLoading = Boolean(viewerLoading) || headerActions?.state === "loading" || headerActions?.state === "guest-pending";
  const account = signedIn && !viewerLoading && (!headerActions || headerActions.state === "signed-in") ? viewer : null;
  return {
    account,
    ownProfile: account?.callsign ? profilePath(account.callsign) : account ? SETTINGS_PATH : signInHref,
    phoneLoading,
    guest: !signedIn && !phoneLoading,
  };
}

function shellActionHandlers(run: ReturnType<typeof useShellActions>, home: boolean, bridge: boolean) {
  const runOr = (name: ShellActionName) => () => {
    if (home && name === "openTrade" && run("openHomeSwap")) return;
    if (home && name === "openSearch" && run("openHomeSearch")) return;
    run(name);
  };

  const signIn = (event: MouseEvent<HTMLAnchorElement>) => {
    if (run("openSignIn")) event.preventDefault();
  };

  const actions: WalletActions = { onDeposit: runOr("openDeposit"), onWithdraw: runOr("openWithdraw"), onBridge: bridge ? runOr("openBridge") : undefined };
  return { runOr, signIn, actions };
}

function activeNavItem(missing: boolean, override: AppShellProps["currentItem"], pathname: string | null, viewer: AppShellProps["viewer"]) {
  if (missing) return null;
  return override !== undefined ? override : shellNavKeyFor(pathname, viewer?.callsign ?? null);
}

function shellRouteAttributes(pathname: string | null, home: boolean, homeHeader: boolean, noAside: boolean) {
  return {
    "data-home": home || undefined,
    "data-home-header": homeHeader || undefined,
    "data-centered-page": pathname === LAUNCH_PATH || pathname === LEADERBOARD_PATH || undefined,
    "data-no-aside": noAside || undefined,
  };
}

function ShellFrame({
  accountMenuItems,
  headerActions,
  onAccountMenuOpen,
  signedIn,
  viewer,
  viewerLoading = false,
  viewerError = false,
  onRetryAccount,
  onRetryPortfolio,
  bridge = false,
  signInHref,
  onSignOut,
  portfolio,
  unreadCount = 0,
  subscribeNotificationArrivals,
  notificationsHref = null,
  banner,
  aside,
  asideMini,
  asideActions,
  home: homeOverride,
  homeHeader = false,
  phoneChrome,
  desktopHeader,
  desktopDock,
  currentItem,
  overlays,
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const pageRef = useShellPageRestoration(pathname);
  const railOpen = useRailOpen();
  const topbar = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const header = topbar.current;
    if (!header) return;
    const measure = () => header.parentElement?.style.setProperty("--shell-topbar-height", `${header.getBoundingClientRect().height}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);
  const navigated = useHasNavigated(pathname);
  const pushRoute = useRoutePush();
  const prefs = useShellPrefs();
  const run = useShellActions();
  const toast = useToast();
  useToastAfterReload();
  // Detached menu triggers share their shell handles.
  const accountMenu = useMenuHandle<undefined>();
  const profileRef = useRef<HTMLButtonElement>(null);
  const [soundOpen, setSoundOpen] = useState(false);
  const home = homeOverride ?? isHomePath(pathname);
  const noAside = pageHidesAside(pathname, home, aside);
  const [missingPage, setMissingPage] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const current = activeNavItem(missingPage, currentItem, pathname, viewer);
  const { account, ownProfile, phoneLoading, guest } = shellHeaderViewer({ viewer, signedIn, viewerLoading, headerActions, signInHref });

  // Search shortcut: `/`.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const action = shortcutFor(event, isEditable(event.target) ? event.target : null, dialogOpen());
      if (!action) return;
      event.preventDefault();
      run(action);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [run]);

  const logOut = () => {
    if (!onSignOut) return;
    void onSignOut().catch((error: unknown) => {
      const message = publicErrorMessage(error, "Sign-out did not finish. You are still signed in. Try again.", "sign_out_failed");
      toast(message, { tone: "error", titleContent: <DiagnosticText message={message} /> });
    });
  };

  const { runOr, signIn, actions } = shellActionHandlers(run, home, bridge);
  const wallet = { pathname, hidden: prefs.amountsHidden, portfolio, onRetry: onRetryPortfolio, actions };

  return (
    <HomeAppearance active={home}>
      <div className={styles.shell} {...shellStateAttributes(Boolean(account), navigated)} {...shellRouteAttributes(pathname, home, homeHeader, noAside)}>
        <nav aria-label="Primary" className={styles.rail} data-shell-rail="" {...(homeHeader ? {} : railOpen)}>
          {!homeHeader && <Link aria-label="Blast home" className={styles.railBrand} href={HOME_PATH}>
            <BrandMark />
            <RailLabel>Blast</RailLabel>
          </Link>}
          <RailPlaces current={current} onSearch={runOr("openSearch")} onSwap={runOr("openTrade")} />
          {!homeHeader && <div className={styles.railFooter}>
            <ServiceStatus />
            <RailTools onFeedback={() => setFeedbackOpen(true)} />
            <NotificationsIconLink
              count={unreadCount}
              subscribeArrivals={subscribeNotificationArrivals}
              current={current === "alerts"}
              href={notificationsHref}
              onAction={runOr("openNotifications")}
              rail
            />
            {account ? <RailSettings callsign={account.callsign} current={current} pathname={pathname} /> : null}
          </div>}
        </nav>

        {homeHeader && <StreamingHomeHeader onSearch={runOr("openSearch")} onSwap={runOr("openTrade")} />}
        <ShellChrome dock={homeHeader ? null : desktopDock} header={desktopHeader} />
        {phoneChrome !== undefined ? (
          !homeHeader && <div className={styles.phoneChrome} data-kit="">{phoneChrome}</div>
        ) : (
          <header className={styles.topbar} data-shell-topbar="" ref={topbar}>
            <Link aria-label="Blast home" className={styles.brand} href={HOME_PATH}>
              <BrandMark />
            </Link>
            <span className={styles.topbarTools}>
              <ServiceStatus mobile />
              <IconButton aria-keyshortcuts="/" aria-label="Search" className={clsx(styles.topbarTool, styles.searchTool)} onClick={runOr("openSearch")} size="chip" title="Search (/)">
                <SearchIcon />
              </IconButton>
              <PhoneHeaderSound
                home={home}
                guest={guest}
                handle={accountMenu}
                open={soundOpen}
                onOpenChange={setSoundOpen}
                profileRef={profileRef}
              />
            </span>
            <NotificationsIconLink
              count={unreadCount}
              subscribeArrivals={subscribeNotificationArrivals}
              current={current === "alerts"}
              href={notificationsHref}
              onAction={runOr("openNotifications")}
              visible={signedIn}
            />
            <TopbarEnd
              profileRef={profileRef}
              account={account}
              current={current}
              error={viewerError}
              handle={accountMenu}
              headerActions={headerActions}
              loading={viewerLoading}
              onRetry={onRetryAccount}
              onSignIn={signIn}
              signInHref={signInHref}
              signedIn={signedIn}
              wallet={wallet}
            />
          </header>
        )}

        <main className={styles.main} data-shell-column="" id="main">
          {banner}
          <div className={styles.view} id="view" key={pathname} ref={pageRef}>
            <CoinPageWalletContext value={phoneChrome === undefined ? <ShellWallet {...wallet} available={Boolean(account)} pending={viewerLoading} size="sm" /> : null}>
              <HomeDockTools value={homeHeader ? <>
                {desktopDock}
                <DockActions onFeedback={() => setFeedbackOpen(true)} />
                <NotificationsIconLink
                  count={unreadCount}
                  subscribeArrivals={subscribeNotificationArrivals}
                  current={current === "alerts"}
                  href={notificationsHref}
                  onAction={runOr("openNotifications")}
                />
              </> : null}>
                <MissingPageProvider onChange={setMissingPage}>{children}</MissingPageProvider>
              </HomeDockTools>
            </CoinPageWalletContext>
          </div>
        </main>

        <PageAside actions={asideActions} home={home} hidden={noAside} collapsed={prefs.asideCollapsed} mini={asideMini} pathname={pathname}>
          {aside}
        </PageAside>

        {phoneChrome === undefined && <PhoneTabs account={account} current={current} home={home} headerActions={headerActions} loading={phoneLoading} onSignIn={signIn} profileHref={ownProfile} run={run} signedIn={signedIn} />}
      </div>
      {phoneChrome === undefined && <AccountMenu
        handle={accountMenu}
        switchingWallet={headerActions?.switchingWallet}
        onCycleTheme={(origin) => applyTheme(nextTheme(prefs.theme), origin)}
        onFeedback={() => setFeedbackOpen(true)}
        onLogOut={logOut}
        onOpen={onAccountMenuOpen}
        onSound={!home ? () => setSoundOpen(true) : undefined}
        onProfile={() => pushRoute(ownProfile)}
        theme={prefs.theme}
        viewer={account}
      >
        {accountMenuItems?.(() => accountMenu.close())}
      </AccountMenu>}
      <FeedbackSheet open={feedbackOpen} onClose={() => setFeedbackOpen(false)} />
      {overlays}
    </HomeAppearance>
  );
}

type WalletSize = Extract<ControlSize, "chip" | "sm">;

function ShellWallet({ pathname, hidden, portfolio, onRetry, actions, size, available = true, pending = false, stable = false, switchingWallet = false }: Readonly<{
  available?: boolean; pending?: boolean; stable?: boolean; switchingWallet?: boolean; pathname: string | null; hidden: boolean; portfolio: PortfolioSummaryState; onRetry?: () => void; actions: WalletActions; size: WalletSize;
}>) {
  if (!available && !pending) return null;
  if (size === "sm" && !pathname?.startsWith("/coin/")) return null;
  const controls = <AccountBalance actions={actions} hidden={hidden} onRetry={onRetry} portfolio={portfolio} size={size} headerSlot={stable} switchingWallet={switchingWallet} />;
  return size === "sm" ? <span className={styles.pageWallet} inert={pending || undefined}>{controls}</span> : controls;
}

/** The brand mark: the Blast helmet, decorative beside the wordmark (owner, 2026-10-29: always the helmet, never the bolt). */
function BrandMark() {
  return <HelmetMark className={styles.mark} />;
}

function AccountMessage({ error, loading, signedIn }: Readonly<{ error: boolean; loading: boolean; signedIn: boolean }>) {
  if (loading) return null;
  return error || signedIn ? <p className={styles.accountMessage} role="status">Your account could not load.</p> : null;
}

function TopbarAccount({ profileRef, handle, loading, signedIn, stable, signingIn, error, onRetry, onSignIn, profileCurrent, signInHref, viewer }: Readonly<{
  handle: MenuHandle<undefined>;
  profileRef: RefObject<HTMLButtonElement | null>;
  loading: boolean;
  signedIn: boolean;
  stable?: boolean;
  signingIn?: boolean;
  error: boolean;
  onRetry?: () => void;
  onSignIn: (event: MouseEvent<HTMLAnchorElement>) => void;
  signInHref: string;
  profileCurrent: boolean;
  viewer: ShellViewer | null;
}>) {
  if (loading) return <div aria-hidden="true" className={styles.accountPlaceholder} />;
  if (!viewer) {
    if (error || signedIn) {
      return stable ? (
        <button aria-label="Retry loading account" className={clsx(styles.topbarAvatar, styles.headerRetry)} data-header-profile="" onClick={onRetry} type="button">Retry</button>
      ) : <button className={clsx("btn btn-quiet", styles.topbarSignin)} onClick={onRetry} type="button">Try again</button>;
    }
    return (
      <Link aria-disabled={signingIn || undefined} className={clsx(actionClasses.ink, styles.topbarSignin)} data-header-sign-in={stable ? "" : undefined} href={signInHref} onClick={signingIn ? (event) => event.preventDefault() : onSignIn} prefetch={false}>
        Sign in
      </Link>
    );
  }
  return (
    <BlastMenuTrigger
      aria-label="Account menu"
      className={styles.topbarAvatar}
      data-current={profileCurrent || undefined}
      data-header-profile={stable ? "" : undefined}
      handle={handle}
      render={<button ref={profileRef} type="button" />}
      title="Account menu"
    >
      <ShellAvatar size={32} viewer={viewer} />
    </BlastMenuTrigger>
  );
}

function RailItem({ item, label, href, icon, current }: Readonly<{ item: ShellNavKey; label: string; href: string; icon: ReactNode; current: ShellNavKey | null }>) {
  return (
    <Link aria-current={current === item ? "page" : undefined} aria-label={label} title={label} className={styles.navItem} href={href} prefetch={item === "home" && current !== "home" ? true : undefined}>
      {icon}
      <RailLabel>{label}</RailLabel>
    </Link>
  );
}

function NotificationsIconLink({
  href,
  count,
  current,
  onAction,
  rail = false,
  subscribeArrivals,
  visible = true,
}: Readonly<{ href: string | null; count: number; current: boolean; onAction: () => void; rail?: boolean; subscribeArrivals?: SubscribeNotificationArrivals; visible?: boolean }>) {
  const halo = useRef<HTMLSpanElement>(null);
  const badgeRef = useRef<HTMLElement>(null);
  useNotificationFeedback(visible ? subscribeArrivals : undefined, halo, badgeRef);
  if (!visible) return null;
  const label = count > 0 ? `Notifications, ${count} unread` : "Notifications";
  const dot = <NotificationBadge count={count} ref={badgeRef} />;
  const pulse = <span aria-hidden="true" className={styles.notificationHalo} ref={halo} />;
  if (rail) {
    const content = <><BellIcon />{pulse}{dot}<RailLabel>Notifications</RailLabel></>;
    return href === null
      ? <Button aria-label={label} className={clsx(styles.navItem, styles.railQuiet, styles.nb)} onClick={onAction} variant="nav">{content}</Button>
      : <Link aria-current={current ? "page" : undefined} aria-label={label} className={clsx(styles.navItem, styles.railQuiet, styles.nb)} href={href}>{content}</Link>;
  }
  if (href === null) {
    return (
      <IconButton aria-label={label} className={styles.nb} onClick={onAction} size="chip" title="Notifications">
        <BellIcon />
        {pulse}
        {dot}
      </IconButton>
    );
  }
  return (
    <IconButtonLink
      aria-current={current ? "page" : undefined}
      aria-label={label}
      className={styles.nb}
      href={href}
      size="chip"
      title="Notifications"
    >
      <BellIcon />
      {pulse}
      {dot}
    </IconButtonLink>
  );
}

function NotificationBadge({ count, ref }: Readonly<{ count: number; ref: React.RefObject<HTMLElement | null> }>) {
  const [lastCount, setLastCount] = useState(count);
  if (count > 0 && count !== lastCount) setLastCount(count);
  if (lastCount === 0) return null;
  return <em aria-hidden="true" className={styles.badgeDot} data-empty={count === 0 ? "" : undefined} ref={ref}>{lastCount > 99 ? "99+" : lastCount}</em>;
}

function TabItem({
  item,
  label,
  href,
  icon,
  current,
  prefetch,
}: Readonly<{ item: ShellNavKey; label: string; href: string; icon: ReactNode; current: ShellNavKey | null; prefetch?: boolean }>) {
  return (
    <Link aria-current={current === item ? "page" : undefined} aria-label={label} href={href} prefetch={prefetch}>
      {icon}
    </Link>
  );
}

/**
 * The right column (FEATURE-MAP §1.6): sticky so a tall column scrolls with
 * the page until its end, then sticks (`top = min(0, viewport − height)`),
 * with its first card level with the page's first surface. On Home it has
 * the "Trending coins" header and folds to a 44px expand button.
 */
function ShellAside({
  home,
  collapsed,
  mini,
  actions,
  pathname,
  children,
}: Readonly<{
  home: boolean;
  collapsed: boolean;
  mini?: ReactNode;
  actions?: ReactNode;
  pathname: string | null;
  children: ReactNode;
}>) {
  const asideRef = useRef<HTMLElement>(null);
  const fullRef = useRef<HTMLDivElement>(null);
  const miniButton = useRef<HTMLButtonElement>(null);
  const fullButton = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const aside = asideRef.current;
    if (!aside) return;
    const place = () => {
      if (getComputedStyle(aside).display === "none") return;
      const shell = aside.parentElement;
      const head = document.getElementById("view")?.querySelector<HTMLElement>("[data-page-head]");
      const next = head?.nextElementSibling;
      const surface = document.getElementById("cr-token")?.querySelector(".sbox") ?? (next?.matches(SURFACE) ? next : (next?.querySelector(SURFACE) ?? next));
      const card = fullRef.current?.querySelector<HTMLElement>("[data-aside-card], .card");
      const headerHeight = shell?.querySelector("[data-shell-topbar]")?.getBoundingClientRect().height ?? 0;
      if (!head?.closest("[data-sale-page]") && !collapsed && shell && surface && card) {
        const cardOffset = card.getBoundingClientRect().top - aside.getBoundingClientRect().top;
        const pageOffset = surface.getBoundingClientRect().top - (document.getElementById("main")?.getBoundingClientRect().top ?? 0);
        aside.style.marginTop = `${Math.max(0, pageOffset - cardOffset)}px`;
      } else {
        aside.style.marginTop = "";
      }
      aside.style.top = `${collapsed ? headerHeight : Math.min(headerHeight, window.innerHeight - aside.offsetHeight)}px`;
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(aside);
    const view = document.getElementById("view");
    if (view) observer.observe(view);
    window.addEventListener("resize", place);
    // A card's own entrance can change its measured position until it rests.
    aside.addEventListener("animationend", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      aside.removeEventListener("animationend", place);
    };
  }, [collapsed, pathname]);

  const toggle = (from: "full" | "mini") => {
    const source = from === "full" ? fullButton.current : miniButton.current;
    const focused = document.activeElement === source;
    setShellPref("asideCollapsed", !collapsed);
    // Focus moves to the button in the other layer once it shows.
    const target = from === "full" ? miniButton.current : fullButton.current;
    const root = source?.closest("[data-blast-ui]");
    const moveFocus = () => {
      if (!focused || !target?.isConnected || root?.getAttribute("data-aside") !== (from === "full" ? "collapsed" : "open")) return;
      if (document.activeElement !== source && document.activeElement !== document.body) return;
      if (getComputedStyle(target).visibility === "hidden") window.requestAnimationFrame(moveFocus);
      else target.focus({ preventScroll: true });
    };
    window.requestAnimationFrame(moveFocus);
  };

  return (
    <aside aria-label={pathname === "/create" || pathname === "/dev/social/create" ? "Presale preview and publishing" : home ? "Trending coins" : "What's happening"} className={styles.aside} data-shell-column="" id="aside" ref={asideRef}>
      <div className={clsx(styles.asideLayer, styles.asideFull)} key={pathname} ref={fullRef}>
        {home ? (
          <div className={styles.asideHead}>
            <h2>Trending coins</h2>
            <span className={styles.asideActs}>
              {actions}
              <button
                aria-controls="aside"
                aria-expanded={!collapsed}
                aria-label="Collapse trending coins"
                className="icon-btn"
                onClick={() => toggle("full")}
                ref={fullButton}
                title="Collapse"
                type="button"
              >
                <PanelRightIcon />
              </button>
            </span>
          </div>
        ) : null}
        {children}
      </div>
      {home ? (
        <div className={clsx(styles.asideLayer, styles.asideMini)}>
          <button
            aria-controls="aside"
            aria-expanded={!collapsed}
            aria-label="Expand trending coins"
            className={clsx("icon-btn", styles.asideExpand)}
            onClick={() => toggle("mini")}
            ref={miniButton}
            title="Expand"
            type="button"
          >
            <PanelRightIcon />
          </button>
          {mini}
        </div>
      ) : null}
    </aside>
  );
}

function useShellPageRestoration(pathname: ReturnType<typeof usePathname>) {
  // Home and the presale catalog already own richer snapshots, including filters.
  return useListRestoration("page:" + pathname, null, () => undefined, {
    enabled: !!pathname && !isHomePath(pathname) && pathname !== "/presale",
  });
}

function shellStateAttributes(account: boolean, navigated: boolean) {
  return { "data-account": account || undefined, "data-navigated": navigated || undefined };
}
