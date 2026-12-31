"use client";

import clsx from "clsx";
import { Suspense, useState, type ReactNode } from "react";
import { ClientOnly } from "#web/components/ui-libraries/use-hydrated.tsx";
import { SkeletonBox, SkeletonRegion } from "../../Skeleton.tsx";
import { CoinFlowSkeleton } from "./CoinFlow.tsx";
import { CoinBack } from "./CoinScrollHeader.tsx";
import { HeaderFacts } from "./HeaderFacts.tsx";
import { PlotSkeleton } from "./PlotSkeleton.tsx";
import { WaitingFigure } from "./WaitingFigure.tsx";
import styles from "./bonding-coin.module.css";
import pending from "./CoinLoading.module.css";

/**
 * Reserve the market and execution columns without a quote, account or action. `identity` and `price` are the header a
 * pressed row already knows; without them it holds their places. `chart` may draw the plot in the place it is given. `cover` is for drawing it over another page. `listed`: the coin is not a Blast launch, so its page has the block of buys and sells only where the last one did.
 */
export function CoinLoading({ identity, price, chart, cover = false, listed = false }: Readonly<{ listed?: boolean; identity?: ReactNode; price?: ReactNode; chart?: (waiting: ReactNode) => ReactNode; cover?: boolean }>) {
  const plot = <PlotSkeleton className={pending.chart} />;
  // `data-coin-page` gives the shell the coin terminal's full-width columns from the first paint, so the page does not
  // jump sideways when the screen replaces this skeleton. Drawn over another page it leaves that page's columns alone.
  return (
    <div className={styles.page} data-coin-page={cover ? "opening" : ""} data-legacy-coin={listed ? "" : undefined}>
      <SkeletonRegion label="Opening coin">
        <div className={styles.layout}>
          <div className={styles.market}>
            <div className={styles.marketChart}>
              <div className={styles.terminalHeader} data-unit-shown={price ? "" : undefined}>
                <div data-recent-coins="" className={pending.history}><SkeletonBox /></div>
                <CoinBack />
                {identity ? <div className={styles.headerIdentity}>{identity}</div> : <>
                  <SkeletonBox className={pending.logo} round />
                  <SkeletonBox className={pending.name} />
                </>}
                <SkeletonBox className={pending.metadata} />
                <SkeletonBox className={pending.actions} />
                <div className={styles.headerPrice}>{price ?? <FiguresLoading />}</div>
              </div>
              <div className={styles.plotRow}>{chart ? chart(plot) : plot}</div>
            </div>
            <SkeletonBox className={pending.activity} />
          </div>
          <div className={styles.aside}>
            <div className={styles.pinZone}>
              <div className={styles.flowSlot}><CoinFlowSkeleton /></div>
              <div className={styles.card}><TradeLoading /></div>
              {identity && <ChecksLoading />}
            </div>
          </div>
        </div>
      </SkeletonRegion>
      {identity && <TradeDockLoading checks />}
    </div>
  );
}

/** The header's figures on their way, in their own places: the page's type sizes them, so the chart under them stays put. */
function FiguresLoading() {
  const figure = <strong><WaitingFigure sample="00.0K" /></strong>;
  return <div className={styles.marketPrice} aria-hidden="true">
    <div className={styles.quote}><div className={styles.quoteLead}><span className={styles.quoteLabel} data-cap-label="" />{figure}</div></div>
    <span className={styles.capPrice}><span>Price </span>{figure}</span>
    <HeaderFacts waiting facts={["24h volume", "Liquidity", "Holders", "ATH", "Supply"].map((label) => ({ label, value: undefined }))} />
  </div>;
}

/** Hold the trade ticket's height while its code and quote load, so the cards under it stay put. */
export function TradeLoading() {
  return <SkeletonRegion label="Loading trading" className={pending.ticket}>
    <SkeletonBox className={pending.direction} />
    <SkeletonBox className={pending.direction} />
    <SkeletonBox className={pending.orderType} />
    <SkeletonBox className={pending.pay} />
    <SkeletonBox className={pending.receive} />
    <div className={pending.submit} data-trade-action=""><SkeletonBox className={pending.button} /></div>
  </SkeletonRegion>;
}

// The responsive portal takes over on hydration. Show one fallback until its interactive ticket is ready.
export function TradeBoundary({ children, fallback }: Readonly<{ children: ReactNode; fallback?: ReactNode }>) {
  const placeholder = fallback === undefined ? <TradeLoading /> : fallback;
  return <ClientOnly fallback={placeholder}><Suspense fallback={placeholder}>{children}</Suspense></ClientOnly>;
}

export function TradeDockLoading({ checks }: Readonly<{ checks: boolean }>) {
  return <div className={clsx(styles.tradeDock, pending.phoneDock)} data-trade-placeholder="" aria-hidden="true">
    <span className={styles.dockTable} />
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
