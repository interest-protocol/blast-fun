/**
 * The addresses of the stored page copies (docs/security/page-cache.md). The browser bundle maps a twin back to
 * its public address (`usePublicPathname`), so this file imports nothing.
 */

/** Internal prefix of the stored twins. Only the proxy's own rewrite serves one. */
export const SHARED_PAGE_PREFIX = "/shared-page";

/** What a stored copy draws: the phone's layout alone, or both when the request does not say it is a phone. */
export const SHARED_PAGE_LAYOUTS = ["phone", "wide"] as const;
export type SharedPageLayout = (typeof SHARED_PAGE_LAYOUTS)[number];

/** Each public address with a stored copy, and its twin's folder. `/` and `/feed` are one Home. */
const TWINS: Readonly<Record<string, string>> = {
  "/": `${SHARED_PAGE_PREFIX}/feed`,
  "/feed": `${SHARED_PAGE_PREFIX}/feed`,
};

/** The stored twin of a public address, or null while its family has none. */
export function sharedPageTwin(pathname: string, layout: SharedPageLayout): string | null {
  const folder = TWINS[pathname];
  return folder === undefined ? null : `${folder}/${layout}`;
}

/** The public address of a twin path, or null when the path is no twin. */
export function sharedPagePublicPath(pathname: string): string | null {
  const twin = Object.entries(TWINS).find(([, folder]) => SHARED_PAGE_LAYOUTS.some((layout) => pathname === `${folder}/${layout}`));
  return twin?.[0] ?? null;
}
