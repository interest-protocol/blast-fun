import { SkeletonRows } from "../../kit/KitSkeleton.tsx";
import { SkeletonBox, SkeletonText } from "../../Skeleton.tsx";
import styles from "./WalletFills.module.css";

/** Once the cutoff arrives the real source picker stays usable while receipts load. */
export function ReceiptSkeleton({ label = "Loading trades", pendingSource = false }: Readonly<{
  label?: string;
  pendingSource?: boolean;
}>) {
  return <div className={styles.pendingReceipts}>
    {pendingSource && <div className={styles.filters}>
      <SkeletonBox className={styles.pendingSource} />
      <SkeletonBox className={styles.pendingCoin} />
    </div>}
    <div className={styles.head}>
      <SkeletonText>00 receipts · UTC</SkeletonText>
      <SkeletonText>Amount</SkeletonText>
    </div>
    <SkeletonRows label={label} count={5} />
  </div>;
}
