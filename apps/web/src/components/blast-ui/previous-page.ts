import { readBrowserStorage, writeBrowserStorage } from "#web/lib/browser-storage.ts";
import { listOriginHistoryState } from "./list-restoration.ts";
import { isHomePath, pageLabel } from "./nav.ts";

export type Destination = Readonly<{ href: string; label: string }>;
type ReturnTarget = Destination & { steps: number };

const nameKey = (path: string) => "blast:page-name:" + path;

/** A coin's address holds an ID, so its page leaves its name here for the way back on the next one, and a reload there keeps it. */
export function namePage(name: string): void {
  writeBrowserStorage("session", nameKey(window.location.pathname), name);
}

function profileLabel(url: URL) {
  if (url.hash === "#claims") return "Claims";
  if (url.hash === "#invites") return "Invites";
  if (url.hash === "#settings") return "Settings";
  if (url.pathname.endsWith("/followers")) return "Followers";
  if (url.pathname.endsWith("/following")) return "Following";
  return decodeURIComponent(url.pathname.slice(1));
}

function sourceLabel(url: URL, origin: string | null, parent?: Destination) {
  const path = url.pathname;
  if (isHomePath(path) && origin === url.href) return listOriginHistoryState().blastHomeTab ?? "Home";
  if (path === parent?.href && !url.hash && parent.label !== "Back") return parent.label;
  if (path.startsWith("/@")) return profileLabel(url);
  if (path === "/competitions") return "Competitions";
  if (path.startsWith("/competitions/")) return "Competition";
  if (path.startsWith("/coin/")) return readBrowserStorage("session", nameKey(path)) ?? "Coin";
  if (path.startsWith("/p/")) return "Thesis";
  if (path === "/vesting" || path.startsWith("/vesting/")) return "Vesting";
  if (path.startsWith("/presale/")) return readBrowserStorage("session", nameKey(path)) ?? "Presale";
  return pageLabel(path) ?? extraPages.get(path);
}

const extraPages = new Map([
  ["/invites", "Invites"], ["/create", "Create"], ["/launch", "Launch"],
  ["/terms", "Terms"], ["/privacy", "Privacy"], ["/sign-in", "Sign in"],
]);

function destination(url: string, origin: string | null, steps: number, parent?: Destination) {
  const from = new URL(url);
  if (from.origin !== window.location.origin || from.pathname.startsWith("//")) return null;
  if (from.pathname === window.location.pathname) return undefined;
  const label = sourceLabel(from, origin, parent);
  return label ? { label, href: from.pathname + from.search + from.hash, steps } : null;
}

/** Skip in-page changes (chart, sheet or tab). Never traverse past an unknown origin. */
export function previousPage(origin: string | null, parent?: Destination): ReturnTarget | null {
  try {
    const nav = window.navigation;
    if (!nav) {
      // A referrer alone can be from a new tab. Link to it without popping history.
      const sourceLength = listOriginHistoryState().blastOriginLength;
      // A copied state on a new form step is no longer next to the source entry.
      const adjacent = sourceLength !== undefined && window.history.length === sourceLength + 1;
      const steps = origin && adjacent ? 1 : 0;
      return destination(origin ?? document.referrer, origin, steps, parent) ?? null;
    }
    const entries = nav.entries();
    const index = nav.currentEntry?.index ?? 0;
    for (let steps = 1; steps <= index; steps++) {
      const entry = entries[index - steps];
      if (!entry?.url) return null;
      if (entry.sameDocument === false && entry.url !== origin && entry.url !== document.referrer) return null;
      const target = destination(entry.url, origin, steps, parent);
      if (target !== undefined) return target;
    }
  } catch { /* Invalid links and restricted history use the page's own parent. */ }
  return null;
}
