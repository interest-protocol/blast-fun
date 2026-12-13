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
 */
export function HoldersSkeleton() {
  return <SkeletonRegion className={styles.holdersTape} label="Holders are loading">
    <div className={`${styles.holderGrid} ${styles.tapeHead}`}>
      <span className={styles.cRank}>#</span>
      <span className={styles.cWho}>Holder</span>
      <span className={styles.cShare}>Share</span>
      <span className={`${styles.cValue} ${styles.toEnd}`}>Value</span>
      <span className={`${styles.cEntry} ${styles.toEnd}`}>Average buy</span>
      <span className={`${styles.cProfit} ${styles.toEnd}`}>Profit</span>
      <span className={styles.cThesis}>Thesis</span>
    </div>
    {ROWS.map((row) => (
      <div className={`${styles.holderGrid} ${styles.tapeRow}`} key={`holder-skeleton-${row}`}>
        <SkeletonBox className={`${styles.cRank} ${styles.boneRank}`} />
        <SkeletonBox className={`${styles.cWho} ${styles.bone}`} />
        <SkeletonBox className={`${styles.cShare} ${styles.bone}`} />
        <SkeletonBox className={`${styles.cValue} ${styles.bone}`} />
        <SkeletonBox className={`${styles.cEntry} ${styles.bone}`} />
        <SkeletonBox className={`${styles.cProfit} ${styles.bone}`} />
        <SkeletonBox className={`${styles.cThesis} ${styles.bone}`} />
      </div>
    ))}
  </SkeletonRegion>;
}
