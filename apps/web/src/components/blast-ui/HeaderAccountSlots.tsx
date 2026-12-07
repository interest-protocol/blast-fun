import { SkeletonBox } from "./Skeleton";
import styles from "./HeaderAccountSlots.module.css";

export function HeaderWalletSkeleton() {
  return <span aria-hidden="true" className={styles.wallet}><SkeletonBox className={styles.address} /></span>;
}

export function HeaderAvatarSkeleton() {
  return <SkeletonBox className={styles.avatar} round />;
}
