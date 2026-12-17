"use client";

import { BurnIcon } from "../../Icons.tsx";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "../../kit/KitPopover.tsx";
import { TagButton } from "../../kit/Tag.tsx";
import styles from "./SellBurnTag.module.css";

/** What the sell burn note says: the rule, then what sells have set aside to burn when the page knows. */
export function sellBurnNote({ rate, symbol, burned }: Readonly<{ rate: string; symbol: string; burned: string | null }>): string {
  const rule = `Curve sells burn ${rate} of the $${symbol} sold, after fees.`;
  return burned === null ? rule : `${rule} ${burned} set aside so far, burned at graduation.`;
}

/**
 * A curve coin's sell burn beside its ticker: a neutral tag with an outline flame (the pink HOT
 * pill means trading fast, not this), whose press opens the rule and what sells have set aside.
 * `burned` is that amount with its ticker, or null while the supply is unknown. On phones the
 * tag keeps the flame and the rate, so a long coin name keeps its room; the words stay for
 * assistive tech.
 */
export function SellBurnTag({ rate, symbol, burned }: Readonly<{ rate: string; symbol: string; burned: string | null }>) {
  return (
    <KitPopover>
      <KitPopoverTrigger render={<TagButton />}><BurnIcon />{rate}<span className={styles.words}> sell burn</span></KitPopoverTrigger>
      <KitPopoverNote side="bottom" align="start">{sellBurnNote({ rate, symbol, burned })}</KitPopoverNote>
    </KitPopover>
  );
}
