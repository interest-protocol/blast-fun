"use client";

import { BurnIcon } from "../../Icons.tsx";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "../../kit/KitPopover.tsx";
import { TagButton } from "../../kit/Tag.tsx";

/** What the sell burn note says: the rule, then what it has burned so far when the page knows. */
export function sellBurnNote({ rate, symbol, burned }: Readonly<{ rate: string; symbol: string; burned: string | null }>): string {
  const rule = `Each sell on the bonding curve burns ${rate} of the $${symbol} sold, until graduation.`;
  return burned === null ? rule : `${rule} ${burned} burned by sells so far.`;
}

/**
 * A curve coin's sell burn beside its ticker: a neutral tag with an outline flame (the pink HOT
 * pill means trading fast, not this), whose press opens the rule and the amount burned so far.
 * `burned` is that amount with its ticker, or null while the supply is unknown.
 */
export function SellBurnTag({ rate, symbol, burned }: Readonly<{ rate: string; symbol: string; burned: string | null }>) {
  return (
    <KitPopover>
      <KitPopoverTrigger render={<TagButton />}><BurnIcon />{rate} sell burn</KitPopoverTrigger>
      <KitPopoverNote side="bottom" align="start">{sellBurnNote({ rate, symbol, burned })}</KitPopoverNote>
    </KitPopover>
  );
}
