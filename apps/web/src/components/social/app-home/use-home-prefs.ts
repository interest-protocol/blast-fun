"use client";

import { useEffect, useRef, useState } from "react";

import { APP_HOME_DEFAULT_PREFS, APP_HOME_PREFS_COOKIE, appHomePrefsCookieLine, FOLLOWING_LINK_KEYS, isFollowingLink, parseAppHomePrefs, withFollowingLink, type AppHomePrefs } from "./app-home-model";

/**
 * Whether Home has mounted in this tab. The first mount hydrates the server's HTML, so it starts from
 * the server's reading. A later mount (Back from a coin) may come from Next's router cache
 * (`staleTimes.dynamic`), whose server prefs are as old as that payload, so it reads the cookie
 * instead: every write lands there at once.
 */
let mounted = false;

/**
 * The URL a press could not take the old Following link out of (the browser refused): that link has
 * still done its job, so a later mount on that same URL reads the saved choice. Other links still open.
 */
let spentLink: string | null = null;

/** The Home cookie's prefs; `fallback` when the cookie cannot be read. */
function cookiePrefs(fallback: AppHomePrefs): AppHomePrefs {
  try {
    const pair = document.cookie.split("; ").find((part) => part.startsWith(`${APP_HOME_PREFS_COOKIE}=`));
    return parseAppHomePrefs(pair?.slice(APP_HOME_PREFS_COOKIE.length + 1));
  } catch {
    return fallback;
  }
}

/**
 * Prefs for a later mount: the cookie, then an old Following link still in the URL (Back to
 * `/?tab=following` before any press) opens Trending with the chip on, as the server did.
 */
function remountPrefs(fallback: AppHomePrefs): AppHomePrefs {
  const prefs = cookiePrefs(fallback);
  try {
    const query = new URLSearchParams(window.location.search);
    return window.location.href !== spentLink && isFollowingLink((key) => query.get(key)) ? withFollowingLink(prefs) : prefs;
  } catch {
    return prefs;
  }
}

/** The keys Next's router keeps in history state; a state without them makes the router adopt the new URL. */
const NEXT_HISTORY_KEYS = new Set(["__NA", "__PRIVATE_NEXTJS_INTERNALS_TREE"]);

export function replaceHomeUrl(url: URL): void {
  // Next's own keys are left out of the state, so its router takes the new URL as its own.
  const state = Object.entries((window.history.state ?? {}) as Record<string, unknown>).filter(([key]) => !NEXT_HISTORY_KEYS.has(key));
  window.history.replaceState(Object.fromEntries(state), "", url);
}

/**
 * A press saves the screen as it is, so an old Following link has done its job: it leaves the URL,
 * and Back to this entry then reads the saved choice, not the link.
 */
function dropFollowingLink(): void {
  try {
    const url = new URL(window.location.href);
    if (!isFollowingLink((key) => url.searchParams.get(key))) return;
    for (const key of FOLLOWING_LINK_KEYS) if (url.searchParams.get(key) === "following") url.searchParams.delete(key);
    replaceHomeUrl(url);
  } catch {
    spentLink = window.location.href;
  }
}

/** Read the latest Home choices when editing density off the board. Leave the current route alone. */
export function useBoardDensity() {
  const [focus, update] = useState(() => Boolean(cookiePrefs(APP_HOME_DEFAULT_PREFS).focus));
  function setFocus(next: boolean) {
    update(next);
    writePrefs({ ...cookiePrefs(APP_HOME_DEFAULT_PREFS), focus: next });
    mounted = true;
  }
  return { focus, setFocus };
}

function writePrefs(prefs: AppHomePrefs): void {
  try {
    document.cookie = appHomePrefsCookieLine(prefs, window.location.protocol === "https:");
  } catch {
    // A refused cookie: the choice still holds for this visit.
  }
}

/**
 * Home's choices as state, written to the Home cookie on every change. Each change applies to the
 * latest prefs, so two in one press both hold (Trending's Reset clears its Filters and its sort), and
 * a press that changes nothing writes nothing.
 *
 * The ⚡ preset is not among them: it is the shell's, in its own cookie, so the header carries it on
 * every page (`usePresetPrefs`). That is also where another tab's newer preset is taken whole.
 */
export function useHomePrefs(initialPrefs: AppHomePrefs): readonly [AppHomePrefs, (change: (now: AppHomePrefs) => AppHomePrefs) => void] {
  const [prefs, setPrefs] = useState(() => mounted ? remountPrefs(initialPrefs) : initialPrefs);
  const latest = useRef(prefs);
  useEffect(() => {
    mounted = true;
  }, []);
  const update = (change: (now: AppHomePrefs) => AppHomePrefs) => {
    const next = change(latest.current);
    // The prefs objects all come from one construction path, so equal prefs serialize identically.
    if (JSON.stringify(next) === JSON.stringify(latest.current)) return;
    latest.current = next;
    setPrefs(next);
    writePrefs(next);
    dropFollowingLink();
  };
  return [prefs, update];
}
