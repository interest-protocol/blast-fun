/**
 * `blast_member` (see the header of apps/web/src/lib/web-security/page-cache.ts).
 * A browser that has signed in carries it, so every later page load and
 * navigation gets the strict page (per-visit nonce) instead of a shared copy,
 * even when its session lives only in local storage and sends no cookie of
 * its own. Not a secret and never read by a server render: the proxy's
 * anonymous rule is an allowlist, so any cookie off that list means strict.
 * Sign-in sets it in place, with no reload (Jose, 1 Dec 2026); sign-out
 * clears it.
 */
export const MEMBER_COOKIE = "blast_member";

const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60;

type CookieTarget = Pick<Document, "cookie">;

function secure(protocol: string): string {
  return protocol === "https:" ? "; Secure" : "";
}

/** True when the document already carries the cookie. */
export function hasMemberCookie(doc: CookieTarget = document): boolean {
  try {
    return doc.cookie.split(";").some((part) => part.trim().startsWith(`${MEMBER_COOKIE}=`));
  } catch {
    return false;
  }
}

/** A blocked cookie jar (sandboxed frame, privacy mode) leaves the browser on shared copies; nothing to recover. */
function write(doc: CookieTarget, line: string): void {
  try {
    doc.cookie = line;
  } catch {
    // Without the cookie this browser only keeps getting the anonymous copy.
  }
}

/**
 * Written on every sign-in and every page load with a live session, not once: each write restarts its year,
 * and some browsers cap a script-set cookie's life (Safari: 7 days), so a daily visitor never drops off it.
 */
export function setMemberCookie(doc: CookieTarget = document, protocol = window.location.protocol): void {
  write(doc, `${MEMBER_COOKIE}=1; Path=/; Max-Age=${ONE_YEAR_SECONDS}; SameSite=Lax${secure(protocol)}`);
}

export function clearMemberCookie(doc: CookieTarget = document, protocol = window.location.protocol): void {
  write(doc, `${MEMBER_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure(protocol)}`);
}
