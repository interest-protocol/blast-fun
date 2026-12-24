"use client";

import clsx from "clsx";

import { SkeletonBox, SkeletonRegion, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";

import { FlipButton } from "#web/components/blast-ui/kit/IconButton.tsx";

import { AmountPresets } from "#web/components/blast-ui/blocks/coin/AmountPresets.tsx";
import coinStyles from "../coins/coins.module.css";

import styles from "./bridge.module.css";

/** The card's own layout, so nothing moves when the chunk or the wallets arrive. */
export function BridgeLoading({ reverse }: Readonly<{ reverse: boolean }>) {
  return (
    <SkeletonRegion className={clsx(styles.form, styles.loadingWait)} label="Loading Bridge to Sui">
      <div className={styles.body}>
        <div aria-hidden="true" className={styles.panels} inert>
          <div className={coinStyles.amt}>
            <div className={styles.sourceRow}><SkeletonBox className={styles.chainsLoading} /></div>
            <div className={clsx(coinStyles.amtRow, styles.amountLoading)}><b className={coinStyles.amtVal}><SkeletonText>0</SkeletonText></b></div>
            <div className={coinStyles.amtFoot}><SkeletonText>Balance 0.0000</SkeletonText></div>
            <div className={styles.amountPresets}><AmountPresets /></div>
          </div>
          {reverse ? <FlipButton label="Switch direction" off onFlip={() => undefined} /> : null}
          <div className={coinStyles.amt}>
            <div className={coinStyles.amtTop}><span><SkeletonText>Estimated on Sui</SkeletonText></span></div>
            <div className={coinStyles.amtRow}><b className={coinStyles.amtVal}><SkeletonText>0</SkeletonText></b></div>
            <div className={clsx(coinStyles.amtFoot, styles.recipient)}><SkeletonText>Your Blast wallet</SkeletonText></div>
            <div className={styles.facts} data-empty="true" />
          </div>
        </div>
        <div className={styles.messageSlot} />
        <div className={styles.footer}><p className={styles.powered}>Powered by Mayan</p></div>
      </div>
      <SkeletonBox className={styles.actionLoading} />
    </SkeletonRegion>
  );
}
