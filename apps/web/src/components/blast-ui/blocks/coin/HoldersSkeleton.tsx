import clsx from "clsx";
import { SkeletonBox, SkeletonRegion } from "#web/components/blast-ui/Skeleton.tsx";
import styles from "./bonding-coin.module.css";

/** As many rows as the tape asks the read for (`HOLDERS_SHOWN`), so the bones and the rows measure the same. */
const ROWS = [0, 1, 2, 3, 4, 5, 6, 7] as const;

/**
 * The Holders tape waiting for its read.
 *
 * Drawn from the tape's own grid and row rules, in the columns of a coin whose buys are known, so nothing
 * moves when the rows land. Each cell carries the class its figure will, so a column that folds away folds
 * here too, and each bar stands where the figure starts or ends.
 */
export function HoldersSkeleton() {
  return <SkeletonRegion className={clsx(styles.holdersTape, styles.tapeBones)} label="Holders are loading">
    <div className={clsx(styles.holderGrid, styles.tapeHead)}>
      <span className={styles.cRank}>#</span>
      <span className={styles.cWho}>Holder</span>
      <span className={clsx(styles.balanceHead, styles.toEnd)}>Balance</span>
      <span className={clsx(styles.cShare, styles.toEnd)}>Share</span>
      <span className={clsx(styles.cValue, styles.toEnd)}>Value</span>
      <span className={clsx(styles.cEntry, styles.toEnd)}>Avg MC</span>
      <span className={clsx(styles.cProfit, styles.toEnd)}>Profit</span>
    </div>
    {ROWS.map((row) => (
      <div className={clsx(styles.holderGrid, styles.tapeRow)} key={`holder-skeleton-${row}`}>
        <span className={styles.cRank}><SkeletonBox className={styles.boneRank} /></span>
        <span className={clsx(styles.cWho, styles.who)}>
          <SkeletonBox round className={styles.boneFace} />
          <SkeletonBox className={styles.boneName} />
          <SkeletonBox className={styles.boneEntry} />
        </span>
        <span className={clsx(styles.balanceHead, styles.boneEnd)}><SkeletonBox className={styles.bone} /><SkeletonBox className={styles.bone} /></span>
        <span className={clsx(styles.cShare, styles.boneEnd)}><SkeletonBox className={styles.bone} /></span>
        <span className={clsx(styles.cValue, styles.boneEnd)}><SkeletonBox className={styles.bone} /></span>
        <span className={clsx(styles.cEntry, styles.boneEnd)}><SkeletonBox className={styles.bone} /></span>
        <span className={clsx(styles.cProfit, styles.boneEnd)}><SkeletonBox className={styles.bone} /></span>
      </div>
    ))}
  </SkeletonRegion>;
}
