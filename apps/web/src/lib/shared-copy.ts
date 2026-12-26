/**
 * Shared page copies in the browser (docs/security/page-cache.md). A twin page
 * renders `SharedCopyMark` with the time it was built; while that mark is
 * mounted, the page on screen is a stored copy that many visitors share:
 *
 * 1. A copy older than `SEED_STALE_MS` paints no stored number: the boot
 *    script marks the root before first paint, and CSS (globals.css) holds
 *    the space of every number until the first live read lands.
 * 2. No soft refresh (`router.refresh()`): it would fetch the strict route
 *    tree into a tab holding the twin's and remount the page. Live reads are
 *    the only path for numbers there.
 *
 * No React here, so tests and the boot script can import it.
 */

/** Ours: a copy older than this holds its numbers instead of painting them. A visit normally gets one seconds old. */
export const SEED_STALE_MS = 60_000;

/**
 * Ours: the longest a held number waits for its live read. A failed read
 * then shows the stored one rather than an empty space for good.
 */
export const SEED_HOLD_MAX_MS = 8_000;

/** Root attribute that hides stored numbers (see `globals.css`). */
export const SEED_STALE_ATTRIBUTE = "data-seed-stale";

/** Root attribute of a tab that opened on a shared copy, for as long as that document lives. */
const SHARED_DOCUMENT_ATTRIBUTE = "data-shared-copy";

/**
 * Runs as the parser reaches it, before the copy paints. A static string; the
 * build time is the script element's own `data-built` value. It also ends the
 * hold itself after `SEED_HOLD_MAX_MS`, so a bundle that is slow or fails to
 * load never leaves numbers hidden.
 */
export const SEED_STALE_BOOT_SCRIPT =
  `(function(){var r=document.documentElement,b=Number(document.currentScript&&document.currentScript.getAttribute("data-built"));` +
  `if(b>0)r.setAttribute("${SHARED_DOCUMENT_ATTRIBUTE}","");` +
  `if(b>0&&Date.now()-b>${SEED_STALE_MS}){r.setAttribute("${SEED_STALE_ATTRIBUTE}","");` +
  `setTimeout(function(){r.removeAttribute("${SEED_STALE_ATTRIBUTE}")},${SEED_HOLD_MAX_MS})}})()`;

let builtAt: number | null = null;

/** The build time of the shared copy on screen, or null on a strict page. */
export function sharedCopyBuiltAt(): number | null {
  return builtAt;
}

/**
 * Whether this tab opened on a shared copy. Its router then knows Home by the
 * copy's route, and a link to Home would prefetch that route's five parts one
 * by one. The proxy sends each to the strict page, which renders all of Home
 * for an answer the router drops (measured 2026-12-23, Next 16.4). So links to
 * Home do not prefetch in such a tab (`NavigationLink.tsx`).
 */
export function openedOnSharedCopy(): boolean {
  return typeof document !== "undefined" && document.documentElement.hasAttribute(SHARED_DOCUMENT_ATTRIBUTE);
}

/** Called by `SharedCopyMark` on mount (a build time) and unmount (null). */
export function setSharedCopy(value: number | null): void {
  builtAt = value;
}

/** Shows the held numbers: their live read landed, or the copy left the screen. */
export function releaseHeldSeeds(): void {
  document.documentElement.removeAttribute(SEED_STALE_ATTRIBUTE);
}
