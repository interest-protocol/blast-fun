import { SOCIAL_PAGE_PATHS } from "@blast/core/lib/social-page-routes.ts";
import { SOCIAL_CALLSIGN_PATTERN } from "@blast/core/modules/social/contracts/accounts.ts";

/**
 * The shell's navigation (FEATURE-MAP §0.1, §1.2, §1.5): which item a path
 * belongs to and where each item goes. Paths arrive as the browser shows
 * them (`/`, `/@kai`) or as the server renders them after the proxy's
 * rewrites (`/feed`, `/crew/kai`); both map to the same item, so the server's
 * HTML and the browser's render agree.
 */

export type ShellNavKey = "home" | "launch" | "leaderboard" | "vesting" | "airdrop" | "alerts" | "profile";

/** The tools behind the rail's More and in the phone's Profile menu. */
export const VESTING_PATH = "/vesting";
export const HISTORY_PATH = "/history";
export const AIRDROP_PATH = "/airdrop";

export const ABANDONED_NAVIGATION_MS = 15_000;

/**
 * Whether this history entry only stands in for a coin's page that is on its way (`keepPageBehind`). Once that page is
 * given up the entry is the trader's own again: they may have scrolled it since.
 */
export function standsInForCoin(): boolean {
  const opening = window.history.state?.blastOpening;
  return opening?.over === window.location.href && Date.now() - opening.at < ABANDONED_NAVIGATION_MS;
}

/** Back or Forward dropped the coin that was on its way: the entry they lead to stands for its own page. */
export function dropCoinOnItsWay(): void {
  const { history } = window;
  if (history.state?.blastOpening) history.replaceState({ ...history.state, blastOpening: undefined }, "");
}

export const SHELL_PHONE_QUERY = "(max-width: 760px)";

/** `/@<callsign>`: the canonical profile URL (OA-4). */
export function profilePath(callsign: string): string {
  return `/@${callsign}`;
}

/** The callsign a profile path names (`/@kai`, or `/crew/kai` as the server sees it), or null. */
export function profileCallsignOf(pathname: string): string | null {
  const match = /^\/(?:@|crew\/)([^/]+)\/?$/.exec(pathname);
  if (!match) return null;
  let callsign: string;
  try {
    callsign = decodeURIComponent(match[1]!);
  } catch {
    return null;
  }
  return SOCIAL_CALLSIGN_PATTERN.test(callsign) ? callsign : null;
}

/**
 * The rail or tab item that is the current page for `pathname`, or null.
 * Only the viewer's own profile is "Profile"; someone else's belongs to Home,
 * as the design's `navKey` places it. Invites and Settings belong to Profile (OA-41's
 * `curKey`: `route === 'settings' ? 'profile' : navKey()`).
 */
export function shellNavKeyFor(pathname: string | null, ownCallsign: string | null): ShellNavKey | null {
  if (!pathname) return null;
  if (isHomePath(pathname)) return "home";
  if (pathname === VESTING_PATH || pathname.startsWith(`${VESTING_PATH}/`)) return "vesting";
  if (pathname === HISTORY_PATH) return "profile";
  if (pathname === AIRDROP_PATH) return "airdrop";
  if (pathname === LAUNCH_PATH) return "launch";
  if (pathname === LEADERBOARD_PATH) return "leaderboard";
  // Coins belong to Home: V2 has no separate launch lists.
  if (pathname.startsWith(`${SOCIAL_PAGE_PATHS.coin}/`)) return "home";
  if (pathname === NOTIFICATIONS_PATH || pathname.startsWith(`${NOTIFICATIONS_PATH}/`)) return "alerts";
  if (pathname === INVITES_PATH || pathname === CLAIMS_PATH) return "profile";
  if (pathname === SETTINGS_PATH || pathname.startsWith(`${SETTINGS_PATH}/`)) return "profile";
  const callsign = profileCallsignOf(pathname);
  if (callsign !== null && ownCallsign !== null && callsign.toLowerCase() === ownCallsign.toLowerCase()) return "profile";
  if (callsign !== null) return "home";
  return null;
}

/** Whether `pathname` is Home, whose right column is "What's happening" and can collapse. */
export function isHomePath(pathname: string | null): boolean {
  return pathname !== null && canonicalHomePath(pathname) === HOME_PATH;
}

export const {
  home: HOME_PATH,
  feed: FEED_PATH,
  notifications: NOTIFICATIONS_PATH,
  leaderboard: LEADERBOARD_PATH,
  claims: CLAIMS_PATH,
  invites: INVITES_PATH,
  settings: SETTINGS_PATH,
  create: CREATE_PATH,
  launch: LAUNCH_PATH,
} = SOCIAL_PAGE_PATHS;
const PAGE_LABELS: ReadonlyMap<string, string> = new Map([
  [HOME_PATH, "Home"],
  [NOTIFICATIONS_PATH, "Signals"],
  [LEADERBOARD_PATH, "Leaderboard"],
  [CLAIMS_PATH, "Claims"],
  [VESTING_PATH, "Vesting"],
  [HISTORY_PATH, "History"],
  [AIRDROP_PATH, "Airdrop"],
  [SETTINGS_PATH, "Settings"],
]);

export function pageLabel(pathname: string): string | null {
  return PAGE_LABELS.get(canonicalHomePath(pathname)) ?? null;
}

export function canonicalHomePath(pathname: string): string {
  return pathname === FEED_PATH ? HOME_PATH : pathname;
}

export type ShellActionName =
  | "openSignIn"
  | "openWalletLink"
  | "openWalletUnlink"
  | "openHomeSearch"
  | "openHomeSwap"
  /** Swap pressed on Home before Home has loaded: the shell's own copy of the same window. */
  | "openEarlySwap"
  /** The Swap key pressed over the open portfolio. */
  | "openSwapByKey"
  | "openSearch"
  /** Menu beside a phone coin page's Buy and Sell: what the bars that page leaves out hold on every other page. */
  | "openCoinMenu"
  | "openFund"
  | "openDeposit"
  | "toggleBlastMode"
  // Settings (UI-07): the right column's Withdraw (§14.2).
  | "openWithdraw"
  // Bridge to Sui: coins from another chain into the Blast wallet (off while its flag is off).
  | "openBridge"
  // Coins (UI-14): one coin's sheet, by its key (`usdc`, `sui` or a presale id).
  | "openCoin"
  // Coins (UI-14 §14.2): the whole list, which is a screen and not a coin.
  | "openAllCoins"
  // Coins (R3-33/R3-34): the trade screen for one coin, Buy or Sell; a swap with no coin chosen is `openHomeSwap`.
  | "openTrade"
  | "openAccountMenu"
  // The phone's Profile menu: the way back from the sheets only it opens.
  | "openProfileMenu"
  | "openMore"
  | "openSound"
  | "openServiceStatus"
  | "openQuickBuy";

type SearchKey = Readonly<{
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  isComposing?: boolean;
  repeat?: boolean;
  defaultPrevented?: boolean;
}>;

/** An open menu owns letters for typeahead and arrows for navigation. */
export function shortcutBlocked(target: EventTarget | null): boolean {
  return overlayHasKeys(target) || (target instanceof HTMLElement && !target.closest("[data-closed]") && isField(target));
}

const isField = (target: HTMLElement) => target.isContentEditable || /^(input|textarea|select)$/i.test(target.tagName);

function overlayHasKeys(target: EventTarget | null): boolean {
  if (document.querySelector('dialog[open], [aria-modal="true"], [role="dialog"][data-open], [role="menu"][data-open], [role="listbox"][data-open]')) return true;
  if (!(target instanceof HTMLElement) || target.closest("[data-closed]")) return false;
  return !!target.closest('[role="dialog"], [role="menu"], [role="listbox"]');
}

/**
 * Cmd+K, or Ctrl+K, opens Search on every page, from a field too. In a field only Cmd+K does: there a Mac's Ctrl+K
 * deletes to the end of the line. `code` as well as `key`, for a keyboard that does not write Latin letters.
 */
export function isSearchCommand(event: SearchKey & Readonly<{ code: string; shiftKey: boolean; target: EventTarget | null }>): boolean {
  if (event.metaKey === event.ctrlKey || event.altKey || event.shiftKey || event.isComposing || event.repeat || event.defaultPrevented) return false;
  const letter = event.key.toLowerCase();
  if (letter !== "k" && (/^[a-z]$/.test(letter) || event.code !== "KeyK")) return false;
  if (event.ctrlKey && event.target instanceof HTMLElement && isField(event.target)) return false;
  return !overlayHasKeys(event.target);
}

export function isSearchShortcut(event: SearchKey): boolean {
  // On some layouts Shift is needed to type the slash.
  return event.key === "/" && !(event.metaKey || event.ctrlKey || event.altKey || event.isComposing || event.repeat || event.defaultPrevented);
}

/**
 * `/` opens Search when focus is outside an editable field and no dialog is open.
 */
export function shortcutFor(
  event: SearchKey,
  target: Readonly<{ tagName: string; isContentEditable?: boolean }> | null,
  dialogOpen: boolean,
): ShellActionName | null {
  if (dialogOpen || !isSearchShortcut(event)) return null;
  if (target && (/^(input|textarea|select)$/i.test(target.tagName) || target.isContentEditable)) return null;
  return "openSearch";
}

export function currentProfileTool() {
  const section = window.location.hash;
  return section === "#history" || section === "#presales" || section === "#theses" || section === "#settings" || section === "#invites" || section === "#claims" || section === "#vesting" ? section : null;
}

/**
 * A menu link to a profile tool (`/@kai#settings`). Next can swap the fragment on the same
 * profile without a hashchange, so open the tool in place there; other pages navigate as usual.
 */
export function profileSectionNavigate(href: string) {
  return (event: Readonly<{ preventDefault: () => void }>) => {
    const current = window.location;
    const target = new URL(href, current.href);
    if (!profileCallsignOf(current.pathname) || current.origin !== target.origin || current.pathname !== target.pathname) return;
    if (current.hash === target.hash) return;
    event.preventDefault();
    showProfileSection(target.hash);
  };
}

// Selecting Profile closes the tool with the same history step as Back, but opens
// the overview at its start. Browser Back still restores the original list anchor.
const overviewReturns = new WeakSet<Event>();
export function isOverviewReturn(event: Event) {
  return overviewReturns.has(event);
}

/**
 * A profile section opens where it starts, under the cover and the header. A reader who is already above that line
 * stays where they are (Jose, 2026-12-23: History jumped to the very top).
 */
export function showProfileStart() {
  const starts = [...document.querySelectorAll("[data-profile-start]")].filter(node => node.getClientRects().length > 0)
    .map(node => node.getBoundingClientRect().top - (parseFloat(getComputedStyle(node).scrollMarginTop) || 0));
  const past = Math.min(...starts);
  if (past < 0) window.scrollBy({ top: past, behavior: "instant" });
}

// Keep one history entry when switching tools, including from the phone menu.
export function showProfileSection(hash: string, profileReturn = "profile-link-settings") {
  const { history, location } = window;
  if (location.hash === hash) return;
  if (!hash) {
    if (history.state?.profileReturn) {
      const path = location.pathname;
      const top = window.scrollY;
      window.addEventListener("popstate", event => {
        if (location.pathname !== path || location.hash) return;
        overviewReturns.add(event);
        // Native history restores the old scroll after popstate, before the next paint. This press is not a step back.
        window.requestAnimationFrame(() => {
          if (location.pathname !== path || location.hash) return;
          window.scrollTo({ top, behavior: "instant" });
          showProfileStart();
        });
      }, { capture: true, once: true });
      history.back();
      return;
    }
    history.replaceState(history.state, "", location.pathname + location.search);
    window.requestAnimationFrame(showProfileStart);
  } else if (currentProfileTool()) {
    history.replaceState(history.state, "", hash);
  } else {
    history.pushState({ profileReturn }, "", hash);
  }
  window.dispatchEvent(new window.Event("hashchange"));
}
