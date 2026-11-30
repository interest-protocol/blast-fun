import type { ReactNode } from "react";

import { groupDigits } from "@blast/core/lib/exact-amount.ts";

import { DisclosureSummary } from "#web/components/blast-ui/Button.tsx";
import { SkeletonRegion, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";

import { BridgeLogo } from "./BridgeLogo.tsx";
import styles from "./bridge.module.css";

type Asset = Readonly<{ logo: string | null; symbol: string }>;
export type QuoteAmount = Readonly<{ amount: string; asset: Asset }>;

export type BridgeQuoteDetails = Readonly<{
  send: QuoteAmount;
  receive: QuoteAmount & { chain: string; estimate: boolean };
  slippageBps?: number;
  sourceSlippageBps?: number;
  refund?: Readonly<{ asset: Asset; amount?: string; label?: string; minimum?: true; afterFees?: true }>;
}>;

export function BridgeQuoteSummary({ quote, notice, refreshing }: Readonly<{
  quote: BridgeQuoteDetails;
  notice?: ReactNode;
  refreshing?: boolean;
}>) {
  const { send, receive, refund, slippageBps, sourceSlippageBps } = quote;
  return (
    <div className={styles.quoteSummary} data-refreshing={refreshing || undefined}>
      {notice ? <p className={styles.sendNote} role="status">{notice}</p> : null}
      <div className={styles.quoteTerms} role="status">
        <div className={styles.quoteRoute}>
          <div>
            <div className={styles.quoteLabel}>You send</div>
            <AmountLine {...send} />
          </div>
          <span aria-hidden="true" className={styles.quoteArrow}>→</span>
          <div>
            <div className={styles.quoteLabel}>{receive.estimate ? "Estimated after fees" : "Minimum received after slippage"}</div>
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
              <dd>Auto ({slippageBps / 100}%)</dd>
            </> : null}
          </dl>
        </details>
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
        <div><SkeletonText>Minimum received after slippage</SkeletonText><div className={styles.quoteAmount}><SkeletonText>0.0000</SkeletonText></div></div>
      </div>
    </SkeletonRegion>
  );
}

export function AmountLine({ amount, asset, minimum }: Readonly<{ amount?: string; asset: Asset; minimum?: true }>) {
  return (
    <div className={styles.quoteAmount}>
      <BridgeLogo size={16} src={asset.logo} />
      <span>{amount === undefined ? asset.symbol : `${minimum ? "At least " : ""}${groupDigits(amount)} ${asset.symbol}`}</span>
    </div>
  );
}
