"use client";

import type { ReactNode } from "react";

import { KitButton } from "./kit/KitButton.tsx";
import { KitMenu, KitMenuPopup, KitMenuTrigger } from "./kit/KitPopover.tsx";
import styles from "./LinkWalletMenuItem.example.module.css";
import { WalletMenuFrame } from "./WalletMenuFrame.example.client.tsx";

/** An open kit menu around the wallet rows, as the account menu holds them. */
export function WalletRowsExample({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <div className={styles.frame}>
      <KitMenu defaultOpen>
        <KitMenuTrigger render={<KitButton>Wallets</KitButton>} />
        <KitMenuPopup aria-label="Wallets" className={styles.menu}>{children}</KitMenuPopup>
      </KitMenu>
    </div>
  );
}

export function LinkWalletPendingExample() {
  return <WalletRowsExample><WalletMenuFrame state="x-only" linking /></WalletRowsExample>;
}
