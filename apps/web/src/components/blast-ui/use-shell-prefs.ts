"use client";

import { blastUiRoot, mediaStore, prefersReducedMotion } from "../ui-libraries/browser-prefs.ts";
export { blastUiRoot, prefersReducedMotion, useReducedMotion } from "../ui-libraries/browser-prefs.ts";
import { reportViewTransitionError } from "./view-transition-error.ts";
import { useLayoutEffect, useSyncExternalStore } from "react";

import { HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";

import type { HeaderAccountState } from "./header-account-state.ts";
import { EASE_IN_OUT, EASE_OUT, T2, T4 } from "./motion-tokens";
import { SHELL_PHONE_QUERY } from "./nav";

import {
  applyShellPrefs,
  DEFAULT_SHELL_PREFS,
  readShellPrefs,
  SHELL_PREF_KEYS,
  TABLE_SIZE_VARS,
  shellPrefsFromAttributes,
  syncThemeColor,
  writeShellPref,
  type ShellPrefName,
  type ShellPrefs,
} from "./prefs";

/**
 * The client side of the shell preferences. The boot script has already put
 * them on the page root; this store reads them from there, and `setShellPref`
 * writes storage, the root's attributes (which the CSS reads) and tells every
 * reader. The server snapshot is the defaults, so hydration matches the HTML
 * and the real values arrive in the next render.
 */

const listeners = new Set<() => void>();
let cached: Readonly<{ key: string; prefs: ShellPrefs }> | null = null;

function snapshot(): ShellPrefs {
  const root = blastUiRoot();
  if (!root) return DEFAULT_SHELL_PREFS;
  const prefs = shellPrefsFromAttributes((name) => root.getAttribute(name));
  const key = JSON.stringify(prefs);
  if (cached?.key !== key) cached = { key, prefs };
  return cached.prefs;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Tells every reader the root's preferences changed (after `ShellPrefsBoot` applied them on the client). */
export function notifyShellPrefs(): void {
  for (const listener of listeners) listener();
}

/** The device's shell preferences (the defaults while hydrating). */
export function useShellPrefs(): ShellPrefs {
  return useSyncExternalStore(subscribe, snapshot, () => DEFAULT_SHELL_PREFS);
}

/** Changes one preference: remembered on this device and applied to the page at once. */
export function setShellPref<K extends ShellPrefName>(name: K, value: ShellPrefs[K]): void {
  writeShellPref(storage(), name, value);
  const root = blastUiRoot();
  const next = { ...snapshot(), [name]: value };
  if (root) applyShellPrefs(root, next);
  // The phone's status bar follows the chosen theme (`FEATURE-MAP-R3.md` §1).
  if (typeof document !== "undefined") syncThemeColor(document, next.theme, window.matchMedia(DARK_QUERY).matches);
  notifyShellPrefs();
}

/** An edge on the move: the page follows, and nothing is remembered until the drag ends. */
export function previewTableSize(name: keyof typeof TABLE_SIZE_VARS, rem: number | null): void {
  const root = blastUiRoot();
  if (rem === null) root?.style.removeProperty(TABLE_SIZE_VARS[name]);
  else root?.style.setProperty(TABLE_SIZE_VARS[name], rem + "rem");
}

/** Remembers one for the next page this device opens; the page on screen stays as it is until `setShellPref`. */
export function rememberShellPref<K extends ShellPrefName>(name: K, value: ShellPrefs[K]): void {
  writeShellPref(storage(), name, value);
}

/** One of the wallet's own amounts on a screen: dots while balances are hidden. */
export function OwnAmount({ text }: Readonly<{ text: string }>): string {
  return useShellPrefs().amountsHidden ? HIDDEN_AMOUNT : text;
}

/** The same in a message made at a press, such as why a buy failed: dots while balances are hidden. */
export function ownAmount(text: string): string {
  return snapshot().amountsHidden ? HIDDEN_AMOUNT : text;
}

/**
 * Whether own amounts show, as the choice this device remembers says, also when another tab changes it. A visitor has no
 * balances to hide and no eye to show prices again, so amounts show to them and the choice waits for the next sign-in.
 * Nothing changes while nobody knows who is looking.
 */
export function useRememberedAmounts(account: HeaderAccountState): void {
  useLayoutEffect(() => {
    if (account !== "guest" && account !== "signed-in") return;
    const remembered = () => account === "signed-in" && readShellPrefs(storage()).amountsHidden;
    const apply = (hidden: boolean) => {
      if (snapshot().amountsHidden === hidden) return;
      blastUiRoot()?.setAttribute("data-amounts", hidden ? "hidden" : "shown");
      notifyShellPrefs();
    };
    const onStorage = ({ key }: StorageEvent) => {
      if (key === null || key === SHELL_PREF_KEYS.amountsHidden) apply(remembered());
    };
    // A device that refuses storage remembers nothing: a sign-in never shows what this page hides.
    if (account === "guest" || remembered()) apply(remembered());
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [account]);
}

const DARK_QUERY = "(prefers-color-scheme: dark)";
const darkMedia = mediaStore(DARK_QUERY);
const phoneMedia = mediaStore(SHELL_PHONE_QUERY);

export function usePhoneLayout(): boolean {
  return useSyncExternalStore(phoneMedia.subscribe, phoneMedia.snapshot, () => false);
}

/** Whether the page currently renders dark (the stored choice, or the system's under `system`). */
export function useIsDark(): boolean {
  const prefs = useShellPrefs();
  const systemDark = useSyncExternalStore(darkMedia.subscribe, darkMedia.snapshot, () => false);
  return prefs.theme === "dark" || (prefs.theme === "system" && systemDark);
}

/** The theme cross-fade under reduced motion: an opacity change, within --t2. */
export const THEME_FADE_MS = T2;
/** The circular reveal of a new theme: on-screen movement, at the 300ms budget. */
export const THEME_REVEAL_MS = T4;
let themeTransition: ViewTransition | undefined;

/**
 * Applies a theme with the design's circular reveal from `origin` (tokens.md
 * §1): a View Transition whose new snapshot grows from the control's centre
 * over 300ms. With reduced motion there is no sweep, but no sudden flash of
 * light or dark either: the two themes cross-fade over 200ms (OA-31).
 * Without View Transitions it swaps at once.
 */
export function applyTheme(theme: ShellPrefs["theme"], origin?: Element | null): void {
  const run = () => setShellPref("theme", theme);
  const start = typeof document !== "undefined" ? document.startViewTransition?.bind(document) : undefined;
  if (!start || !origin) {
    run();
    return;
  }
  const html = document.documentElement;
  // `blast-theming` turns the default cross-fade off (blast-ui.css), so the one animation below is the whole change.
  html.classList.add("blast-theming");
  const reduced = prefersReducedMotion();
  const reveal = reduced ? null : circleFrom(origin);
  const transition = start(run);
  themeTransition = transition;
  transition.ready
    .then(() =>
      reveal
        ? html.animate(
            { clipPath: [`circle(0px at ${reveal.cx}px ${reveal.cy}px)`, `circle(${reveal.radius}px at ${reveal.cx}px ${reveal.cy}px)`] },
            { duration: THEME_REVEAL_MS, easing: EASE_IN_OUT, pseudoElement: "::view-transition-new(root)" },
          )
        : html.animate({ opacity: [0, 1] }, { duration: THEME_FADE_MS, easing: EASE_OUT, pseudoElement: "::view-transition-new(root)" }),
    )
    .catch(reportViewTransitionError);
  // An interrupted transition rejects `finished`; `.finally` would pass that on (`FEATURE-MAP-R3.md` §1).
  transition.finished.finally(() => {
    if (themeTransition === transition) {
      themeTransition = undefined;
      html.classList.remove("blast-theming");
    }
  }).catch(reportViewTransitionError);
}

/** The reveal's circle: centred on the pressed control, reaching the farthest corner of the viewport. */
function circleFrom(origin: Element): Readonly<{ cx: number; cy: number; radius: number }> {
  const rect = origin.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  return { cx, cy, radius: Math.hypot(Math.max(cx, innerWidth - cx), Math.max(cy, innerHeight - cy)) };
}
