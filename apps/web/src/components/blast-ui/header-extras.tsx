"use client";

import { createContext, use, useEffect, useMemo, useState, type ReactNode } from "react";

import type { DesktopBuy } from "./blocks/home/desktop/DesktopHeader";

/**
 * What Home, and only Home, adds to the shell's header: the live buy pill, the hotkey letters its
 * board teaches, the Hotkeys sheet those letters open, and its own money. The header itself belongs
 * to the shell and is on every page, but the trade feed behind the pill is Home's alone -- no other
 * page opens that socket -- the hotkeys exist only where the board listens for them, and Home's
 * money already carries the board's live prices behind its drawer. Home sits inside the shell, so it
 * hands these up rather than the shell reaching down for them.
 */
export type HeaderExtras = Readonly<{
  buy: DesktopBuy | null;
  /** The tape's naming state; the pill lets a pinned name go when it changes. */
  names?: unknown;
  payKey?: string;
  portfolioKey?: string;
  /** Opens the board's Hotkeys sheet from the account menu; absent where there is no board. */
  onHotkeys?: () => void;
  /** Home's money (balance pill, drawer and ⚡ Preset); the shell draws its own on every other page. */
  money?: ReactNode;
}>;

const NONE: HeaderExtras = Object.freeze({ buy: null });

const ExtrasContext = createContext<HeaderExtras>(NONE);
const PublishContext = createContext<((extras: HeaderExtras | null) => void) | null>(null);

export function HeaderExtrasProvider({ children }: Readonly<{ children?: ReactNode }>) {
  const [extras, setExtras] = useState<HeaderExtras | null>(null);
  const publish = useMemo(() => (next: HeaderExtras | null) => setExtras(next), []);
  return (
    <PublishContext value={publish}>
      <ExtrasContext value={extras ?? NONE}>{children}</ExtrasContext>
    </PublishContext>
  );
}

/** The shell header's view: Home's extras while Home is mounted, nothing anywhere else. */
export function useHeaderExtras(): HeaderExtras {
  return use(ExtrasContext);
}

/**
 * Home calls this to lend the shell its buy pill, hotkeys and money, and takes them back when it
 * unmounts, so a stale pill never outlives the board that fed it.
 */
export function usePublishHeaderExtras(extras: HeaderExtras): void {
  const publish = use(PublishContext);
  const { buy, names, payKey, portfolioKey, onHotkeys, money } = extras;
  useEffect(() => {
    if (!publish) return;
    publish({ buy, names, payKey, portfolioKey, onHotkeys, money });
    return () => publish(null);
  }, [publish, buy, names, payKey, portfolioKey, onHotkeys, money]);
}
