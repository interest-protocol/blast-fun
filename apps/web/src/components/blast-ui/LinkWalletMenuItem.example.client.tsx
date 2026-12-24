"use client";

import type { ReactNode } from "react";

import { PhoneProfileMenu } from "./blocks/home/phone/PhoneProfileMenu.tsx";
import { KitButton } from "./kit/KitButton.tsx";
import { KitMenu, KitMenuPopup, KitMenuTrigger } from "./kit/KitPopover.tsx";
import styles from "./LinkWalletMenuItem.example.module.css";
import { usePhoneLayout } from "./use-shell-prefs.ts";
import { WalletMenuFrame } from "./WalletMenuFrame.example.client.tsx";

/** The wallet rows where a trader meets them: in the account menu on a desktop, in the profile sheet on a phone. */
export function WalletRowsExample({ children }: Readonly<{ children: ReactNode }>) {
  if (usePhoneLayout()) return <PhoneProfileMenu open profileHref="/profile/kaimoreno" wallets={children} />;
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
