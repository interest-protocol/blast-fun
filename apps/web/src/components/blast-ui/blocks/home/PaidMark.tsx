"use client";

import clsx from "clsx";
import { createContext, use, useMemo, type ReactNode } from "react";

import { BoostedIcon } from "../../Icons.tsx";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "../../kit/KitPopover.tsx";
import { useBoundaryClock } from "../../use-boundary-clock.ts";
import styles from "./PaidMark.module.css";

const SourceRanks = createContext<ReadonlyMap<string, number> | undefined>(undefined);
const PaidCoins = createContext<ReadonlySet<string>>(new Set());

/** The coins whose paid time runs. One expiry timer per list. */
export function usePaidKeys(until: ReadonlyMap<string, number>, nowMs: number): ReadonlySet<string> {
  const clock = useBoundaryClock((now) => {
    let next: number | undefined;
    for (const end of until.values()) if (end > now && (next === undefined || end < next)) next = end;
    return next;
  }, nowMs);
  return useMemo(() => new Set([...until].filter(([, end]) => end > clock).map(([key]) => key)), [until, clock]);
}

/** Marks the coins that hold a paid place. The keys are the live ones, even while rank movement is held. */
export function PaidPlaces({ keys, sourceRanks, children }: Readonly<{
  keys: ReadonlySet<string>; sourceRanks?: ReadonlyMap<string, number>; children: ReactNode;
}>) {
  return <SourceRanks value={sourceRanks}><PaidCoins value={keys}>{children}</PaidCoins></SourceRanks>;
}

export function PaidTrending({ until, nowMs, ...places }: Readonly<{
  sourceRanks?: ReadonlyMap<string, number>;
  until: ReadonlyMap<string, number>; nowMs: number; children: ReactNode;
}>) {
  return <PaidPlaces keys={usePaidKeys(until, nowMs)} {...places} />;
}

/** Whether the coin stands on a paid place. Whoever holds first place earned it. */
export function usePaidCoin(key: string) {
  const first = use(SourceRanks)?.get(key) === 1;
  return use(PaidCoins).has(key) && !first;
}

export function useTrendingPosition(key: string, fallback: number | undefined) {
  const rank = use(SourceRanks)?.get(key) ?? fallback;
  const paid = usePaidCoin(key);
  return { rank, paid: paid && rank !== 1 };
}

const PAID_PLACE = "Someone paid for this place. A boost counts on Trending, Top 10 and Launches. First place is always earned.";

/**
 * The gold mark on a boosted coin, a sibling of the stretched link: the mouse over it, or a tap, says the place is
 * paid for without opening the coin. It comes and goes while people read and tap, so each host sets it on the edge
 * of the coin's picture: nothing moves, no figure gives up its room, and the middle of the picture still opens the coin.
 * `onOpenChange`: its note opened or closed. `tabIndex`: -1 on a second copy of the coin.
 */
export function PaidMark({ coin, className, onOpenChange, tabIndex }: Readonly<{ coin: string; className?: string; onOpenChange?: (open: boolean) => void; tabIndex?: -1 }>) {
  return <KitPopover onOpenChange={onOpenChange}>
    <KitPopoverTrigger openOnHover tabIndex={tabIndex} aria-label={`Boosted, ${coin}`} aria-description={PAID_PLACE} className={clsx(styles.mark, className)}>
      <BoostedIcon />
    </KitPopoverTrigger>
    <KitPopoverNote align="start" label={`Boosted. ${PAID_PLACE}`}><b className={styles.title}>Boosted</b>{PAID_PLACE}</KitPopoverNote>
  </KitPopover>;
}
