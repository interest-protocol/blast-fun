"use client";

import clsx from "clsx";
import { createContext, use, useMemo, type ReactNode } from "react";

import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "../../kit/KitPopover.tsx";
import { useBoundaryClock } from "../../use-boundary-clock.ts";
import styles from "./PaidMark.module.css";

const SourceRanks = createContext<ReadonlyMap<string, number> | undefined>(undefined);
const PaidCoins = createContext<ReadonlySet<string>>(new Set());

/** One expiry timer per list. Resolve against the live keys even while rank movement is held. */
export function PaidTrending({ until, sourceRanks, nowMs, children }: Readonly<{
  sourceRanks?: ReadonlyMap<string, number>;
  until: ReadonlyMap<string, number>; nowMs: number; children: ReactNode;
}>) {
  const clock = useBoundaryClock((now) => {
    let next: number | undefined;
    for (const end of until.values()) if (end > now && (next === undefined || end < next)) next = end;
    return next;
  }, nowMs);
  const keys = useMemo(() => new Set([...until].filter(([, end]) => end > clock).map(([key]) => key)), [until, clock]);
  return <SourceRanks value={sourceRanks}><PaidCoins value={keys}>{children}</PaidCoins></SourceRanks>;
}

export function usePaidCoin(key: string) {
  return use(PaidCoins).has(key);
}

export function useTrendingPosition(key: string, fallback: number | undefined) {
  const rank = use(SourceRanks)?.get(key) ?? fallback;
  const paid = usePaidCoin(key);
  return { rank, paid: paid && rank !== 1 };
}

/**
 * The tag on a boosted coin, a sibling of the stretched link. Tapping it explains the mark without navigating.
 * It comes and goes while people read and tap, so every host gives it a place of its own, off the line of the
 * name, the change and the buttons: nothing there moves or is cut when a boost begins or ends.
 */
export function PaidMark({ className }: Readonly<{ className?: string }>) {
  return <KitPopover>
    <KitPopoverTrigger aria-label="Boosted" className={clsx(styles.mark, className)}>
      Boosted
    </KitPopoverTrigger>
    <KitPopoverNote align="start">Someone paid to boost this coin on Trending. First place is always earned.</KitPopoverNote>
  </KitPopover>;
}
