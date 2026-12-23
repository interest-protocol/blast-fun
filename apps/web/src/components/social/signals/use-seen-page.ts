"use client";

import { useEffect, useRef } from "react";
import type { SocialSignals } from "@blast/core/web/contracts/signals.ts";
import { readBrowserStorage, writeBrowserStorage } from "#web/lib/browser-storage.ts";
import { useUnreadNotifications } from "../notifications/use-unread-notifications.tsx";
import { hasNew, type NewRow, type SignalItem } from "./signals-model.ts";

/**
 * The new rows a visit left behind "See all" or another filter, with when each last changed. The server keeps one mark
 * for all signals, so this device remembers which of them were not on screen. One line for each: the time, then the key.
 */
const unshownKey = (accountId: string) => `blast.signals-unshown.v1/${accountId}`;
/** A row nobody opened is forgotten long after it left the page's week. */
const KEEP_MS = 30 * 24 * 60 * 60 * 1_000;

function readUnshown(accountId: string): Map<string, number> {
  const lines = readBrowserStorage("local", unshownKey(accountId))?.split("\n") ?? [];
  return new Map(lines.filter(Boolean).map(line => [line.slice(line.indexOf(" ") + 1), Number.parseInt(line, 10)]));
}

function writeUnshown(accountId: string, rows: ReadonlyMap<string, number>): void {
  const kept = [...rows].filter(([, at]) => at > Date.now() - KEEP_MS);
  writeBrowserStorage("local", unshownKey(accountId), kept.map(([key, at]) => `${at} ${key}`).join("\n"));
}

/** The rows a visit opens with: one that was not on screen the last time is still new. */
export function stillNew(items: readonly SignalItem[], accountId: string | null): readonly SignalItem[] {
  if (accountId === null) return items;
  const unshown = readUnshown(accountId);
  return items.map(item => item.isNew || !unshown.has(item.key) ? item : { ...item, isNew: true });
}

/**
 * Marks a page as seen once it is on screen: one write for each, whether or not it lands. A failed one puts the bell back.
 * `whole` says nothing of the visit waits behind a skeleton, `unseen` that something new waits behind its button.
 */
export function useSeenPage(accountId: string | null, page: SocialSignals | null, news: readonly NewRow[], { whole, unseen }: Readonly<{ whole: boolean; unseen: boolean }>): void {
  const { count, markSeen } = useUnreadNotifications();
  const seen = useRef<string | null>(null);
  /** The state of each row this visit has shown or kept. Another tab may have shown it since, so none is kept twice. */
  const dealt = useRef(new Map<string, number>());
  const rows = JSON.stringify(news);
  useEffect(() => {
    if (accountId === null) return;
    const see = () => {
      if (document.visibilityState !== "visible") return;
      const unshown = readUnshown(accountId);
      for (const { key, at, onScreen } of JSON.parse(rows) as readonly NewRow[]) {
        if (!onScreen && (!whole || (dealt.current.get(key) ?? 0) >= at)) continue;
        dealt.current.set(key, at);
        if (!onScreen) unshown.set(key, at);
        else if ((unshown.get(key) ?? 0) <= at) unshown.delete(key);
      }
      writeUnshown(accountId, unshown);
      const through = page?.read_through ?? null;
      if (!page || !whole || unseen || through === null || through === seen.current || (count === 0 && !hasNew(page))) return;
      seen.current = through;
      void markSeen(through);
    };
    see();
    document.addEventListener("visibilitychange", see);
    return () => document.removeEventListener("visibilitychange", see);
  }, [accountId, count, markSeen, page, rows, unseen, whole]);
}
