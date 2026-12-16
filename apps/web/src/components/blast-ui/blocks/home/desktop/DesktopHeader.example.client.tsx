"use client";

import { XLogo } from "../../../Icons.tsx";
import { WalletMenuFrame } from "../../../WalletMenuFrame.tsx";
import { DesktopAccountMenu, WalletDisclosure } from "./DesktopHeader.tsx";

export function DesktopWalletExample({ wallets }: Readonly<{ wallets: "paired" | "collapsed" | "expanded" }>) {
  return (
    <DesktopAccountMenu wallet={{ label: "0x7a3f…e147", description: "X", title: "0x7a3f…e147" }}>
      {() => (
        <WalletDisclosure count={wallets === "paired" ? 2 : 4} defaultOpen={wallets === "expanded"} label="@kai_on_x" mark={<XLogo />}>
          {wallets === "paired" ? <WalletMenuFrame state="paired" inline /> : <WalletMenuFrame state="many" inline />}
        </WalletDisclosure>
      )}
    </DesktopAccountMenu>
  );
}
