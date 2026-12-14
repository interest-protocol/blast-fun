import { SkeletonBox, SkeletonRegion } from "../../Skeleton.tsx";
import styles from "./bonding-coin.module.css";
import pending from "./CoinLoading.module.css";

/** Reserve the market and execution columns without a quote, account or action. */
export function CoinLoading() {
  return (
    <SkeletonRegion className={styles.page} label="Opening coin">
      <div className={styles.layout}>
        <div className={styles.market}>
          <div className={pending.identity}>
            <SkeletonBox className={pending.logo} round />
            <SkeletonBox className={pending.name} />
          </div>
          <SkeletonBox className={pending.chart} />
          <SkeletonBox className={pending.activity} />
        </div>
        <div className={styles.aside}>
          <SkeletonBox className={pending.trade} />
        </div>
      </div>
    </SkeletonRegion>
  );
}
