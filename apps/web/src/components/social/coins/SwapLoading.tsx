import clsx from "clsx";
import type { ReactNode } from "react";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { TransactionForm } from "#web/components/blast-ui/kit/TransactionForm.tsx";
import { quoteRows } from "#web/components/blast-ui/blocks/coin/quote-rows.tsx";
import { AmountPresets } from "#web/components/blast-ui/blocks/coin/AmountPresets.tsx";
import styles from "./coins.module.css";

/** One amount as the form draws it: the label and balance, the amount and its coin, the dollar value. */
function LoadingAmount({ label, presets }: Readonly<{ label: string; presets?: ReactNode }>) {
  return <div className={styles.amt}>
    <div className={styles.amtTop}><span className={styles.lbl}>{label}</span><SkeletonText>Balance 0.00</SkeletonText></div>
    <div className={clsx(styles.amtRow, styles.loadingAmount)}><span className={styles.loadingValue}><SkeletonText>0.00</SkeletonText></span><span className={styles.loadingChip}><SkeletonText>COIN ▾</SkeletonText></span></div>
    <div className={styles.amtFoot}><span><SkeletonText>≈ $0.00</SkeletonText></span>{presets}</div>
  </div>;
}

/**
 * The trading form before it loads (MA-8): the form's own amounts, slots and rows at their
 * final size, so nothing moves when it arrives, and the placeholders show only after
 * 300 ms. Assistive technology hears the operation's name; nothing reads it on screen.
 */
export function SwapLoading() {
  const nothing = { minimum: null, blastFee: null, network: null, rate: null, slippage: null, route: null };
  // Inside the Swap board's frame, as the form draws itself, so its amounts and presets take the form's sizes.
  return <div className={clsx(styles.screen, styles.swapDialog)}><div aria-busy="true" aria-label="Loading trading form" className={styles.swapLoading} role="status">
    <div aria-hidden="true" inert>
      <TransactionForm aria-label="Swap" waiting {...quoteRows({ facts: nothing })} action={{ verb: "Swap", waiting: true, onPress() {} }} inputs={<div className={styles.swapPair}>
        <LoadingAmount label="You pay" presets={<AmountPresets />} />
        <div className={styles.flipSlot}><span className={styles.swapFlip} /></div>
        <LoadingAmount label="You get" />
      </div>} />
    </div>
  </div></div>;
}
