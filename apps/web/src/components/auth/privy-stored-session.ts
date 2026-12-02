/**
 * Whether this browser may hold a Privy session, read without Privy's SDK: Privy's cookie or stored token, or
 * a sign-in returning to the page. Used to load the SDK early (PrivySessionProvider) and to keep a signed-in
 * browser off shared page copies from hydration (member-cookie.ts).
 */
const PRIVY_COOKIE = /(?:^|;\s*)privy-(?:token|session)=/;
const PRIVY_STORED_TOKEN = /^privy:(?:.+:)?(?:token|refresh_token)$/;

/** A Privy session this browser may hold, or an OAuth or mobile wallet sign-in returning to this page. */
export function browserPrivySession(): boolean {
  const params = new URLSearchParams(window.location.search);
  if (params.has("privy_oauth_code") || params.has("privy_oauth_state")) return true;
  // A mobile wallet's in-app browser opens the page with these; it has no cookie or storage yet.
  if (params.has("privy_connector") && params.has("privy_wallet_client")) return true;
  try {
    // An opaque-origin document throws on cookie and storage access.
    if (PRIVY_COOKIE.test(document.cookie)) return true;
    for (let index = 0; index < window.localStorage.length; index++) {
      if (PRIVY_STORED_TOKEN.test(window.localStorage.key(index) ?? "")) return true;
    }
  } catch {
    // Blocked cookies and storage hold no Privy session.
  }
  return false;
}
