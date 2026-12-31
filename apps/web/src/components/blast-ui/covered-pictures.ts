import { useSyncExternalStore } from "react";
import { coveredListHeard, coverPictures, COVERED_PICTURES_PATH, pictureCovered } from "@blast/core/modules/social/coins/covered-pictures.ts";
import { PAGE_COVERED_ID } from "#web/lib/page-coins.ts";

/** The CDN answers it. A new coin's check takes seconds, and this is how long an open page may show it before it hears. */
const REFRESH_MS = 60_000;

// What this visitor asked to see, for as long as the tab is open: a reload covers it again.
const shown = new Set<string>();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;
let pageRead = false;
/** The page came without a list: its server had just started, or could not read one. Stored pictures stay blurred until one arrives. */
let unheard = false;
let askedAt = 0;

function tell(): void {
  for (const listener of listeners) listener();
}

async function refresh(): Promise<void> {
  if (document.hidden && coveredListHeard()) return;
  askedAt = Date.now();
  try {
    const response = await fetch(COVERED_PICTURES_PATH);
    if (response.ok) coverPictures(await response.json());
  } catch { /* The next minute asks again; the list this page has stays for as long as it stands. */ }
  tell();
}

/** The tab rested, so its list may be old: asked at once, not at the next minute. */
const back = () => { if (Date.now() - askedAt >= REFRESH_MS) void refresh(); };

const subscribe = (notify: () => void) => {
  listeners.add(notify);
  if (!timer) {
    timer = setInterval(() => void refresh(), REFRESH_MS);
    askedAt = Date.now();
    document.addEventListener("visibilitychange", back);
  }
  if (unheard) {
    unheard = false;
    void refresh();
  }
  return () => {
    listeners.delete(notify);
    if (listeners.size) return;
    clearInterval(timer);
    timer = undefined;
    document.removeEventListener("visibilitychange", back);
  };
};

/** Whether the picture starts blurred, whatever this visitor asked since. */
export function pictureStartsCovered(url: string | null | undefined): boolean {
  if (!pageRead && typeof document !== "undefined") {
    pageRead = true;
    // The root layout wrote the list into the page, so the first picture drawn is already right.
    const written = document.getElementById(PAGE_COVERED_ID)?.textContent;
    if (written) coverPictures(JSON.parse(written));
    else unheard = !coveredListHeard();
  }
  return pictureCovered(url);
}

/** True while the picture is blurred. Asking once uncovers it on every surface. */
export function usePictureCovered(url: string | null | undefined): boolean {
  return useSyncExternalStore(subscribe, () => pictureStartsCovered(url) && !shown.has(url!), () => pictureStartsCovered(url));
}

/** The same as `pictureStartsCovered` for each address, "1" or "0", for an image someone is about to share: it follows a list that arrives while the image is open. */
export function useStartCovered(urls: readonly (string | null | undefined)[]): string {
  const flags = () => urls.map((url) => pictureStartsCovered(url) ? "1" : "0").join("");
  return useSyncExternalStore(subscribe, flags, flags);
}

export function togglePicture(url: string): void {
  if (!shown.delete(url)) shown.add(url);
  tell();
}
