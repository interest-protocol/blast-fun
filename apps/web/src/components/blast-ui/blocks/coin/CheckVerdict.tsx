"use client";

import clsx from "clsx";

import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "../../kit/KitPopover.tsx";
import type { RiskState } from "./coin-risk-card.ts";
import styles from "./bonding-coin.module.css";

/**
 * The Checks verdict as one word beside Buy, in the Checks card's own badge (`.verdict`), so the
 * word and its colour mean the same in both places. A tap, hover or focus names the checks it is
 * drawn from; the figures stay in the card.
 */
export function CheckVerdict({ state, word, spoken }: Readonly<{ state: RiskState; word: string; spoken: string }>) {
  const said = `Checks: ${spoken}`;
  return <KitPopover>
    <KitPopoverTrigger className={clsx(styles.verdict, styles.dockVerdict)} data-state={state} data-check-verdict="" openOnHover aria-label={said}>
      {word}
    </KitPopoverTrigger>
    <KitPopoverNote side="top" align="start">{said}</KitPopoverNote>
  </KitPopover>;
}
