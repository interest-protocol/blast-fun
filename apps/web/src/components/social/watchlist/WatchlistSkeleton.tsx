import fadeCard from "#web/components/blast-ui/FadeCard.module.css";
import clsx from "clsx";

import { SkeletonBox, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import styles from "#web/components/blast-ui/blocks/profile/Profile.module.css";
import { NextIcon } from "#web/components/blast-ui/Icons.tsx";

export function WatchlistRowsSkeleton() {
  return [0, 1, 2].map((key) => (
    <div aria-hidden="true" className={styles.lrow} key={key}>
      <SkeletonBox className={styles.mark} />
      <span className={styles.t}>
        <b>
          <SkeletonText>Presale name</SkeletonText>
        </b>
        <span>
          <SkeletonText>Presale status</SkeletonText>
        </span>
      </span>
      <NextIcon className={styles.chev} />
    </div>
  ));
}

export function PortfolioRailLoading() {
  return (
    <div
      aria-busy="true"
      role="status" aria-label="Loading followed coins"
      className={clsx("card", fadeCard.surface, styles.listCard)}
      data-route-loading="rail"
    >
      <h3 className={styles.lcH}>
        <span>Following</span>
      </h3>
      <WatchlistRowsSkeleton />
    </div>
  );
}
