"use client";

import type { ReactNode } from "react";

import { KitDialog, KitDialogHeader, KitDialogPopup, KitDialogTitle } from "../../../kit/KitDialog.tsx";
import { SegTabs } from "../../../kit/Seg.tsx";
import type { WalletTab } from "./wallet-icons.tsx";

const TABS: readonly Readonly<{ value: WalletTab; label: string }>[] = [
  { value: "deposit", label: "Deposit" },
  { value: "withdraw", label: "Withdraw" },
  { value: "bridge", label: "Bridge" },
];

export const WALLET_TAB_LABEL: Readonly<Record<WalletTab, string>> = { deposit: "Deposit", withdraw: "Withdraw", bridge: "Bridge" };

// As on the board, the dialog opens with focus on the picked tab.
const focusTab = () => document.querySelector<HTMLElement>('#wal-sheet [role="tab"][aria-selected="true"]');

export type WalletDialogProps = Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tab: WalletTab;
  onTab: (tab: WalletTab) => void;
  /** The picked tab's panel: {@link WalletDeposit}, {@link WalletWithdraw} or the Bridge panel. */
  children: ReactNode;
}>;

/**
 * The desktop wallet (Main.dc.html `#wal-sheet`): one solid dialog with Deposit, Withdraw and Bridge
 * tabs, opened from the footer's funds buttons. The panel under the tabs is the picked tab's.
 */
export function WalletDialog({ open, onOpenChange, tab, onTab, children }: WalletDialogProps) {
  return (
    <KitDialog onOpenChange={onOpenChange} open={open}>
      <KitDialogPopup className="wsd" id="wal-sheet" initialFocus={focusTab}>
        <KitDialogTitle hidden>{WALLET_TAB_LABEL[tab]}</KitDialogTitle>
        <KitDialogHeader className="ws-hd">
          <SegTabs aria-label="Wallet" className="ws-tabs" items={TABS} onValueChange={onTab} value={tab} />
        </KitDialogHeader>
        <div aria-label={WALLET_TAB_LABEL[tab]} className="ws-pn" id="ws-panel" role="tabpanel">
          {children}
        </div>
      </KitDialogPopup>
    </KitDialog>
  );
}
