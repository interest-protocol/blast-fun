"use client";

import { Suspense, useState, type ReactNode } from "react";
import { SkeletonBox, SkeletonRegion } from "../../Skeleton.tsx";
import styles from "./bonding-coin.module.css";
import pending from "./CoinLoading.module.css";

/** Reserve the market and execution columns without a quote, account or action. */
export function CoinLoading() {
  // `data-coin-page` gives the shell the coin terminal's full-width columns from the first paint, so the page does not
  // jump sideways when the screen replaces this skeleton.
  return (
    <div className={styles.page} data-coin-page="">
      <SkeletonRegion label="Opening coin">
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
    </div>
  );
}

// A direct visit streams the skeleton. A transition from Home waits for the client
// bundle too. Keep the initial boundary on refresh so the loaded pages stay mounted.
export function CoinScreenBoundary({ fallback, children }: Readonly<{ fallback: ReactNode; children: ReactNode }>) {
  const [initialFallback] = useState(fallback);
  return initialFallback ? <Suspense fallback={initialFallback}>{children}</Suspense> : children;
}
