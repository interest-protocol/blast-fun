import clsx from "clsx";
import { SkeletonBox, SkeletonRegion } from "./Skeleton.tsx";
import styles from "./HomeDock.module.css";

export function DockBalanceSkeleton({ inButton = false }: { inButton?: boolean }) {
  return <SkeletonRegion inline label="Loading available balances" className={inButton ? styles.balanceSlots : styles.cash}>
    <SkeletonBox className={clsx(styles.balancePlaceholder, styles.available)} />
    <SkeletonBox className={styles.balancePlaceholder} />
    <SkeletonBox className={styles.balancePlaceholder} />
  </SkeletonRegion>;
}

export function DockPriceSkeleton() {
  return <SkeletonRegion inline label="Loading SUI price" className={styles.quote}>
    <SkeletonBox className={styles.pricePlaceholder} />
  </SkeletonRegion>;
}

/** Reserve the same four slots in the streamed shell and while the account resolves. */
export function DockSkeleton() {
  return <>
    <div className={styles.market}><DockPriceSkeleton /></div>
    <DockBalanceSkeleton />
    <SkeletonBox className={styles.swapPlaceholder} />
    <SkeletonBox className={styles.presetPlaceholder} />
  </>;
}
