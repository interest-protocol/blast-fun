"use client";

import { BurnIcon } from "../../Icons.tsx";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "../../kit/KitPopover.tsx";
import { IconButton } from "../../kit/IconButton.tsx";
import styles from "./SellBurnTag.module.css";
import { sellBurnNote } from "./sell-burn-note.ts";

/** Keep the rate and explanation available from the flame beside the ticker. */
export function SellBurnTag({ rate, symbol, burned }: Readonly<{ rate: string; symbol: string; burned: string | null }>) {
  return (
    <KitPopover>
      <KitPopoverTrigger render={<IconButton className={styles.flame} size="sm" aria-label={rate + " sell burn"}><BurnIcon /></IconButton>} />
      <KitPopoverNote side="bottom" align="start">{sellBurnNote({ rate, symbol, burned })}</KitPopoverNote>
    </KitPopover>
  );
}
