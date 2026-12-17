import clsx from "clsx";

import styles from "./PresaleTag.module.css";

/**
 * A presale raising now, as a Home row shows it: what it raised and its target, compact in the
 * raise coin ("$7.3K" of "$10K", "1.2K SUI"), and its backers. A presale is a normal lane row
 * (Jose, 2026-12-17): it moves New → Bonding by its fill like a curve, and its one action is commit.
 */
export type SaleRaise = Readonly<{ raised: string; target: string; backers: number }>;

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

/** What a presale row says to assistive tech after its name: "presale, 42% raised, $4.2K of $10K, 12 backers". */
export function saleRaiseWords(presale: SaleRaise, progress: number | null): readonly string[] {
  return [
    "presale",
    ...(progress === null ? [] : [`${Math.floor(progress)}% raised`]),
    `${presale.raised} of ${presale.target}`,
    `${presale.backers} ${presale.backers === 1 ? "backer" : "backers"}`,
  ];
}
