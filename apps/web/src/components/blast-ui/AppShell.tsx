"use client";

import { BoardAction } from "./kit/BoardAction.tsx";
import { DesktopNotifications } from "#web/components/blast-ui/controls.ts";
import { DockSkeleton } from "./DockSkeleton.tsx";
import dockStyles from "./HomeDock.module.css";
import { QuickBuyGuest } from "./kit/quick-buy-wallet.ts";
import { HomeAppearance } from "./Appearance.tsx";
import { AudioMenu, SoundGlyph, useSoundState } from "./AudioMenu.tsx";
import { IconButtonLink } from "./kit/IconButton.tsx";
import { usePublicPathname } from "#web/components/ui-libraries/use-public-pathname.ts";
import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useNotificationFeedback, type SubscribeNotificationArrivals } from "./notification-feedback";

import { PhoneHeader } from "./blocks/home/phone/PhoneHeader";
import { PhoneTicker } from "./blocks/home/phone/PhoneTicker.tsx";
import { PhoneProfileMenu } from "./blocks/home/phone/PhoneProfileMenu";
import { PhoneTabBar } from "./blocks/home/phone/PhoneTabBar";
import { DesktopHealth } from "./service-notices.ts";
import { ServiceStatusButton } from "./ServiceStatus";
import styles from "./AppShell.module.css";
import type { BlastMenuPlacement } from "./menu-placement.ts";
import { BlastMenu, BlastMenuItem, BlastMenuLinkItem, BlastMenuTrigger } from "./BlastMenu";
import { FeedbackSheet } from "./FeedbackSheet";
import { BellIcon, PieIcon, DocIcon, DotsIcon, HomeIcon, LeaderboardIcon, MapIcon, PencilIcon, SearchIcon, SwapIcon, TelegramIcon, XLogo } from "./Icons";
import { MissingPageProvider } from "./shell-missing-page";
import { isMoreTool, MORE_TOOLS } from "./more-tools.ts";
import { HOME_PATH, isHomePath, isListPage, LAUNCH_PATH, LEADERBOARD_PATH, shellNavKeyFor, TRADE_PATH, shortcutBlocked, shortcutFor, type ShellNavKey } from "./nav";
import { PrimaryLink as Link } from "./NavigationLink";
import { ShellActionsProvider, useShellAction, useShellActions } from "./shell-actions";
import type { ShellViewer } from "./shell-viewer";
import { ShellAvatarRenderer, type RenderAvatar } from "./shell-avatar-renderer.ts";
import { ToastProvider } from "./Toasts";
import { useToastAfterReload } from "./reload-toast";
import { TooltipGroup } from "./TooltipGroup";
import { useListRestoration } from "./list-restoration.ts";
import { takeEarlyKey } from "./early-choice.ts";
import { useHeaderExtras } from "./header-extras.tsx";
import { SITE_DOCS_URL, SITE_MAP_URL, SITE_TELEGRAM_URL, SITE_X_URL } from "#web/lib/site.ts";
import { keyShortcuts, tipWithKey } from "./blocks/home/desktop/hotkeys.ts";

/** A fixed icon rail and desktop trading dock surround the page. Phones use the shared tab bar. */
export type AppShellProps = Readonly<{
  /** The session is signed in (the account below may still be loading). */
  signedIn: boolean;
  /** The signed-in account; null for a visitor or while it loads. */
  viewer: ShellViewer | null;
  renderAvatar?: RenderAvatar;
  /** The session or account is still being read: reserve its controls without offering Sign in. */
  viewerLoading?: boolean;
  /** Unread notifications: the account bar’s bell badge and accessible count. */
  unreadCount?: number;
  subscribeNotificationArrivals?: SubscribeNotificationArrivals;
  notificationsHref: string;
  /** Content above the page (empty by default). */
  banner?: ReactNode;
  /** Drawn over the page while the next one is on its way: a pressed coin's frame. */
  cover?: ReactNode;
  /** The right column's cards (≥1220px), on the pages that have one. */
  aside?: ReactNode;
  /** Whether this is Home; by default from the path. */
  home?: boolean;
  /** Home uses the board header even while its server data is streaming. */
  homeHeader?: boolean;
  /**
   * The desktop header on every app page from 761px up.
   */
  desktopHeader?: ReactNode;
  /** Application pages share Home’s phone controls. */
  phoneChrome: ReactNode;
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
const SURFACE = "[data-surface], .card";

function isEditable(target: EventTarget | null): target is HTMLElement {
  return target instanceof HTMLElement;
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

/** Only routes with content in the parallel @rail slot reserve a desktop column. */
function pageHidesAside(pathname: string | null, home: boolean, aside: ReactNode): boolean {
  if (home) return true;
  if (!pathname || pathname.startsWith("/dev/")) return aside == null;
  return !pathname.startsWith("/presale/");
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
export function PendingPhoneFrame({ current, strip = true, onSearch, onSwap }: Readonly<{
  current: "home" | "trade" | "launch" | null;
  /** Holds the 24h strip's row while it loads. A page without one passes false. */
  strip?: boolean;
  onSearch: () => void;
  onSwap: () => void;
}>) {
  return <>
    <PhoneHeader accountState="loading" homeHref={HOME_PATH} ticker={strip && <PhoneTicker buy={null} pending />} wallet={null} />
    <div className={styles.homeFallbackTabs}>
      <PhoneTabBar current={current} homeHref={HOME_PATH} launchHref={LAUNCH_PATH} onSearch={onSearch} tradeHref={TRADE_PATH} onSwap={onSwap} profile={<PhoneProfileMenu pending profileHref={HOME_PATH} />} searchHref={HOME_PATH} />
    </div>
  </>;
}

/** The Home controls occupy their final slots while the board streams in. */
function StreamingHomeHeader({ guest, onSearch, onSwap }: Readonly<{
  guest: boolean;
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
      {!guest && <div className={dockStyles.dock} data-dock-pending=""><DockSkeleton /></div>}
      <div className={styles.homeHeaderPhone} data-kit="">
        <PendingPhoneFrame current="home" onSearch={onSearch} onSwap={onSwap} />
      </div>
    </div>
  );
}

/** Off Home "/" opens Search, unless the trader gave that key to Swap or Portfolio. */
function keysOffHome(swap: string | undefined, trade: string | undefined): Readonly<{ swap?: string; trade?: string; search?: string }> {
  return { swap, trade, search: swap === "/" || (TRADE_PATH && trade === "/") ? undefined : "/" };
}

function RailPlaces({ current, onSearch, onSwap, onFeedback, moreRef }: Readonly<{
  onFeedback: () => void;
  moreRef: RefObject<HTMLButtonElement | null>;
  current: ShellNavKey | null; onSearch: () => void; onSwap: () => void;
}>) {
  const extras = useHeaderExtras();
  const keys = extras.railKeys;
  const { swap: swapKey, trade: tradeKey, search: searchKey } = keys ?? keysOffHome(extras.swapKey, extras.tradeKey);
  return <>
    <div className={styles.places}>
      <RailItem current={current} href={HOME_PATH} icon={<HomeIcon />} item="home" label="Home" />
      {/* The menu holds pages. The swap window has this place only in a build without the trade page. */}
      {TRADE_PATH ? <RailItem current={current} href={TRADE_PATH} icon={<PieIcon />} item="trade" label="Portfolio" hotkey={tradeKey} />
      : <BoardAction surface="navigation" aria-haspopup="dialog" aria-keyshortcuts={swapKey && keyShortcuts(swapKey)} aria-label="Swap" title={tipWithKey("Swap", swapKey)} className={styles.navItem} onClick={onSwap}>
        <SwapIcon />
      </BoardAction>}
      <RailItem current={current} href={LEADERBOARD_PATH} icon={<LeaderboardIcon />} item="leaderboard" label="Leaderboard" hotkey={keys?.leaderboard} />
      <RailMore current={current} trigger={moreRef} onFeedback={onFeedback} />
      <BoardAction surface="navigation" aria-haspopup="dialog" aria-keyshortcuts={searchKey && keyShortcuts(searchKey)} aria-label="Search" title={tipWithKey("Search", searchKey)} className={styles.navItem} onClick={onSearch}>
        <SearchIcon />
      </BoardAction>
    </div>
    <RailUtilities />
  </>;
}

function RailUtilities() {
  const { soundKey, railKeys } = useHeaderExtras();
  const status = useContext(DesktopHealth);
  const trigger = useRef<HTMLButtonElement>(null);
  useShellAction("openServiceStatus", () => { trigger.current?.focus({ preventScroll: true }); trigger.current?.click(); });
  const sound = useSoundState();
  const speaker = useRef<HTMLButtonElement>(null);
  const [soundOpen, setSoundOpen] = useState(false);
  useShellAction("openSound", () => setSoundOpen(true));
  return <div className={styles.utilities}>
    <BoardAction ref={speaker} surface="navigation" className={styles.navItem} aria-label="Sound" aria-description={sound.label}
      aria-haspopup="dialog" aria-expanded={soundOpen} aria-keyshortcuts={soundKey && keyShortcuts(soundKey)}
      data-sound-on={sound.on || undefined} title={tipWithKey(sound.label, soundKey)} onClick={() => setSoundOpen(true)}>
      <SoundGlyph state={sound} />
    </BoardAction>
    <AudioMenu profile={{ open: soundOpen, onOpenChange: setSoundOpen, trigger: speaker }} />
    {status && <ServiceStatusButton trigger={trigger} status={status} hotkey={railKeys?.service} />}
  </div>;
}

function RailMore({ current, trigger, onFeedback }: Readonly<{
  current: ShellNavKey | null;
  trigger: RefObject<HTMLButtonElement | null>;
  onFeedback: () => void;
}>) {
  const { railKeys } = useHeaderExtras();
  useShellAction("openMore", () => {
    trigger.current?.focus({ preventScroll: true });
    trigger.current?.click();
  });
  return (
    <BlastMenu
      anchored
      className={styles.moreMenu}
      label="More"
      placement={moreMenuPlacement}
      trigger={<BlastMenuTrigger render={<BoardAction ref={trigger} surface="navigation" />} data-more-navigation="" aria-keyshortcuts={railKeys && keyShortcuts(railKeys.more)} aria-label="More" title={tipWithKey("More", railKeys?.more)} className={styles.navItem} data-current={isMoreTool(current) || undefined}><DotsIcon /></BlastMenuTrigger>}
    >
      {MORE_TOOLS.map(({ href, Icon, item, label }) => (
        <BlastMenuLinkItem closeOnClick aria-current={current === item ? "page" : undefined} className={styles.mitem} key={href} render={<Link href={href} prefetch />}>
          <Icon />
          {label}
        </BlastMenuLinkItem>
      ))}
      <BlastMenuItem className={styles.mitem} aria-haspopup="dialog" onClick={onFeedback}>
        <PencilIcon />Send feedback
      </BlastMenuItem>
      {[
        { href: SITE_DOCS_URL, label: "Docs", Icon: DocIcon },
        { href: SITE_MAP_URL, label: "How Blast works", Icon: MapIcon },
        { href: SITE_X_URL, label: "X", Icon: XLogo },
        { href: SITE_TELEGRAM_URL, label: "Telegram", Icon: TelegramIcon },
      ].map(({ href, label, Icon }) => (
        <BlastMenuLinkItem closeOnClick className={styles.mitem} key={href} render={<Link href={href} target="_blank" rel="noopener noreferrer" />}>
          <Icon /> {label}<span className="sr-only">, opens in a new tab</span>
        </BlastMenuLinkItem>
      ))}
    </BlastMenu>
  );
}

function moreMenuPlacement(): BlastMenuPlacement {
  return { side: "right", align: "start", sideOffset: 12, alignOffset: -6, avoid: "shift", originX: "0px" };
}

function shellActionHandlers(run: ReturnType<typeof useShellActions>, home: boolean) {
  return {
    onSearch: () => { if (!home || !run("openHomeSearch")) run("openSearch"); },
    onSwap: () => { if (!run("openHomeSwap")) run("openEarlySwap"); },
  };
}

function activeNavItem(missing: boolean, override: AppShellProps["currentItem"], pathname: string | null, viewer: AppShellProps["viewer"]) {
  if (missing) return null;
  return override !== undefined ? override : shellNavKeyFor(pathname, viewer?.callsign ?? null);
}

function shellRouteAttributes(pathname: string | null, home: boolean, homeHeader: boolean, noAside: boolean) {
  return {
    "data-home": home || undefined,
    "data-home-header": homeHeader || undefined,
    "data-no-aside": noAside || undefined,
    "data-list-page": isListPage(pathname) || undefined,
  };
}

function ShellFrame({
  signedIn,
  viewer,
  viewerLoading = false,
  unreadCount = 0,
  subscribeNotificationArrivals,
  notificationsHref,
  banner,
  cover,
  aside,
  home: homeOverride,
  homeHeader = false,
  phoneChrome,
  desktopHeader,
  currentItem,
  overlays,
  children,
}: AppShellProps) {
  const pathname = usePublicPathname();
  const pageRef = useShellPageRestoration(pathname);
  usePageStart(pathname);
  const navigated = useHasNavigated(pathname);
  const run = useShellActions();
  useToastAfterReload();
  const home = homeOverride ?? isHomePath(pathname);
  const noAside = pageHidesAside(pathname, home, aside);
  const [missingPage, setMissingPage] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const current = activeNavItem(missingPage, currentItem, pathname, viewer);

  // Desktop Home handles its own remappable search shortcut.
  const homeKeys = useHeaderExtras().railKeys;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (homeKeys) return;
      const action = shortcutFor(event, isEditable(event.target) ? event.target : null, shortcutBlocked(event.target));
      if (!action) return;
      event.preventDefault();
      run(action);
    };
    document.addEventListener("keydown", onKey);
    // A key from before React ran. Home's Search takes its own (`DesktopSearch`).
    const early = home ? null : takeEarlyKey();
    if (early) onKey(early);
    return () => document.removeEventListener("keydown", onKey);
  }, [home, homeKeys, run]);

  const { onSearch, onSwap } = shellActionHandlers(run, home);
  const guest = !signedIn && !viewerLoading;

  return (
    <HomeAppearance>
    <QuickBuyGuest value={guest}>
    <DesktopNotifications value={
      <NotificationsIconLink
        hotkey={homeKeys?.notifications}
        count={unreadCount}
        subscribeArrivals={subscribeNotificationArrivals}
        current={current === "alerts"}
        href={notificationsHref}
      />
    }>
      <div className={styles.shell} data-app-shell="" data-navigated={navigated || undefined} data-guest={guest || undefined} {...shellRouteAttributes(pathname, home, homeHeader, noAside)}>
        <nav aria-label="Primary" className={styles.rail} data-shell-rail="">
          <RailPlaces moreRef={moreRef} onFeedback={() => setFeedbackOpen(true)} current={current} onSearch={onSearch} onSwap={onSwap} />
        </nav>

        {homeHeader && <StreamingHomeHeader guest={guest} onSearch={onSearch} onSwap={onSwap} />}
        {desktopHeader && <div className={styles.deskHeader} data-shell-desk-header="">{desktopHeader}</div>}
        {!homeHeader && <div className={styles.phoneChrome} data-kit="">{phoneChrome}</div>}

        <main className={styles.main} data-shell-column="" id="main">
          {banner}
          <div className={styles.view} id="view" key={pathname} ref={pageRef}>
            <MissingPageProvider onChange={setMissingPage}>{children}</MissingPageProvider>
          </div>
          {cover}
        </main>

        {noAside ? null : <ShellAside pathname={pathname}>{aside}</ShellAside>}
      </div>
    </DesktopNotifications>
      <FeedbackSheet finalFocus={moreRef} open={feedbackOpen} onClose={() => setFeedbackOpen(false)} />
      {overlays}
    </QuickBuyGuest>
    </HomeAppearance>
  );
}

function RailItem({ item, label, href, icon, current, hotkey }: Readonly<{ hotkey?: string; item: ShellNavKey; label: string; href: string; icon: ReactNode; current: ShellNavKey | null }>) {
  return (
    <Link aria-current={current === item ? "page" : undefined} aria-keyshortcuts={hotkey && keyShortcuts(hotkey)} aria-label={label} title={tipWithKey(label, hotkey)} className={styles.navItem} href={href} prefetch={item === "home" && current !== "home" ? true : undefined}>
      {icon}
    </Link>
  );
}

function NotificationsIconLink({
  hotkey,
  href,
  count,
  current,
  subscribeArrivals,
}: Readonly<{ hotkey?: string; href: string; count: number; current: boolean; subscribeArrivals?: SubscribeNotificationArrivals }>) {
  const halo = useRef<HTMLSpanElement>(null);
  const badgeRef = useRef<HTMLElement>(null);
  useNotificationFeedback(subscribeArrivals, halo, badgeRef);
  return (
    <IconButtonLink
      aria-current={current ? "page" : undefined}
      aria-label={count > 0 ? `Signals, ${count} unread` : "Signals"}
      aria-keyshortcuts={hotkey && keyShortcuts(hotkey)}
      href={href}
      size="sm"
      title={tipWithKey("Signals", hotkey)}
    >
      <BellIcon />
      <span aria-hidden="true" className={styles.notificationHalo} ref={halo} />
      <NotificationBadge count={count} ref={badgeRef} />
    </IconButtonLink>
  );
}

function NotificationBadge({ count, ref }: Readonly<{ count: number; ref: React.RefObject<HTMLElement | null> }>) {
  const [lastCount, setLastCount] = useState(count);
  if (count > 0 && count !== lastCount) setLastCount(count);
  if (lastCount === 0) return null;
  return <em aria-hidden="true" className={styles.badgeDot} data-empty={count === 0 ? "" : undefined} ref={ref}>{lastCount > 99 ? "99+" : lastCount}</em>;
}

/**
 * The right column: sticky under the header, so a tall column scrolls with the page until its end,
 * then sticks (`top = min(header, viewport − height)`), with its first card level with the page's
 * first surface.
 */
function ShellAside({ pathname, children }: Readonly<{ pathname: string | null; children: ReactNode }>) {
  const asideRef = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const aside = asideRef.current;
    if (!aside) return;
    const place = () => {
      if (getComputedStyle(aside).display === "none") return;
      const mainTop = document.getElementById("main")?.getBoundingClientRect().top ?? 0;
      const head = document.getElementById("view")?.querySelector<HTMLElement>("[data-page-head]");
      const next = head?.nextElementSibling;
      const surface = next?.matches(SURFACE) ? next : (next?.querySelector(SURFACE) ?? next);
      const card = aside.querySelector<HTMLElement>("[data-aside-card], .card");
      if (!head?.closest("[data-sale-page]") && surface && card) {
        const cardOffset = card.getBoundingClientRect().top - aside.getBoundingClientRect().top;
        const pageOffset = surface.getBoundingClientRect().top - mainTop;
        aside.style.marginTop = `${Math.max(0, pageOffset - cardOffset)}px`;
      } else {
        aside.style.marginTop = "";
      }
      // The page starts under the header's own row, which holds its height before the header mounts.
      const headerHeight = mainTop - (aside.parentElement?.getBoundingClientRect().top ?? 0);
      aside.style.top = `${Math.min(headerHeight, window.innerHeight - aside.offsetHeight)}px`;
      aside.dataset.placed = "";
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
  }, [pathname]);

  return (
    <aside aria-label="What's happening" className={styles.aside} data-shell-column="" id="aside" ref={asideRef}>
      <div className={styles.asideCards} key={pathname}>{children}</div>
    </aside>
  );
}

/**
 * A page that a link opens starts at its top. Next leaves the scroll alone while the page's first pixel is on screen, and
 * does not know that the fixed header covers it there: a page left a few pixels down opened with its top cut off. It also
 * leaves Home alone at any place, because Home's outer element draws no box to scroll to. Back and Forward keep their
 * place. Delete this once `e2e/home/page-start.spec.ts` passes without it.
 */
function usePageStart(pathname: string) {
  const shown = useRef(pathname);
  const stepped = useRef(false);
  useLayoutEffect(() => {
    const step = () => { stepped.current = window.location.pathname !== shown.current; };
    window.addEventListener("popstate", step, true);
    return () => window.removeEventListener("popstate", step, true);
  }, []);
  useLayoutEffect(() => {
    const opened = shown.current !== pathname && !stepped.current && !window.location.hash;
    shown.current = pathname;
    stepped.current = false;
    const top = document.getElementById("view")?.getBoundingClientRect().top ?? -1;
    if (opened && window.scrollY > 0 && (top >= 0 || isHomePath(pathname))) window.scrollTo({ top: 0, behavior: "instant" });
  }, [pathname]);
}

function useShellPageRestoration(pathname: string) {
  // Home already owns a richer snapshot, including filters.
  return useListRestoration("page:" + pathname, null, () => undefined, {
    enabled: !!pathname && !isHomePath(pathname),
  });
}
