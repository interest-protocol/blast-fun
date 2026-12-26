"use client";

import { useEffect, useEffectEvent } from "react";

import { shortcutBlocked } from "#web/components/blast-ui/nav.ts";
import type { HomeAction } from "#web/components/blast-ui/blocks/home/desktop/hotkeys.ts";

import { hotkeyTarget } from "./desktop-home-model";
import { useDesktopPrefs } from "./desktop-prefs.ts";

/**
 * One of the trader's own keys on every page but Home, which listens for all of them itself.
 * `run` is null while there is nothing to open, and the key is left alone.
 */
export function useShellKey(action: HomeAction, run: (() => void) | null): void {
  const { keys } = useDesktopPrefs();
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    const target = hotkeyTarget(event, keys, shortcutBlocked(event.target));
    if (run === null || target?.kind !== "action" || target.action !== action) return;
    event.preventDefault();
    run();
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey(event);
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, []);
}
