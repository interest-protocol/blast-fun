"use client";

import clsx from "clsx";
import styles from "./AppShell.module.css";
import { BlastMenuItem, BlastMenuSeparator } from "./BlastMenu.tsx";
import { PlusIcon } from "./Icons.tsx";
import { kitSlots } from "./kit/board-slots.ts";

export function LinkWalletMenuItem({ home, inline, pending, onLink }: Readonly<{
  home?: Readonly<{ action?: string; actionRule?: string }>;
  inline?: boolean;
  pending: boolean;
  onLink: () => void;
}>) {
  const divider = home && <BlastMenuSeparator className={home.actionRule} />;
  return (
    <>
      {!inline && divider}
      <BlastMenuItem className={home ? clsx(kitSlots.menuItem, home.action) : clsx(styles.mitem, styles.accountChoice)}
        closeOnClick={false} disabled={pending} onClick={onLink}>
        {home && <PlusIcon />} Link a Sui wallet
      </BlastMenuItem>
      {inline && divider}
    </>
  );
}
