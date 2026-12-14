import { SkeletonRegion, SkeletonText } from "../../Skeleton.tsx";
import styles from "#web/components/social/bonding/bonding-coin.module.css";

export function PoolFeeSkeleton() {
  return <SkeletonRegion label="Loading pool fee split" className={styles.feeSplit}>
    <SkeletonText>Current split after Blast’s fee</SkeletonText>
    <dl className={styles.facts} aria-hidden="true">
      <div><dt>Creator</dt><dd><SkeletonText>00.00%</SkeletonText></dd></div>
      <div><dt>Holder rewards</dt><dd><SkeletonText>00.00%</SkeletonText></dd></div>
    </dl>
  </SkeletonRegion>;
}
