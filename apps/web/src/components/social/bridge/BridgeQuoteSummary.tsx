import type { ReactNode } from "react";

import { groupDigits } from "@blast/core/lib/exact-amount.ts";

import { SkeletonRegion, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";

import { BridgeLogo } from "./BridgeLogo.tsx";
import styles from "./bridge.module.css";

type Asset = Readonly<{ logo: string | null; symbol: string }>;
type QuoteAmount = Readonly<{ amount: string; asset: Asset }>;

export type BridgeQuoteDetails = Readonly<{
  send: QuoteAmount;
  receive: QuoteAmount & { chain: string; estimate: boolean };
  refund?: Readonly<{ asset: Asset; amount?: string; label?: string; minimum?: true; afterFees?: true }>;
}>;

export function BridgeQuoteSummary({ quote, notice, refreshing }: Readonly<{
  quote: BridgeQuoteDetails;
  notice?: ReactNode;
  refreshing?: boolean;
}>) {
  const { send, receive, refund } = quote;
  return (
    <div className={styles.quoteSummary} data-refreshing={refreshing || undefined} role="status">
      {notice ? <p className={styles.sendNote}>{notice}</p> : null}
      <div className={styles.quoteRoute}>
        <div>
          <div className={styles.quoteLabel}>You send</div>
          <AmountLine {...send} />
        </div>
        <span aria-hidden="true" className={styles.quoteArrow}>→</span>
        <div>
          <div className={styles.quoteLabel}>{receive.estimate ? "Estimated receive" : "Minimum receive"}</div>
          <AmountLine amount={receive.amount} asset={receive.asset} />
          <div className={styles.quoteLabel}>On {receive.chain}</div>
        </div>
      </div>
      {refund ? (
        <div className={styles.quoteRefund}>
          <div>
            <div className={styles.refundTitle}>Refund if the transfer fails</div>
            {refund.afterFees ? <div className={styles.quoteLabel}>After fees</div> : null}
          </div>
          <div>
            {refund.label ? <div className={styles.quoteLabel}>{refund.label}</div> : null}
            <AmountLine amount={refund.amount} asset={refund.asset} minimum={refund.minimum} />
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function BridgeQuoteLoading() {
  return (
    <SkeletonRegion className={`${styles.quoteSummary} ${styles.loadingWait}`} label="Getting rate">
      <div aria-hidden="true" className={styles.quoteRoute}>
        <div><SkeletonText>You send</SkeletonText><div className={styles.quoteAmount}><SkeletonText>0.0000</SkeletonText></div></div>
        <span className={styles.quoteArrow}>→</span>
        <div><SkeletonText>Receive</SkeletonText><div className={styles.quoteAmount}><SkeletonText>0.0000</SkeletonText></div></div>
      </div>
    </SkeletonRegion>
  );
}

function AmountLine({ amount, asset, minimum }: Readonly<{ amount?: string; asset: Asset; minimum?: true }>) {
  return (
    <div className={styles.quoteAmount}>
      <BridgeLogo size={16} src={asset.logo} />
      <span>{amount === undefined ? asset.symbol : `${minimum ? "At least " : ""}${groupDigits(amount)} ${asset.symbol}`}</span>
    </div>
  );
}
