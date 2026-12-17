import type { ReactNode } from "react";
import styles from "./bonding-coin.module.css";

/**
 * What a share is, which fixes its colour on every coin page: public buyers (the curve or the
 * presale) are green, the liquidity pool is ink, Blast is pink, and every other recipient is a
 * neutral that alternates so two neighbours never read as one slice.
 */
export type AllocationTone = "public" | "pool" | "blast" | "other";

export type AllocationPortion = Readonly<{
  key: string;
  label: ReactNode;
  /** The share in basis points; the ring draws it, the legend shows `value`. */
  bps: number;
  tone: AllocationTone;
  value: ReactNode;
}>;

/** A coin's split as a ring beside its legend: one ring for a curve coin's supply, a presale's supply or its raise. */
export function AllocationDonut({ portions, total, label }: Readonly<{
  portions: readonly AllocationPortion[];
  /** The ring's centre, usually the shares' sum ("100%"). */
  total: ReactNode;
  /** Names the legend for assistive technology. */
  label: string;
}>) {
  const toned = portions.map((portion, index) => ({
    ...portion,
    shade: portion.tone !== "other" ? portion.tone : portions.slice(0, index).filter(part => part.tone === "other").length % 2 ? "faint" : "muted",
    offset: portions.slice(0, index).reduce((sum, part) => sum + part.bps, 0),
  }));
  return <div className={styles.breakdown}>
    <div className={styles.allocation} aria-hidden="true">
      <svg viewBox="0 0 120 120" fill="none" strokeWidth="14">
        {toned.map(({ bps, key, shade, offset }) => <circle key={key} data-tone={shade} cx="60" cy="60" r="52" pathLength="10000"
          strokeDasharray={String(bps) + " 10000"} transform="rotate(-90 60 60)" strokeDashoffset={-offset} />)}
      </svg>
      <strong>{total}</strong>
    </div>
    <dl className={styles.legend} aria-label={label}>
      {toned.map(({ key, label: name, value, shade }) => <div key={key} data-tone={shade}><dt>{name}</dt><dd>{value}</dd></div>)}
    </dl>
  </div>;
}
