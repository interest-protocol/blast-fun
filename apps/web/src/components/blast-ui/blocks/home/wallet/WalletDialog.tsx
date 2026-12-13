"use client";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import { useLayoutEffect, useRef, type ReactNode } from "react";

import { CopyAddress } from "../../../CopyAddress.tsx";
import type { HomeWallet } from "../../../portfolio.ts";
import { useHeightSettle } from "../../../feedback-motion.ts";
import { KitDialog, KitDialogHeader, KitDialogPopup, KitDialogTitle } from "../../../kit/KitDialog.tsx";
import { SegTabs } from "../../../kit/Seg.tsx";
import type { WalletTab } from "./wallet-icons.tsx";

const TABS: readonly Readonly<{ value: WalletTab; label: string; id: string }>[] = [
  { value: "deposit", label: "Deposit", id: "ws-tab-deposit" },
  { value: "withdraw", label: "Withdraw", id: "ws-tab-withdraw" },
  { value: "bridge", label: "Bridge", id: "ws-tab-bridge" },
];

export const WALLET_TAB_LABEL: Readonly<Record<WalletTab, string>> = { deposit: "Deposit", withdraw: "Withdraw", bridge: "Bridge" };

// The panel is this file's; the box that changes height around it is the kit's dialog.
const dialogOf = (node: HTMLElement) => node.closest<HTMLElement>(".k-dialog");

// As on the board, the dialog opens with focus on the picked tab.
const focusTab = () => document.querySelector<HTMLElement>('#wal-sheet [role="tab"][aria-selected="true"]');

export type WalletDialogProps = Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tab: WalletTab;
  onTab: (tab: WalletTab) => void;
  activeWallet?: HomeWallet;
  /** The picked tab's panel: {@link WalletDeposit}, {@link WalletWithdraw} or the Bridge panel. */
  children: ReactNode;
}>;

/**
 * The desktop wallet (Main.dc.html `#wal-sheet`): one dialog with Deposit, Withdraw and Bridge
 * tabs, opened from the footer's funds buttons. The panel under the tabs is the picked tab's.
 */
export function WalletDialog({ open, onOpenChange, tab, onTab, activeWallet, children }: WalletDialogProps) {
  const panel = useHeightSettle<HTMLDivElement>(tab, { pick: dialogOf });
  const finalFocus = useReturnFocus(open);
  return (
    <KitDialog onOpenChange={onOpenChange} open={open}>
      <KitDialogPopup className={kitSlots.walletDialog} finalFocus={finalFocus} id="wal-sheet" initialFocus={focusTab}>
        <KitDialogTitle hidden>{WALLET_TAB_LABEL[tab]}</KitDialogTitle>
        <KitDialogHeader className={kitSlots.walletHeader}>
          <SegTabs aria-label="Wallet" className={kitSlots.walletTabs} items={TABS} onValueChange={onTab} value={tab} />
        </KitDialogHeader>
        <div aria-labelledby={`ws-tab-${tab}`} className="ws-pn" id="ws-panel" ref={panel} role="tabpanel">
          {activeWallet ? <CopyAddress copyLabel="Copy active wallet address" label="Sui wallet ·" name={activeWallet.label} value={activeWallet.address} /> : null}
          {children}
        </div>
      </KitDialogPopup>
    </KitDialog>
  );
}

/**
 * Where focus goes when the wallet closes: back to what opened it while that is still on the page, else
 * the header balance pill, never the page body.
 */
function useReturnFocus(open: boolean): () => HTMLElement | true {
  const opener = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const active = document.activeElement;
    // Safari leaves focus on the body after a mouse click, so the body is no opener.
    opener.current = active instanceof HTMLElement && active !== document.body && !active.closest("#wal-sheet") ? active : null;
  }, [open]);
  return () => {
    if (opener.current?.isConnected) return opener.current;
    return document.querySelector<HTMLElement>("[data-header-balance]") ?? true;
  };
}
