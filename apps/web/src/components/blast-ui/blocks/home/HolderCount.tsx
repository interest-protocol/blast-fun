import clsx from "clsx";

import { holdersLabel, holdersText } from "./holder-count-text.ts";
import styles from "./HolderCount.module.css";

export function HolderIcon() {
  return (
    <svg aria-hidden="true" fill="none" height="12" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.75" viewBox="0 0 24 24" width="12">
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
      <circle cx="9" cy="7" r="4" />
    </svg>
  );
}

export function HolderCount({ className, count, hidden = false }: Readonly<{ className?: string; count?: number | null; hidden?: boolean }>) {
  if (count === undefined) return null;
  const label = count === null ? undefined : holdersLabel(count);
  return (
    <span className={clsx(styles.count, className)} data-holder-count={count} title={label}>
      {count === null ? null : (
        <>
          <HolderIcon />
          <span aria-hidden="true">{holdersText(count)}</span>
          {hidden ? null : <span className="vh">{label}</span>}
        </>
      )}
    </span>
  );
}
