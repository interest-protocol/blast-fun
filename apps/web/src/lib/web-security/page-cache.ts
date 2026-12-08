/**
 * Shared page copies. Some public pages can be answered from one stored copy
 * (Vercel ISR) that many visitors get, instead of one render per visit.
 *
 * - The proxy decides, before Vercel's cache. A page request is anonymous only
 *   when everything that could make its answer personal is absent; only then
 *   is it rewritten to the family's twin under `/shared-page`. The rule is an
 *   allowlist: an unknown cookie may be personal, so it means the strict page.
 *   The stored answer has no `Vary: Cookie`, so a CDN placed in front of
 *   Vercel would break this.
 * - A browser that has signed in carries `blast_member` (off the allowlist),
 *   so it keeps getting strict pages even when its session sends no cookie.
 * - Twin addresses answer 404 to anyone the proxy would not send there, so it
 *   does not matter whether a rewrite re-enters the proxy.
 * - A twin is `force-static`: it renders with no headers, cookies or query,
 *   and its backend reads sign `SHARED_RENDER_ADDRESS`. It throws on a failed
 *   read, so a rebuild keeps the last good copy instead of storing "missing".
 * - A stored page cannot carry a per-visit nonce, so it gets the prerendered
 *   pages' policy with `'unsafe-inline'` (SRI cannot hash Next's inline flight
 *   scripts). React's escaping is the first defence: raw-html-sinks.test.ts.
 * - A copy can be a revalidate window old. Numbers on the live socket or a
 *   poll update after load; a read with neither (the Home traders board)
 *   refetches only once its query goes stale, on focus or remount
 *   (`components/shared-copy/shared-copy.ts`).
 *
 * Operator steps (switch, checks, rollback): docs/security/page-cache.md.
 * No Node or Next API here, so tests and scripts can import it.
 */
import { GATE_COOKIE_NAME, GATE_COOKIE_NAME_INSECURE } from "@blast/core/lib/web-security/api-gate-protocol.ts";
import { REFERRAL_COOKIE } from "@blast/core/modules/social/referrals/contracts.ts";

export const PAGE_CACHE_FAMILIES = ["home", "bonding", "coin", "presale", "competitions", "profile", "post"] as const;
export type PageCacheFamily = (typeof PAGE_CACHE_FAMILIES)[number];

/** Internal prefix of the stored twins. Only the proxy's own rewrite serves one. */
export const SHARED_PAGE_PREFIX = "/shared-page";

/**
 * `BLAST_PAGE_CACHE`: a comma-separated list of families whose anonymous
 * requests go to a stored copy. Empty or unset turns every family off. An
 * unknown name fails, so a typo cannot silently leave a family off or on.
 */
export function parsePageCacheFamilies(raw: string | undefined): ReadonlySet<PageCacheFamily> {
  const names = (raw ?? "").split(",").map((name) => name.trim()).filter(Boolean);
  for (const name of names) {
    if (!(PAGE_CACHE_FAMILIES as readonly string[]).includes(name)) {
      throw new Error(`BLAST_PAGE_CACHE must list only: ${PAGE_CACHE_FAMILIES.join(", ")}.`);
    }
  }
  return new Set(names as PageCacheFamily[]);
}

const FAMILY_PATHS: readonly (readonly [PageCacheFamily, RegExp])[] = [
  ["home", /^\/(?:feed)?$/],
  ["bonding", /^\/bonding$/],
  ["coin", /^\/coin\/[^/]+$/],
  ["presale", /^\/presale(?:\/[^/]+)?$/],
  ["competitions", /^\/competitions(?:\/[^/]+)?$/],
  ["profile", /^\/(?:@[^/]+|crew\/[^/]+)$/],
  ["post", /^\/p\/[^/]+$/],
];

/** The family a public page address belongs to, or null for every other path. */
export function pageCacheFamily(pathname: string): PageCacheFamily | null {
  return FAMILY_PATHS.find(([, pattern]) => pattern.test(pathname))?.[0] ?? null;
}

/** The stored twin of a public address, or null while the family has none. `/` and `/feed` are one Home. */
const TWINS: Readonly<Record<string, string>> = {
  "/": `${SHARED_PAGE_PREFIX}/feed`,
  "/feed": `${SHARED_PAGE_PREFIX}/feed`,
  "/bonding": `${SHARED_PAGE_PREFIX}/bonding`,
};

export function sharedPageTwin(pathname: string): string | null {
  return TWINS[pathname] ?? null;
}

/** A public address of a twin path (the first, for Home's two), or null when the path is no twin. */
export function sharedPagePublicPath(pathname: string): string | null {
  return Object.entries(TWINS).find(([, twin]) => twin === pathname)?.[0] ?? null;
}

/**
 * The first-party visitor id (`VISITOR_COOKIE_NAME` in the server's launchpad
 * telemetry). Every visitor gets it on the first page; only the telemetry and
 * presale-outcome API routes read it, never a page render (U13, 1 Dec 2026).
 */
export const VISITOR_COOKIE = "__Host-blast_vid";

/** Cookies a first-time visitor carries that no server render reads (3.1). */
const ANONYMOUS_COOKIES = new Set([GATE_COOKIE_NAME, GATE_COOKIE_NAME_INSECURE, REFERRAL_COOKIE, VISITOR_COOKIE]);

function cookieNames(header: string): string[] {
  return header.split(";").map((part) => part.split("=")[0]!.trim()).filter(Boolean);
}

type PageRequest = Readonly<{ method: string; search: string; headers: Headers }>;

/**
 * A document load, or a client navigation or prefetch (`rsc`). Next strips
 * `?_rsc=` and its router headers before the proxy runs and restores them
 * after, so the proxy tells them apart by the browser's `Sec-Fetch-Dest`: a
 * router fetch sends `empty`. No header (a crawler, curl) counts as a document.
 */
export function pageRequestKind(headers: Headers): "document" | "rsc" {
  const destination = headers.get("sec-fetch-dest");
  return destination === null || destination === "document" ? "document" : "rsc";
}

/** A GET or HEAD document load with no query, no credentials, and only allowlisted cookies. */
export function isAnonymousPageRequest({ method, search, headers }: PageRequest): boolean {
  if (method !== "GET" && method !== "HEAD") return false;
  if (search !== "") return false;
  // v1: client navigations and prefetches always take the strict page.
  if (pageRequestKind(headers) !== "document") return false;
  if (headers.has("authorization")) return false;
  return cookieNames(headers.get("cookie") ?? "").every((name) => ANONYMOUS_COOKIES.has(name));
}

/**
 * Request headers a shared copy's render may see (ours, belt and braces:
 * `force-static` already hides headers from the render). Next restores its
 * own router headers (`rsc`, `next-router-*`) after the proxy runs.
 */
const FORWARDED_HEADERS = new Set(["host", "user-agent", "accept", "accept-encoding", "accept-language"]);
const FORWARDED_PREFIXES = ["x-forwarded-", "x-vercel-", "x-prerender-"];

export function anonymousRequestHeaders(source: Headers): Headers {
  const headers = new Headers();
  for (const [name, value] of source) {
    if (FORWARDED_HEADERS.has(name) || FORWARDED_PREFIXES.some((prefix) => name.startsWith(prefix))) {
      headers.set(name, value);
    }
  }
  return headers;
}
