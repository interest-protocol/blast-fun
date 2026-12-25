"use client";

import { useShellAction } from "#web/components/blast-ui/shell-actions.tsx";

import { useOnPhone } from "../use-home-board.ts";
import { WalletHost } from "./WalletHost.tsx";
import { openWallet } from "./wallet-store.ts";

/**
 * Deposit for whatever needs money first (a presale buy, a launch, the presale fee), on every page.
 * Home and the phone's page frame draw the wallet themselves; the other desktop pages have it here.
 */
export function PageWallet({ home }: Readonly<{ home: boolean }>) {
  useShellAction("openDeposit", () => openWallet("deposit"));
  const phone = useOnPhone();
  return !home && phone === false ? <WalletHost frame="desktop" /> : null;
}
