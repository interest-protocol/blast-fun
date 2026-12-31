"use client";

import { createContext, use, useEffect, useMemo, useState, type ReactNode } from "react";

import type { HomeHotkeys } from "./blocks/home/desktop/hotkeys.ts";
import type { PriceStatus } from "./service-status.ts";
import type { DesktopBuy } from "./blocks/home/desktop/DesktopHeader";
import type { TickerHintView } from "./blocks/home/ticker-hint.ts";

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
  /** A market event on its timer; it takes the pill over the buy until it runs out. */
  hint?: TickerHintView | null;
  /** What a pinned pill was drawn for; the pill lets its copy go when this changes. */
  pinnedFor?: unknown;
  /** The trade with the amount it settled at, for a pinned pill that a newer trade has replaced. */
  settle?: (pinned: DesktopBuy) => DesktopBuy;
  railKeys?: HomeHotkeys["actions"];
  /** The Swap key on a page that hears no other letter. */
  swapKey?: string;
  payKey?: string;
  portfolioKey?: string;
  /** Opens the board’s Hotkeys sheet. */
  onHotkeys?: () => void;
  onDisplay?: () => void;
  displayKey?: string;
  /** Home's Buy mode, where a press on a coin trades it. */
  buyMode?: Readonly<{ on: boolean; toggle: () => void }>;
  /** Home's money (balance pill, drawer and ⚡ Preset); the shell draws its own on every other page. */
  money?: ReactNode;
  /** Profile supplies the matching trading dock from the same portfolio read. */
  dock?: ReactNode;
  /** A page's back link. */
  lead?: ReactNode;
  prices?: PriceStatus;
  /** The Sound hotkey on the rail; absent where the page teaches no letters. */
  soundKey?: string;
}>;

const NONE: HeaderExtras = Object.freeze({ buy: null });

const ExtrasContext = createContext<HeaderExtras>(NONE);
const PublishContext = createContext<((extras: HeaderExtras | null) => void) | null>(null);

export function HeaderExtrasProvider({ children, settings }: Readonly<{
  children?: ReactNode;
  settings?: Pick<HeaderExtras, "onDisplay" | "onHotkeys" | "swapKey">;
}>) {
  const [extras, setExtras] = useState<HeaderExtras | null>(null);
  const publish = useMemo(() => (next: HeaderExtras | null) => setExtras(next), []);
  const value = useMemo(() => settings ? { ...(extras ?? NONE), ...settings } : extras ?? NONE, [extras, settings]);
  return (
    <PublishContext value={publish}>
      <ExtrasContext value={value}>{children}</ExtrasContext>
    </PublishContext>
  );
}

/** The shell header's view: the current page’s additions and the shared settings shortcuts. */
export function useHeaderExtras(): HeaderExtras {
  return use(ExtrasContext);
}

/**
 * A page calls this to lend the shell's header what only that page has -- Home its buy pill,
 * hotkeys and money, the coin page its back link -- and takes it back when it unmounts, so a stale
 * pill or a back link to nowhere never outlives the page that fed it.
 */
export function usePublishHeaderExtras(extras: HeaderExtras): void {
  const publish = use(PublishContext);
  const { buy, hint = null, pinnedFor, settle, railKeys, payKey, portfolioKey, onHotkeys, onDisplay, displayKey, buyMode, money, dock, lead, prices, soundKey } = extras;
  useEffect(() => {
    if (!publish) return;
    publish({ buy, hint, pinnedFor, settle, railKeys, payKey, portfolioKey, onHotkeys, onDisplay, displayKey, buyMode, money, dock, lead, prices, soundKey });
    return () => publish(null);
  }, [publish, buy, hint, pinnedFor, settle, railKeys, payKey, portfolioKey, onHotkeys, onDisplay, displayKey, buyMode, money, dock, lead, prices, soundKey]);
}

/** Lends the shell's header this page's back link, and takes it back when the page goes. */
export function HeaderLead({ children }: Readonly<{ children: ReactNode }>) {
  usePublishHeaderExtras({ buy: null, lead: children });
  return null;
}
