/** A per-login freshness check, never authentication. A tab sends the version
 * it started with, even after another tab has replaced the browser cookies. */
export const SESSION_VERSION = "blast_session_version";
export const SESSION_HEADER = "x-blast-session-version";

/** Account and presale requests can also carry browser-wide Privy tokens. */
export function usesBrowserSession(path: string | null) {
  return path?.startsWith("/api/social/") || path?.startsWith("/api/presale/")
    || path?.startsWith("/api/account/") || path === "/api/analytics/activity";
}

export function sessionVersion(cookie: string): string {
  const part = cookie.split(";").find(value => value.trim().startsWith(SESSION_VERSION + "="));
  return part?.trim().slice(SESSION_VERSION.length + 1) ?? "";
}

export function staleSession(headers: Headers, method: string): boolean {
  const sent = headers.get(SESSION_HEADER);
  // Public resource loads and native event streams don't use the fetch wrapper.
  if (sent === null && (method === "GET" || method === "HEAD")) return false;
  return (sent ?? "") !== sessionVersion(headers.get("cookie") ?? "");
}

const versions = new WeakMap<Document, string>();
export function documentVersion() {
  if (typeof document === "undefined") return undefined;
  if (!versions.has(document)) versions.set(document, sessionVersion(document.cookie));
  return versions.get(document);
}

export function sessionChanged() {
  return typeof document !== "undefined" && documentVersion() !== sessionVersion(document.cookie);
}

export function rotateSession() {
  if (typeof document === "undefined" || sessionChanged()) return;
  const next = crypto.randomUUID();
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${SESSION_VERSION}=${next}; Path=/; SameSite=Lax${secure}`;
  if (sessionVersion(document.cookie) !== next) return;
  versions.set(document, next);
  try {
    window.localStorage.setItem(SESSION_VERSION, next);
  } catch {
    // Background tabs also recheck their version when focus returns.
  }
}

/** `leave` reloads the page, once nothing would be lost by it. */
export function watchSession(leave: (reload: () => void) => void = (reload) => reload()) {
  function check() {
    if (sessionChanged()) leave(() => window.location.reload());
  }
  function stored(event: StorageEvent) {
    if (event.key === SESSION_VERSION) check();
  }
  window.addEventListener("storage", stored);
  window.addEventListener("pageshow", check);
  window.addEventListener("focus", check);
  check();
  return () => {
    window.removeEventListener("storage", stored);
    window.removeEventListener("pageshow", check);
    window.removeEventListener("focus", check);
  };
}
