"use client";

import { LinkWalletMenuItem } from "./LinkWalletMenuItem.tsx";
import { WalletMenuFrame } from "./WalletMenuFrame.tsx";

/** The wallets menu with Link pending; the menu takes its action as a render function. */
export function LinkWalletPendingExample() {
  return <WalletMenuFrame state="x-only" action={walletStyles => <LinkWalletMenuItem home={walletStyles} pending onLink={() => undefined} />} />;
}
