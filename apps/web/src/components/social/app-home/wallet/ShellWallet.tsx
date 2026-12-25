"use client";

import { useState } from "react";

import { useOnPhone } from "../use-home-board.ts";
import { WalletHost } from "./WalletHost.tsx";
import { useWalletSheetOpen } from "./wallet-store.ts";

/** The desktop wallet outside Home, there from its first opening on. The phone's comes with its header (`ShellPhone`). */
export function ShellWallet() {
  const phone = useOnPhone();
  const open = useWalletSheetOpen();
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  return opened && phone === false ? <WalletHost frame="desktop" /> : null;
}
