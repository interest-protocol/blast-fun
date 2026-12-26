import clsx from "clsx";
import type { ReactNode } from "react";

import { groupDigits } from "@blast/core/lib/exact-amount.ts";

import { DisclosureSummary } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { SkeletonRegion, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";

import { BridgeLogo } from "./BridgeLogo.tsx";
import styles from "./bridge.module.css";

type Asset = Readonly<{ logo: string | null; symbol: string }>;
export type QuoteAmount = Readonly<{ amount: string; asset: Asset }>;

export type BridgeQuoteDetails = Readonly<{
  receive: QuoteAmount & { estimate: boolean };
  slippageBps?: number;
  sourceSlippageBps?: number;
  refund?: Readonly<{ asset: Asset; amount?: string; label?: string; minimum?: true; afterFees?: true }>;
}>;

export function BridgeQuoteSummary({ quote, notice, refreshing }: Readonly<{
  quote: BridgeQuoteDetails;
  notice?: ReactNode;
  refreshing?: boolean;
}>) {
  const { receive, refund, slippageBps, sourceSlippageBps } = quote;
  return (
    <div className={styles.quoteSummary} data-refreshing={refreshing || undefined}>
      {notice ? <p className={styles.sendNote} role="status">{notice}</p> : null}
      <div aria-label="Quote terms" className={styles.quoteTerms} role="status">
        <dl className={styles.quoteFacts}>
          <div className={styles.receiptFact}>
            <dt>{bridgeReceiptLabel(receive.estimate)}</dt>
            <dd><AmountLine {...receive} /></dd>
          </div>
        </dl>
        {refund ? (
          <div className={styles.quoteRefund}>
            <div>
              <div className={styles.refundTitle}>Refund if transfer fails</div>
              {refund.afterFees ? <div className={styles.quoteLabel}>After fees</div> : null}
            </div>
            <div>
              {refund.label ? <div className={styles.quoteLabel}>{refund.label}</div> : null}
              <AmountLine amount={refund.amount} asset={refund.asset} minimum={refund.minimum} />
            </div>
          </div>
        ) : null}
      </div>
      {slippageBps !== undefined || sourceSlippageBps !== undefined ? (
        <details className={styles.quoteDetails}>
          <DisclosureSummary>Quote details</DisclosureSummary>
          <dl className={styles.slippage}>
            {sourceSlippageBps !== undefined ? <>
              <dt>SUI to USDC slippage</dt>
              <dd>{sourceSlippageBps / 100}%</dd>
            </> : null}
            {slippageBps !== undefined ? <>
              <dt>Mayan slippage</dt>
              <dd>{slippageBps / 100}%</dd>
            </> : null}
          </dl>
        </details>
      ) : null}
    </div>
  );
}

export function bridgeReceiptLabel(estimate: boolean) {
  return estimate ? "Estimated after fees" : "Minimum received";
}

export function BridgeQuoteLoading() {
  return (
    <SkeletonRegion className={clsx(styles.quoteSummary, styles.loadingWait)} label="Getting rate">
      <dl aria-hidden="true" className={styles.quoteFacts}>
        <div className={styles.receiptFact}>
          <dt><SkeletonText>Minimum received</SkeletonText></dt>
          <dd><SkeletonText>0.0000</SkeletonText></dd>
        </div>
      </dl>
    </SkeletonRegion>
  );
}

export function AmountLine({ amount, asset, minimum }: Readonly<{ amount?: string; asset: Asset; minimum?: true }>) {
  return (
    <div className={styles.quoteAmount}>
      <BridgeLogo size={16} src={asset.logo} />
      <span>{amount === undefined ? asset.symbol : <>{minimum ? "At least " : ""}{groupDigits(amount)}{" "}<span className={styles.amountTicker}>{asset.symbol}</span></>}</span>
    </div>
  );
}
