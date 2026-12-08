import type { StaleTime } from "@tanstack/react-query";

/**
 * Shared page copies in the browser (why: the header of
 * apps/web/src/lib/web-security/page-cache.ts). A twin page renders
 * `SharedCopyMark` with the time it was built; while that mark is mounted,
 * the page on screen is a stored copy that many visitors share. Three rules follow:
 *
 * 1. A copy older than `SEED_STALE_MS` paints no seeded number: the boot
 *    script marks the root before first paint, and CSS (globals.css) holds
 *    the space of every seeded number until its live read lands.
 * 2. No soft refresh (`router.refresh()`) on a shared copy: it would fetch
 *    the strict route tree into a tab holding the twin tree and remount the
 *    page. Live reads are the only path for numbers there.
 * 3. A screen-kind flip (bonding to graduated, presale closed) does one full
 *    strict load of the same address (`strictReload`). So does an opening
 *    round that runs out on this device's clock: it needs a fresh read.
 *
 * No React here, so tests and the boot script can import it.
 */

/** A seed older than this is held, not painted (plan 3.6 rule 1). */
export const SEED_STALE_MS = 60_000;

/**
 * Ours: the longest a held number waits for its live read. A failed read
 * then shows the seed rather than an empty space for good.
 */
export const SEED_HOLD_MAX_MS = 8_000;

/** Root attribute that hides seeded numbers (see `globals.css`). */
export const SEED_STALE_ATTRIBUTE = "data-seed-stale";

/** Session cookie (no `Max-Age`) that sends every later page load of this browser to strict pages. */
export const STRICT_COOKIE = "blast_strict";

/**
 * Runs as the parser reaches it, before the copy paints. A static string, so
 * its hash is known; the build time is the script element's own `data-built`
 * value. It also ends the hold itself after `SEED_HOLD_MAX_MS`, so a bundle
 * that is slow or fails to load never leaves numbers hidden.
 */
export const SEED_STALE_BOOT_SCRIPT =
  `(function(){var r=document.documentElement,b=Number(document.currentScript&&document.currentScript.getAttribute("data-built"));` +
  `if(b>0&&Date.now()-b>${SEED_STALE_MS}){r.setAttribute("${SEED_STALE_ATTRIBUTE}","");` +
  `setTimeout(function(){r.removeAttribute("${SEED_STALE_ATTRIBUTE}")},${SEED_HOLD_MAX_MS})}})()`;

/**
 * A query's `staleTime` while it still shows a server seed read at `seedAt`: the seed goes stale after
 * SEED_STALE_MS, so React Query's own refetch-on-mount re-reads an old stored copy once. After the first live
 * read (or with no seed) the query keeps `base`.
 */
export function seedStaleTime<Q extends { state: { dataUpdatedAt: number } }>(seedAt: number | undefined, base: StaleTime | ((query: Q) => StaleTime)) {
  // Required: a function staleTime replaces the client default, so an omitted base would silently become 0.
  return (query: Q): StaleTime => {
    if (seedAt !== undefined && query.state.dataUpdatedAt === seedAt) return SEED_STALE_MS;
    return typeof base === "function" ? base(query) : base;
  };
}

let builtAt: number | null = null;

/** The build time of the shared copy on screen, or null on a strict page. */
export function sharedCopyBuiltAt(): number | null {
  return builtAt;
}

/** Called by `SharedCopyMark` on mount (a build time) and unmount (null). */
export function setSharedCopy(value: number | null): void {
  builtAt = value;
}

/** Clears the held numbers when the copy leaves the screen. */
export function releaseHeldSeeds(root: HTMLElement = document.documentElement): void {
  root.removeAttribute(SEED_STALE_ATTRIBUTE);
}

/**
 * One full strict load of the same address. The session cookie keeps this
 * browser on strict pages until it closes, so the strict page's own
 * refreshes never swap trees again. `replace` keeps Back on the page before.
 * A browser that refuses the cookie would get the same copy back and reload
 * forever, so it does not reload: it keeps the copy and its live numbers.
 * Returns whether it reloads.
 */
export function strictReload(location: Pick<Location, "replace" | "href"> = window.location, doc: Pick<Document, "cookie"> = document): boolean {
  doc.cookie = `${STRICT_COOKIE}=1; Path=/; SameSite=Lax${location.href.startsWith("https:") ? "; Secure" : ""}`;
  if (!doc.cookie.split(";").some((part) => part.trim() === `${STRICT_COOKIE}=1`)) return false;
  location.replace(location.href);
  return true;
}
