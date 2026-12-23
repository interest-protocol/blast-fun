"use client";

import clsx from "clsx";
import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";

import { AmountPresets } from "#web/components/blast-ui/blocks/coin/AmountPresets.tsx";
import { DisclosureButton, DisclosureSummary } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { FieldBoxInput } from "#web/components/blast-ui/kit/Field.tsx";
import { MainAction } from "#web/components/blast-ui/kit/MainAction.tsx";
import { SkeletonLine } from "#web/components/blast-ui/Skeleton.tsx";

import { CoinIdentity } from "../coins/CoinIdentity.tsx";
import { useSocialViewer } from "../SignInGate.tsx";
import type { WalletCoinView } from "../coins/coin-model.ts";
import { routedPayment, saleQuoteCoin } from "./commit-payment.ts";
import { paymentStatusMessage } from "./payment-status.ts";
import styles from "./commit.module.css";

/*
 * The parts of the presale form that need no read of the sale. The form (`CommitPanel`) and the wait before it
 * (`CommitFormLoading`) both draw them, so the form is as tall while it loads as it is once it is ready.
 */

const NOT_YET = "—";

/** The line under the presale form's main button. */
export function CommitLock() {
  return <p className={styles.commitTerms}>Locked until close. Unallocated payment refunded; full refund if the target is missed.</p>;
}

/** What the amount would buy, and the terms it goes in on. Without an amount every figure waits for one. */
export function CommitEstimate({ purchase, tokens = null, allocation = null }: Readonly<{ purchase: boolean; tokens?: string | null; allocation?: string | null }>) {
  return <div className={purchase ? styles.allocation : undefined}>
    {purchase ? <div className={styles.allocationHeading} aria-live="polite">
      <span>Estimated allocation</span>
      <b className={styles.estimate}>{tokens ?? NOT_YET}</b>
      <small>{allocation === null ? "Enter an amount to see your estimate" : "If the presale closed now"}</small>
    </div> : null}
    <dl className={styles.terms}>
      {!purchase ? <div><dt>Estimated tokens <small>if closed now</small></dt><dd className={styles.num}>{tokens ?? NOT_YET}</dd></div> : null}
      <div><dt>{purchase ? "Payment allocated" : "Allocation"}</dt><dd>{allocation ?? NOT_YET}</dd></div>
      <div><dt>Tokens unlock</dt><dd>At launch, no lockup</dd></div>
    </dl>
  </div>;
}

/** The swap a payment in another coin goes through. It opens under the terms, once there is a quote to show. */
export function RouteDetails({ rows = [] }: Readonly<{ rows?: readonly (readonly string[])[] }>) {
  return <details className={styles.disclosure}>
    <DisclosureSummary>Swap route, fees and minimum</DisclosureSummary>
    {rows.length > 0
      ? <dl className={styles.terms}>{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      : <p className={styles.context}>Shown here once your amount has a quote.</p>}
  </details>;
}

/** What opens under the terms: how a presale works (in the Buy sheet), and the thesis. */
export function CommitExtras({ purchase, presaleId, onDetails, thesisError = null, children }: Readonly<{
  purchase: boolean;
  presaleId: string;
  onDetails?: () => void;
  /** What holds the button back in the thesis: it opens to show it. */
  thesisError?: string | null;
  children?: ReactNode;
}>) {
  const disclosure = useRef<HTMLDetailsElement>(null);
  useEffect(() => { if (thesisError && disclosure.current) disclosure.current.open = true; }, [thesisError]);
  return <>
    {purchase ? <>
      <details className={styles.disclosure}>
        <DisclosureSummary>How this presale works</DisclosureSummary>
        <p className={styles.context}>Allocation is set at close. Unused payment is refunded; a full refund is available if the target is missed. Claim tokens at launch, with no lockup.</p>
      </details>
      <Link className={styles.detailsLink} href={`/presale/${presaleId}`} onClick={onDetails} prefetch={false}>Presale details <span aria-hidden="true">→</span></Link>
    </> : null}
    <details className={clsx(styles.disclosure, styles.optional)} ref={disclosure}>
      <DisclosureSummary>Add a thesis <span>Optional</span></DisclosureSummary>
      {children}
    </details>
  </>;
}

/** The form while the sale is read: the same rows in the same places, off, with its button saying what it waits for. */
export function CommitFormLoading({ presaleId, quoteCoin = "COIN", quoteType, payCoin, purchase = false }: Readonly<{
  presaleId: string;
  quoteCoin?: string;
  quoteType?: string;
  /** The coin the form will open on; by default the sale's own. */
  payCoin?: WalletCoinView;
  purchase?: boolean;
}>) {
  const { signedIn, sessionPending } = useSocialViewer();
  const member = signedIn || sessionPending;
  const sale = { quoteCoin, quoteType };
  const coin = payCoin ?? saleQuoteCoin(sale);
  const routed = routedPayment(sale, coin);
  const footer = <>
    <MainAction onPress={() => undefined} verb={purchase ? "Buy allocation" : "Blast"} waiting="Loading presale terms" />
    <CommitLock />
  </>;
  return <div className={clsx(styles.panel, purchase && styles.purchase)}>
    <div aria-hidden="true" className={purchase ? styles.purchaseBody : styles.panel} inert>
      <div className={styles.amt}>
        <div className={styles.amtTop}>
          <span>You pay</span>
          {member ? <span><SkeletonLine label="Loading balance" status={false} /></span> : null}
        </div>
        <div className={styles.amtRow}>
          <FieldBoxInput className={styles.amtInput} line placeholder="0" readOnly value="" />
          <DisclosureButton className={purchase ? styles.currencyChoice : styles.paymentCoin}><CoinIdentity coin={coin} showName={false} /></DisclosureButton>
        </div>
        <div className={styles.amtFoot}><span data-routed={routed || undefined} /><AmountPresets disabled /></div>
      </div>
      {routed ? <p className={styles.note}>{paymentStatusMessage("idle", coin.symbol, quoteCoin)}</p> : null}
      <CommitEstimate purchase={purchase} />
      {routed ? <RouteDetails /> : null}
      <CommitExtras presaleId={presaleId} purchase={purchase} />
    </div>
    {purchase ? <div className={styles.purchaseFooter}>{footer}</div> : footer}
  </div>;
}
