"use client";

import clsx from "clsx";
import { NO_VALUE } from "@blast/core/web/format.ts";

import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "../../kit/KitPopover.tsx";
import type { RiskState } from "./coin-risk-card.ts";
import styles from "./bonding-coin.module.css";

export type CheckVerdictView = Readonly<{ state: RiskState; word: string; spoken: string }>;

/**
 * The Checks verdict as one word beside Buy, in the Checks card's own badge (`.verdict`), so the
 * word and its colour mean the same in both places. A tap, hover or focus names the checks it is
 * drawn from; the figures stay in the card. With no verdict yet the slot keeps its size and shows
 * the muted dash, so Buy and Sell never move when the word arrives.
 */
export function CheckVerdict({ verdict }: Readonly<{ verdict: CheckVerdictView | null }>) {
  if (!verdict) return <span className={clsx(styles.verdict, styles.dockVerdict)} data-state="none" data-check-verdict="" aria-hidden="true">{NO_VALUE}</span>;
  const said = `Checks: ${verdict.spoken}`;
  return <KitPopover>
    <KitPopoverTrigger className={clsx(styles.verdict, styles.dockVerdict)} data-state={verdict.state} data-check-verdict="" openOnHover aria-label={said}>
      {verdict.word}
    </KitPopoverTrigger>
    <KitPopoverNote side="top" align="start">{said}</KitPopoverNote>
  </KitPopover>;
}
