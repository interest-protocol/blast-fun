"use client";

import clsx from "clsx";

import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "../../kit/KitPopover.tsx";
import type { RiskState } from "./coin-risk-card.ts";
import styles from "./bonding-coin.module.css";

export type CheckVerdictView = Readonly<{ state: RiskState; word: string; spoken: string; cause?: string | null }>;

/**
 * The Checks verdict as one word beside Buy, in the Checks card's own badge (`.verdict`), so the
 * word and its colour mean the same in both places. A tap, hover or focus names the checks it is
 * drawn from; the figures stay in the card. Under a Mixed or Risky word, the check that made it so
 * ("Top 10", "Dev +1"). With no verdict there is no chip: an empty box beside Buy read as a button
 * that did nothing, so Buy and Sell take the row until a word arrives.
 */
export function CheckVerdict({ verdict }: Readonly<{ verdict: CheckVerdictView | null }>) {
  if (!verdict) return null;
  const said = `Checks: ${verdict.spoken}`;
  return <KitPopover>
    <KitPopoverTrigger className={clsx(styles.verdict, styles.dockVerdict)} data-state={verdict.state} data-check-verdict="" openOnHover aria-label={said}>
      <span>{verdict.word}</span>
      {verdict.cause ? <span className={styles.dockCause}>{verdict.cause}</span> : null}
    </KitPopoverTrigger>
    <KitPopoverNote side="top" align="start">{said}</KitPopoverNote>
  </KitPopover>;
}
