import clsx from "clsx";
import { SkeletonBox, SkeletonRegion } from "#web/components/blast-ui/Skeleton.tsx";
import styles from "./bonding-coin.module.css";

/** As many rows as the tape asks the read for (`HOLDERS_SHOWN`), so the bones and the rows measure the same. */
const ROWS = [0, 1, 2, 3, 4, 5, 6, 7] as const;

/**
 * The Holders tape waiting for its read.
 *
 * Drawn from the tape's own grid and row rules rather than a typed-in height, so the pending and
 * settled states measure alike whatever the font does, and nothing below the card moves when the
 * rows land. Each bar carries the cell class its figure will, so the columns that fold away narrow -- and
 * the row the phone stacks instead -- do the same here as they will once the read lands.
 *
 * Balance sits beside Holder on wide tables and moves to the disclosure on narrow tables.
 */
export function HoldersSkeleton() {
  return <SkeletonRegion className={clsx(styles.holdersTape, styles.tapeBones)} label="Holders are loading">
    <div className={clsx(styles.holderGrid, styles.tapeHead)}>
      <span className={styles.cRank}>#</span>
      <span className={styles.cWho}>Holder</span>
      <span className={clsx(styles.balanceHead, styles.toEnd)}>Balance</span>
      <span className={clsx(styles.cShare, styles.toEnd)}>Share</span>
      <span className={clsx(styles.cValue, styles.toEnd)}>Value</span>
    </div>
    {ROWS.map((row) => (
      <div className={clsx(styles.holderGrid, styles.tapeRow)} key={`holder-skeleton-${row}`}>
        <SkeletonBox className={clsx(styles.cRank, styles.boneRank)} />
        <SkeletonBox className={clsx(styles.cWho, styles.bone)} />
        <SkeletonBox className={clsx(styles.balanceHead, styles.bone)} />
        <SkeletonBox className={clsx(styles.cShare, styles.bone)} />
        <SkeletonBox className={clsx(styles.cValue, styles.bone)} />
      </div>
    ))}
  </SkeletonRegion>;
}
