"use client";

import { PeopleIcon } from "../../Icons.tsx";
import clsx from "clsx";
import { useCallback, useSyncExternalStore } from "react";

import { LiveRollText } from "../../kit/LiveRollText.tsx";
import { holderChangeLabel, holdersLabel, holdersText, type RecentHolderChange } from "./holder-count-text.ts";
import standout from "./Standout.module.css";
import styles from "./HolderCount.module.css";

export function HolderIcon() {
  return <PeopleIcon size={12} />;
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
  const amount = Math.abs(count);
  const label = holderChangeLabel(count);
  return (
    <span className={styles.change} data-holder-change={count} data-direction={count > 0 ? "up" : "down"} title={label}>
      <span aria-hidden="true" className={clsx("num", styles.words)}>
        <span><LiveRollText text={`${count > 0 ? "+" : "−"}${holdersText(amount)}`} /></span>
        {/* Four digits plus the thousands separator leave room for a slash in a narrow grid cell. */}
        <span>{amount >= 1_000 ? "/5m" : " in 5m"}</span>
      </span>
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
