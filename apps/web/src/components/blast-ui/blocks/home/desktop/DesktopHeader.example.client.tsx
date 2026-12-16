"use client";

import { XLogo } from "../../../Icons.tsx";
import { WalletMenuFrame } from "../../../WalletMenuFrame.tsx";
import { DesktopAccountMenu, PendingWalletRow, WalletDisclosure } from "./DesktopHeader.tsx";

export type DesktopWalletExampleState = "paired" | "checking" | "collapsed" | "expanded";

export function DesktopWalletExample({ wallets }: Readonly<{ wallets: DesktopWalletExampleState }>) {
  const state = wallets === "paired" || wallets === "checking" ? wallets : "many";
  const wallet = state === "checking"
    ? { label: "0xce40…8888", description: "Slush", title: "0xce40…8888" }
    : { label: "0x7a3f…e147", description: "X", title: "0x7a3f…e147" };
  return (
    <DesktopAccountMenu wallet={wallet}>
      {() => (
        <WalletDisclosure count={state === "many" ? 4 : 2} defaultOpen={wallets === "expanded"} label="@kai_on_x" mark={<XLogo />}>
          {state === "checking" && <><PendingWalletRow /><WalletMenuFrame state="wallet-only" inline /></>}
          {state === "paired" && <WalletMenuFrame state="paired" inline />}
          {state === "many" && <WalletMenuFrame state="many" inline />}
        </WalletDisclosure>
      )}
    </DesktopAccountMenu>
  );
}
