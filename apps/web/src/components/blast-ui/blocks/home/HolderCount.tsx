import clsx from "clsx";

import styles from "./HolderCount.module.css";

const compactCount = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 2 });
const fullCount = new Intl.NumberFormat("en-US");

export function holdersLabel(count: number): string {
  return `${fullCount.format(count)} ${count === 1 ? "holder" : "holders"}`;
}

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
          <span aria-hidden="true">{count < 1000 ? fullCount.format(count) : compactCount.format(count)}</span>
          {hidden ? null : <span className="vh">{label}</span>}
        </>
      )}
    </span>
  );
}
