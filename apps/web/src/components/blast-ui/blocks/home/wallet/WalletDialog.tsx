"use client";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { useContext, useLayoutEffect, useRef, type ReactNode } from "react";

import { CopyAddress } from "../../../CopyAddress.tsx";
import type { HomeWallet } from "../../../portfolio.ts";
import { useHeightSettle } from "../../../feedback-motion.ts";
import { noReturn } from "../../../kit/dialog-parts.ts";
import { KitDialog, KitDialogHeader, KitDialogPopup, KitDialogTitle } from "../../../kit/KitDialog.tsx";
import { SegTabs } from "../../../kit/Seg.tsx";
import type { WalletTab } from "./wallet-icons.tsx";
import { WALLET_TAB_LABEL, WalletTabs } from "./wallet-tab.ts";
import styles from "./WalletDialog.module.css";

const TABS: readonly Readonly<{ value: WalletTab; label: string; id: string }>[] = [
  { value: "deposit", label: "Deposit", id: "ws-tab-deposit" },
  { value: "withdraw", label: "Withdraw", id: "ws-tab-withdraw" },
  { value: "bridge", label: "Bridge", id: "ws-tab-bridge" },
];

// The panel is this file's; the box that changes height around it is the kit's dialog.
const dialogOf = (node: HTMLElement) => node.closest<HTMLElement>(".k-dialog");

// As on the board, the dialog opens with focus on the picked tab.
const focusTab = () => document.querySelector<HTMLElement>('#wal-sheet [role="tab"][aria-selected="true"]');

export type WalletDialogProps = Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tab: WalletTab;
  onTab: (tab: WalletTab) => void;
  /** Named above the panel. Null while it is read: its line keeps its place. */
  activeWallet?: HomeWallet | null;
  /** Where the focus goes on closing ({@link useWalletReturnFocus}). */
  finalFocus?: WalletReturnFocus;
  /** The picked tab's panel: {@link WalletDeposit}, {@link WalletWithdraw} or the Bridge panel. */
  children: ReactNode;
}>;

/**
 * The desktop wallet (Main.dc.html `#wal-sheet`): one dialog with Deposit, Withdraw and Bridge
 * tabs, opened from the footer's funds buttons. The panel under the tabs is the picked tab's.
 */
export function WalletDialog({ open, onOpenChange, tab, onTab, activeWallet, finalFocus, children }: WalletDialogProps) {
  const panel = useHeightSettle<HTMLDivElement>(tab, { pick: dialogOf });
  const offered = useContext(WalletTabs);
  return (
    <KitDialog onOpenChange={onOpenChange} open={open}>
      <KitDialogPopup className={clsx(kitSlots.walletDialog, styles.dialog, tab === "bridge" && styles.bridge)} finalFocus={open ? noReturn : finalFocus} id="wal-sheet" initialFocus={focusTab}>
        <KitDialogTitle hidden>{WALLET_TAB_LABEL[tab]}</KitDialogTitle>
        <KitDialogHeader className={kitSlots.walletHeader}>
          <SegTabs aria-label="Wallet" className={kitSlots.walletTabs} items={TABS.filter(({ value }) => offered.includes(value))} onValueChange={onTab} value={tab} />
        </KitDialogHeader>
        <div aria-labelledby={`ws-tab-${tab}`} className="ws-pn" id="ws-panel" ref={panel} role="tabpanel">
          {/* Bridge names this wallet beside its amount. */}
          {activeWallet === undefined || tab === "bridge" ? null : <ActiveWalletLine copies={tab !== "deposit"} wallet={activeWallet} />}
          {children}
        </div>
      </KitDialogPopup>
    </KitDialog>
  );
}

/** The wallet a panel is for; a press copies its address, or it is plain text where the panel has its own Copy (`copies` false). As tall before it is read as after. */
export function ActiveWalletLine({ wallet, copies = true }: Readonly<{ wallet: HomeWallet | null; copies?: boolean }>) {
  return (
    <div className={styles.wallet} data-ws-wallet="">
      {wallet && copies ? <CopyAddress copyLabel="Copy active wallet address" label="Sui wallet ·" name={wallet.label} value={wallet.address} /> : null}
      {wallet && !copies ? <span className={styles.named}>Sui wallet · {wallet.label}</span> : null}
    </div>
  );
}

export type WalletReturnFocus = () => HTMLElement | true;

/**
 * Where focus goes when the wallet closes: back to what opened it while that is still on the page, else
 * the header balance pill, never the page body. The host asks: its loading window and the real one are one opening.
 */
export function useWalletReturnFocus(open: boolean): WalletReturnFocus {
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
