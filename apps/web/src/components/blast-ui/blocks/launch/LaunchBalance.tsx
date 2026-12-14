"use client";

import type { ReactNode } from "react";
import { groupedExact } from "@blast/core/lib/exact-amount.ts";
import { WalletIcon } from "../../Icons.tsx";
import { KitPopover, KitPopoverPopup, KitPopoverTrigger } from "../../kit/KitPopover.tsx";
import { balanceLabel } from "./launch-balance.ts";
import styles from "./LaunchBalance.module.css";

type Props = Readonly<{ atoms: bigint; decimals: number; symbol: string; children: ReactNode; defaultOpen?: boolean }>;

/** The live balance comes from the Launch signer or portfolio cache. Opening it never fills the order. */
export function LaunchBalance({ atoms, decimals, symbol, children, defaultOpen }: Props) {
  const value = { n: atoms, scale: decimals };
  const exact = groupedExact(value, decimals) + " " + symbol;
  return (
    <KitPopover defaultOpen={defaultOpen}>
      <KitPopoverTrigger type="button" className={styles.balance} title="Wallet balance" aria-label={"Wallet balance " + exact}>
        <WalletIcon aria-hidden="true" />
        <span>{balanceLabel(value)} {children}</span>
      </KitPopoverTrigger>
      <KitPopoverPopup placement="below-start" aria-label="Wallet balance" className={styles.amount}>
        {exact}
      </KitPopoverPopup>
    </KitPopover>
  );
}
