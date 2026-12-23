"use client";

import clsx from "clsx";
import { useCallback, useSyncExternalStore } from "react";

import { LiveRollText } from "../../kit/LiveRollText.tsx";
import { holderChangeLabel, holdersLabel, holdersText, type RecentHolderChange } from "./holder-count-text.ts";
import standout from "./Standout.module.css";
import styles from "./HolderCount.module.css";

export function HolderIcon() {
  return (
    <svg aria-hidden="true" fill="none" height="12" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.75" viewBox="0 0 24 24" width="12">
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
      <circle cx="9" cy="7" r="4" />
    </svg>
  );
}

// Only a visible change needs a timer. It can expire between Home's age ticks
// without making every row and chart render at a higher frequency.
const noExpiry = () => true;

function HolderChangeChip({ count, expiresAtMs }: RecentHolderChange) {
  const subscribe = useCallback((update: () => void) => {
    const delay = expiresAtMs - Date.now();
    if (delay <= 0) return () => {};
    const timer = window.setTimeout(update, delay);
    return () => window.clearTimeout(timer);
  }, [expiresAtMs]);
  const isCurrent = useCallback(() => Date.now() < expiresAtMs, [expiresAtMs]);
  const current = useSyncExternalStore(subscribe, isCurrent, noExpiry);
  if (!current) return null;
  // Four digits plus the thousands separator leave room for a slash in a narrow grid cell.
  const amount = Math.abs(count);
  const text = `${count > 0 ? "+" : "−"}${holdersText(amount)}${amount >= 1_000 ? "/" : " in "}5m`;
  const label = holderChangeLabel(count);
  return (
    <span className={styles.change} data-holder-change={count} data-direction={count > 0 ? "up" : "down"} title={label}>
      <span aria-hidden="true" className="num"><LiveRollText text={text} /></span>
      <span className="vh">{label}</span>
    </span>
  );
}

export function HolderChange({ change }: Readonly<{ change?: RecentHolderChange }>) {
  return change ? <HolderChangeChip {...change} /> : null;
}

/** `notable` marks a count at the top of its Home list (`laneStandouts`). */
export function HolderCount({ change, className, count, hidden = false, notable = false }: Readonly<{ change?: RecentHolderChange; className?: string; count?: number | null; hidden?: boolean; notable?: boolean }>) {
  if (count === undefined) return null;
  const label = count === null ? undefined : holdersLabel(count);
  return (
    <span className={clsx(styles.count, className)} data-holder-count={count} title={label}>
      {count === null ? null : (
        <>
          <HolderIcon />
          <span aria-hidden="true" className={clsx("num", notable && standout.emphasis)}><LiveRollText text={holdersText(count)} /></span>
          {hidden ? null : <span className="vh">{label}</span>}
          <HolderChange change={change} />
        </>
      )}
    </span>
  );
}
