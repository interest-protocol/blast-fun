"use client";

import { XLogo } from "../../../Icons.tsx";
import { WalletMenuFrame } from "../../../WalletMenuFrame.tsx";
import { DesktopAccountMenu, WalletDisclosure } from "./DesktopHeader.tsx";

export function DesktopWalletExample({ expanded }: Readonly<{ expanded: boolean }>) {
  return (
    <DesktopAccountMenu wallet={{ label: "0x7a3f…e147", description: "X", title: "0x7a3f…e147" }}>
      {() => (
        <WalletDisclosure count={2} defaultOpen={expanded} label="@kai_on_x" mark={<XLogo />}>
          <WalletMenuFrame state="paired" inline />
        </WalletDisclosure>
      )}
    </DesktopAccountMenu>
  );
}
