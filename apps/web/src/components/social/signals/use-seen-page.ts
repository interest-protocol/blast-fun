"use client";

import { useEffect, useRef } from "react";
import type { SocialSignals } from "@blast/core/web/contracts/signals.ts";
import { readBrowserStorage, writeBrowserStorage } from "#web/lib/browser-storage.ts";
import { useUnreadNotifications } from "../notifications/use-unread-notifications.tsx";
import { hasNew, type SignalItem } from "./signals-model.ts";

/**
 * The new rows a visit left behind "See all" or another filter. The server keeps one mark for all signals,
 * so this device remembers which of them were not on screen.
 */
const unshownKey = (accountId: string) => `blast.signals-unshown.v1/${accountId}`;
const unshown = (accountId: string) => new Set(readBrowserStorage("local", unshownKey(accountId))?.split("\n"));

/** The rows a visit opens with: one that was not on screen the last time is still new. */
export function stillNew(items: readonly SignalItem[], accountId: string): readonly SignalItem[] {
  const keys = unshown(accountId);
  return items.map(item => item.isNew || !keys.has(item.key) ? item : { ...item, isNew: true });
}

const newKeys = (items: readonly SignalItem[]) => items.flatMap(({ isNew, key }) => isNew ? [key] : []).join("\n");

/**
 * Marks a page as seen once it is on screen: one write for each, whether or not it lands. A failed one puts the bell back.
 * `page` is null while something new waits behind its button, `items` (the visit's rows) until the page is whole.
 * `onScreen` are the rows before the reader now.
 */
export function useSeenPage(accountId: string | null, page: SocialSignals | null, items: readonly SignalItem[] | null, onScreen: readonly SignalItem[]): void {
  const { count, markSeen } = useUnreadNotifications();
  const seen = useRef<string | null>(null);
  const shown = useRef(new Set<string>());
  const fresh = items && newKeys(items);
  const visible = newKeys(onScreen);
  useEffect(() => {
    if (accountId === null || fresh === null) return;
    const see = () => {
      if (document.visibilityState !== "visible") return;
      for (const key of visible.split("\n")) shown.current.add(key);
      writeBrowserStorage("local", unshownKey(accountId), fresh.split("\n").filter(key => !shown.current.has(key)).join("\n"));
      const through = page?.read_through ?? null;
      if (!page || through === null || through === seen.current || (count === 0 && !hasNew(page))) return;
      seen.current = through;
      void markSeen(through);
    };
    see();
    document.addEventListener("visibilitychange", see);
    return () => document.removeEventListener("visibilitychange", see);
  }, [accountId, count, fresh, markSeen, page, visible]);
}
