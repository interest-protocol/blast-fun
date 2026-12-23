"use client";

import clsx from "clsx";
import { BlastMenuItem, BlastMenuSeparator } from "./BlastMenu.tsx";
import { PlusIcon } from "./Icons.tsx";
import { kitSlots } from "./kit/board-slots.ts";

export function LinkWalletMenuItem({ classes, pending, onLink }: Readonly<{
  classes: Readonly<{ action?: string; actionRule?: string }>;
  pending: boolean;
  onLink: () => void;
}>) {
  return (
    <>
      <BlastMenuItem className={clsx(kitSlots.menuItem, classes.action)} closeOnClick={false} disabled={pending} onClick={onLink}>
        <PlusIcon /> Link a Sui wallet
      </BlastMenuItem>
      <BlastMenuSeparator className={classes.actionRule} />
    </>
  );
}
