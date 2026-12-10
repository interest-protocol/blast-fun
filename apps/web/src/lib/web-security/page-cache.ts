/**
 * Shared page copies (docs/security/page-cache.md). A page request is
 * anonymous only when everything that could make its answer personal is
 * absent; it may then be sent to a stored copy of its family's page. The rule
 * is an allowlist: an unknown cookie or header means the strict page.
 * No Node or Next API here, so tests and scripts can import it.
 */
import { GATE_COOKIE_NAME, GATE_COOKIE_NAME_INSECURE } from "@blast/core/lib/web-security/api-gate-protocol.ts";
import { REFERRAL_COOKIE } from "@blast/core/modules/social/referrals/contracts.ts";

export const PAGE_CACHE_FAMILIES = ["home", "coin", "presale", "competitions", "profile", "post"] as const;
export type PageCacheFamily = (typeof PAGE_CACHE_FAMILIES)[number];

/**
 * Families that existed and are gone. A switch value still naming one is
 * ignored instead of throwing, so a deploy made before the variable is
 * cleaned up builds and serves as if the name were absent. `bonding` went
 * with the V1 catalog page (2026-12-10); its name is still in the dev and
 * Production values. Drop a name from here once no environment lists it.
 */
const RETIRED_FAMILIES: readonly string[] = ["bonding"];

/** Internal prefix of the stored twins. Only the proxy's own rewrite serves one. */
export const SHARED_PAGE_PREFIX = "/shared-page";

/**
 * `BLAST_PAGE_CACHE`: a comma-separated list of families whose anonymous
 * requests go to a stored copy. Empty or unset turns every family off. An
 * unknown name fails, so a typo cannot silently leave a family off or on.
 */
export function parsePageCacheFamilies(raw: string | undefined): ReadonlySet<PageCacheFamily> {
  const names = (raw ?? "").split(",").map((name) => name.trim())
    .filter((name) => name !== "" && !RETIRED_FAMILIES.includes(name));
  for (const name of names) {
    if (!(PAGE_CACHE_FAMILIES as readonly string[]).includes(name)) {
      throw new Error(`BLAST_PAGE_CACHE must list only: ${PAGE_CACHE_FAMILIES.join(", ")}.`);
    }
  }
  return new Set(names as PageCacheFamily[]);
}

const FAMILY_PATHS: readonly (readonly [PageCacheFamily, RegExp])[] = [
  ["home", /^\/(?:feed)?$/],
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

/**
 * The stored twin of a public address, or null while the family has none.
 * No family has one on this branch: the spike's `/bonding` twin went with the
 * V1 bonding catalog page. Home's twin (`/shared-page/feed`) is on `main` and
 * arrives with the next merge. The proxy keeps serving twins, so a family's
 * twin route and its entry here are all a twin needs.
 */
const TWINS: Readonly<Record<string, string>> = {};

export function sharedPageTwin(pathname: string): string | null {
  return TWINS[pathname] ?? null;
}

/** The public address of a twin path, or null when the path is no twin. */
export function sharedPagePublicPath(pathname: string): string | null {
  return Object.entries(TWINS).find(([, twin]) => twin === pathname)?.[0] ?? null;
}

/** Cookies a first-time visitor carries that no server render reads (3.1). */
const ANONYMOUS_COOKIES = new Set([GATE_COOKIE_NAME, GATE_COOKIE_NAME_INSECURE, REFERRAL_COOKIE]);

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
