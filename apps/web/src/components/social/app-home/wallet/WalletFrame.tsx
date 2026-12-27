"use client";

import type { ReactNode } from "react";

import { PhoneWalletFlowSheet } from "#web/components/blast-ui/blocks/home/wallet/PhoneWalletFlowSheet.tsx";
import { WalletDialog, type WalletReturnFocus } from "#web/components/blast-ui/blocks/home/wallet/WalletDialog.tsx";
import type { WalletTab } from "#web/components/blast-ui/blocks/home/wallet/wallet-icons.tsx";
import type { HomeWallet } from "#web/components/blast-ui/portfolio.ts";

import type { WalletHostProps } from "./WalletHost.tsx";
import { closeWallet, leaveFlow, showWallet, useWallet, type MoneyView, type WalletPlace } from "./wallet-store.ts";

/** Where the open wallet page shows: the drawer's page, the desktop dialog, or the phone's flow sheet over its wallet sheet. */
export function WalletFrame({ frame, place, view, activeWallet = null, finalFocus, panel }: Readonly<{
  frame: WalletHostProps["frame"];
  place: WalletPlace;
  view: MoneyView;
  /** Null while it is read. */
  activeWallet?: HomeWallet | null;
  finalFocus: WalletReturnFocus;
  panel: (shown: WalletTab) => ReactNode;
}>) {
  const { alone } = useWallet();
  const tab: WalletTab = view === null || view === "wallet" ? "deposit" : view;
  if (place !== "sheet") {
    // The drawer, or the Portfolio page's card, draws the page's back arrow and tabs. Each panel names the wallet where it uses it: Deposit's
    // address, Withdraw's and Bridge's amount field.
    return view === null ? null : panel(tab);
  }
  if (frame === "desktop") {
    return (
      <WalletDialog onOpenChange={(next) => { if (!next) closeWallet(place); }} onTab={(next) => showWallet(next)} open={view !== null} tab={tab} activeWallet={activeWallet} finalFocus={finalFocus}>
        {panel(tab)}
      </WalletDialog>
    );
  }
  const flow = view !== null && view !== "wallet";
  return (
    <PhoneWalletFlowSheet alone={alone} done={tab === "deposit"} onOpenChange={(next) => { if (!next) leaveFlow(); }} open={flow} tab={tab} activeWallet={activeWallet}>
      {flow ? panel(tab) : null}
    </PhoneWalletFlowSheet>
  );
}
