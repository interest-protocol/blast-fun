import clsx from "clsx";
import type { ReactNode } from "react";

import { LiveRollText } from "../../kit/LiveRollText.tsx";
import { LockIcon } from "../../Icons.tsx";
import type { SaleRaise } from "./sale-raise.ts";
import styles from "./PresaleTag.module.css";

/**
 * The row's "Presale" pill after the ticker, beside HOT: neutral, the same 18 px line as HOT so a
 * tagged row keeps the height and alignment of its neighbours. Hidden from assistive tech: the
 * row's label says "presale" itself, or "allowlist presale" where a lock stands in the pill.
 */
export function PresaleTag({ allowlisted }: Readonly<{ allowlisted?: boolean }>) {
  return <span aria-hidden="true" className={styles.tag}>Presale{allowlisted ? <LockIcon size={12} strokeWidth={2.4} /> : null}</span>;
}

/**
 * The start of a presale row's second line: the Presale pill, then its fill. It sits on the meta
 * line, not beside the ticker, so a narrow lane never cuts the ticker to make room for it.
 */
export function PresaleLead({ allowlisted, children }: Readonly<{ allowlisted?: boolean; children?: ReactNode }>) {
  return <span className={styles.lead}><PresaleTag allowlisted={allowlisted} />{children}</span>;
}

/**
 * The row's figures for a presale, in the market cap's place: the amount raised on top, its target
 * under it where the change sits, so the column stays aligned with the curves around it. A sale has
 * no price until its pool opens, so it has no market cap or move to show.
 */
export function SaleRaiseFigures({ presale, className, id }: Readonly<{ presale: SaleRaise; className?: string; id?: string }>) {
  return (
    <span className={clsx("num lr-end", className)} id={id}>
      <span aria-hidden="true" className="lr-mc"><LiveRollText text={presale.raised} /></span>
      <span aria-hidden="true" className={styles.of}>of {presale.target}</span>
    </span>
  );
}
