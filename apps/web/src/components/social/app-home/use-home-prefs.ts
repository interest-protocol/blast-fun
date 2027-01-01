"use client";

import { useEffect, useRef, useState } from "react";

import { replaceUrl } from "#web/lib/replace-url.ts";
import { APP_HOME_DEFAULT_PREFS, APP_HOME_PREFS_COOKIE, appHomePrefsCookieLine, FOLLOWING_LINK_KEYS, isFollowingLink, parseAppHomePrefs, returnedPrefs, withFollowingLink, LAUNCH_FILTER_KEYS, withLaunchLink, type AppHomePrefs } from "./app-home-model";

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
 * `/?tab=following` before any press) opens Trending with the chip on, as the server did. So do
 * Launches' switches in the URL.
 */
function remountPrefs(fallback: AppHomePrefs): AppHomePrefs {
  const prefs = cookiePrefs(fallback);
  try {
    const query = new URLSearchParams(window.location.search);
    const linked = withLaunchLink(prefs, (key) => query.get(key));
    return window.location.href !== spentLink && isFollowingLink((key) => query.get(key)) ? withFollowingLink(linked) : linked;
  } catch {
    return prefs;
  }
}

function openedByLink(): boolean {
  const query = new URLSearchParams(window.location.search);
  return isFollowingLink((key) => query.get(key)) || Object.values(LAUNCH_FILTER_KEYS).some((key) => query.get(key) === "1");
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
    replaceUrl(url);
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
export function useHomePrefs(initialPrefs: AppHomePrefs): readonly [
  AppHomePrefs,
  (change: (now: AppHomePrefs) => AppHomePrefs) => void,
  /** The screen Back returns to. One that a link opened is not a choice, so it is shown and not saved. */
  (saved: AppHomePrefs) => void,
] {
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
  const restore = (left: AppHomePrefs) => {
    const saved = returnedPrefs(left, latest.current);
    if (!openedByLink()) {
      update(() => saved);
      return;
    }
    if (JSON.stringify(saved) === JSON.stringify(latest.current)) return;
    latest.current = saved;
    setPrefs(saved);
  };
  return [prefs, update, restore];
}
