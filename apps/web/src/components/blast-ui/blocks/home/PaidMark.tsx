"use client";

import { createContext, use, useMemo, type ReactNode } from "react";

import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "../../kit/KitPopover.tsx";
import { useBoundaryClock } from "../../use-boundary-clock.ts";
import styles from "./PaidMark.module.css";

const PaidCoins = createContext<ReadonlySet<string>>(new Set());

/** One expiry timer per list. Resolve against the live keys even while rank movement is held. */
export function PaidTrending({ until, nowMs, children }: Readonly<{
  until: ReadonlyMap<string, number>; nowMs: number; children: ReactNode;
}>) {
  const clock = useBoundaryClock((now) => {
    let next: number | undefined;
    for (const end of until.values()) if (end > now && (next === undefined || end < next)) next = end;
    return next;
  }, nowMs);
  const keys = useMemo(() => new Set([...until].filter(([, end]) => end > clock).map(([key]) => key)), [until, clock]);
  return <PaidCoins value={keys}>{children}</PaidCoins>;
}

export function usePaidCoin(key: string) {
  return use(PaidCoins).has(key);
}

/** A sibling of the stretched link. Tapping the star explains the mark without navigating. */
export function PaidMark() {
  return <KitPopover>
    <KitPopoverTrigger aria-label="Paid" className={styles.mark}>
      <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
        <path d="M12 1.5 15.3 8l7.2 1-5.2 5.2 1.2 7.3-6.5-3.4-6.5 3.4 1.2-7.3L1.5 9l7.2-1Z" />
      </svg>
    </KitPopoverTrigger>
    <KitPopoverNote align="start">Someone paid to promote this coin on Trending. First place is always earned.</KitPopoverNote>
  </KitPopover>;
}
