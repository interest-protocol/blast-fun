import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import clsx from "clsx";
import type { ReactNode } from "react";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { SELL_PRESETS } from "../trade/trade-ticket.ts";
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
  // Inside the Swap board's frame, as the form draws itself, so its amounts, presets and slot take the form's sizes.
  return <div className={clsx(styles.screen, styles.swapDialog)}><div aria-busy="true" aria-label="Loading trading form" className={clsx(styles.tradeBody, styles.swapLoading)} role="status">
    <div aria-hidden="true" className={styles.swapPair}>
      <LoadingAmount label="You pay" presets={<div className={styles.presets}>{SELL_PRESETS.map(([, label]) => <ButtonBase className={styles.preset} disabled key={label}>{label}</ButtonBase>)}</div>} />
      <div className={styles.flipSlot}><span className={styles.swapFlip} /></div>
      <LoadingAmount label="You get" />
    </div>
    <div aria-hidden="true" className={styles.validationSlot} />
    <div aria-hidden="true"><KitButton variant="primary" size="xl" block data-trade="" disabled><SkeletonText>Swap</SkeletonText></KitButton></div>
  </div></div>;
}
