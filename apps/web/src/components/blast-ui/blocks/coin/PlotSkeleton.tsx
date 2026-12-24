import clsx from "clsx";

import { SkeletonBox } from "../../Skeleton.tsx";
import styles from "./PlotSkeleton.module.css";

/** The price grid and axes, with no line that could read as a trade. The caller's class sets the plot's height. */
export function PlotSkeleton({ className, panes }: Readonly<{ className?: string; panes?: number }>) {
  return <div aria-hidden="true" data-chart-skeleton="" className={clsx(className, styles.plotSkeleton)} data-indicator-panes={panes || undefined}>
    <div className={styles.readoutSkeleton}>
      <SkeletonBox /><SkeletonBox /><SkeletonBox /><SkeletonBox />
    </div>
    <div className={styles.priceSkeleton}>
      <SkeletonBox /><SkeletonBox /><SkeletonBox /><SkeletonBox /><SkeletonBox />
    </div>
    <div className={styles.timeSkeleton}>
      <SkeletonBox /><SkeletonBox /><SkeletonBox /><SkeletonBox />
    </div>
  </div>;
}
