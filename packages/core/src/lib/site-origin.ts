/** The public site origin without trailing slashes; production when unset. */
export function normalizeSiteOrigin(value: string | undefined): string {
  return (value ?? "https://www.blast.fun").replace(/\/+$/, "");
}

/**
 * The site origin a server signs and checks requests against. Servers have
 * no default: an unset `NEXT_PUBLIC_SITE_URL` fails at boot.
 */
export function requiredSiteOrigin(environment: Readonly<Record<string, string | undefined>>): string {
  const value = environment.NEXT_PUBLIC_SITE_URL;
  if (!value) {
    throw new Error("NEXT_PUBLIC_SITE_URL must be set.");
  }
  return normalizeSiteOrigin(value);
}

/**
 * Where a request that arrived on the bare apex belongs: the same path on the
 * canonical `www` origin, or null when the host is already canonical (or the
 * canonical origin is not a `www` host, as a preview origin is not).
 *
 * Our own answer carries a long `Cache-Control`, which the hosting platform's
 * domain redirect cannot: it always says `max-age=0, must-revalidate`, so
 * every visit to the apex pays a round trip and a second TLS handshake.
 */
export function canonicalHostRedirect(
  host: string | null,
  pathname: string,
  search: string,
  siteOrigin: string,
): string | null {
  const canonical = new URL(siteOrigin);
  if (!canonical.hostname.startsWith("www.")) return null;
  // A port, a spoofed field or any other host never reaches the comparison.
  if (host !== canonical.hostname.slice("www.".length)) return null;
  const target = new URL(canonical.origin);
  // The setters keep the canonical host: a `//host` path would move the origin
  // if it were resolved against it instead.
  target.pathname = pathname;
  target.search = search;
  return target.href;
}

/**
 * How long a browser may remember the apex redirect.
 *
 * A browser that has cached this cannot be told otherwise, so the first value
 * is one day: long enough that a returning visitor pays nothing, short enough
 * that a mistake at the apex clears itself. Raise it once the flip is checked.
 */
export const CANONICAL_REDIRECT_MAX_AGE = 86_400;
