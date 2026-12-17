import clsx from "clsx";

import type { SaleRaise } from "./sale-raise.ts";
import styles from "./PresaleTag.module.css";

/**
 * The row's "Presale" pill after the ticker, beside HOT: neutral, the same 18 px line as HOT so a
 * tagged row keeps the height and alignment of its neighbours. Hidden from assistive tech: the
 * row's label says "presale" itself.
 */
export function PresaleTag() {
  return <span aria-hidden="true" className={styles.tag}>Presale</span>;
}

/**
 * The row's figures for a presale, in the market cap's place: the amount raised on top, its target
 * under it where the change sits, so the column stays aligned with the curves around it. A sale has
 * no price until its pool opens, so it has no market cap or move to show.
 */
export function SaleRaiseFigures({ presale, className, id }: Readonly<{ presale: SaleRaise; className?: string; id?: string }>) {
  return (
    <span className={clsx("num lr-end", className)} id={id}>
      <span aria-hidden="true" className="lr-mc">{presale.raised}</span>
      <span aria-hidden="true" className={styles.of}>of {presale.target}</span>
    </span>
  );
}
