"use client";

import clsx from "clsx";
import { Suspense, useState, type ReactNode } from "react";
import { ClientOnly } from "#web/components/ui-libraries/use-hydrated.tsx";
import { SkeletonBox, SkeletonRegion } from "../../Skeleton.tsx";
import styles from "./bonding-coin.module.css";
import pending from "./CoinLoading.module.css";

/** Reserve the market and execution columns without a quote, account or action. */
export function CoinLoading({ phoneHistory = true }: Readonly<{ phoneHistory?: boolean }>) {
  // `data-coin-page` gives the shell the coin terminal's full-width columns from the first paint, so the page does not
  // jump sideways when the screen replaces this skeleton.
  return (
    <div className={styles.page} data-coin-page="">
      <SkeletonRegion label="Opening coin">
        <div className={styles.layout}>
          <div className={styles.market}>
            <div className={styles.marketChart}>
              <div className={styles.terminalHeader}>
                {phoneHistory && <div data-recent-coins="tabs" className={pending.history}><SkeletonBox /></div>}
                <SkeletonBox className={pending.logo} round />
                <SkeletonBox className={pending.name} />
                <SkeletonBox className={pending.metadata} />
                <SkeletonBox className={pending.price} />
              </div>
              <SkeletonBox className={pending.chart} />
            </div>
            <SkeletonBox className={pending.activity} />
          </div>
          <div className={styles.aside}>
            <div className={styles.pinZone}><div className={styles.card}><TradeLoading /></div></div>
          </div>
        </div>
      </SkeletonRegion>
    </div>
  );
}

/** Hold the trade ticket's height while its code and quote load, so the cards under it stay put. */
export function TradeLoading() {
  return <SkeletonRegion label="Loading trading" className={pending.ticket}>
    <SkeletonBox className={pending.direction} />
    <SkeletonBox className={pending.direction} />
    <SkeletonBox className={pending.orderType} />
    <SkeletonBox className={pending.pay} />
    <SkeletonBox className={pending.receive} />
    <SkeletonBox className={pending.submit} />
  </SkeletonRegion>;
}

// The responsive portal takes over on hydration. Show one fallback until its interactive ticket is ready.
export function TradeBoundary({ children, fallback }: Readonly<{ children: ReactNode; fallback?: ReactNode }>) {
  const placeholder = fallback === undefined ? <TradeLoading /> : fallback;
  return <ClientOnly fallback={placeholder}><Suspense fallback={placeholder}>{children}</Suspense></ClientOnly>;
}

export function TradeDockLoading({ checks }: Readonly<{ checks: boolean }>) {
  return <div className={clsx(styles.tradeDock, pending.phoneDock)} data-trade-placeholder="" aria-hidden="true">
    {checks && <span className={styles.dockVerdict} />}
    <SkeletonBox className={pending.action} />
    <SkeletonBox className={pending.action} />
  </div>;
}

/** Hold the Checks card's place while its first read is on its way. */
export function ChecksLoading() {
  return <section className={clsx(styles.card, styles.checks)} data-coin-surface="" aria-labelledby="coin-checks">
    <h2 className={styles.riskTitle} id="coin-checks">Risk</h2>
    <SkeletonRegion label="Loading checks"><SkeletonBox className={pending.checks} /></SkeletonRegion>
  </section>;
}

// A direct visit streams the skeleton. A transition from Home waits for the client
// bundle too. Keep the initial boundary on refresh so the loaded pages stay mounted.
export function CoinScreenBoundary({ fallback, children }: Readonly<{ fallback: ReactNode; children: ReactNode }>) {
  const [initialFallback] = useState(fallback);
  return initialFallback ? <Suspense fallback={initialFallback}>{children}</Suspense> : children;
}
