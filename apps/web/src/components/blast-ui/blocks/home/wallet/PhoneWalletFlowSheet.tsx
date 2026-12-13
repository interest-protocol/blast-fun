"use client";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import type { ReactNode } from "react";

import { CopyAddress } from "../../../CopyAddress.tsx";
import type { HomeWallet } from "../../../portfolio.ts";
import { CheckIcon } from "../../../kit/icons.tsx";
import { KitSheet, KitSheetClose, KitSheetHeader, KitSheetPopup } from "../../../kit/KitSheet.tsx";
import { ActionGlyph, type WalletTab } from "./wallet-icons.tsx";
import { WALLET_TAB_LABEL } from "./WalletDialog.tsx";

// As on the board, a flow sheet opens with focus on its first control.
const focusFirst = () => document.querySelector<HTMLElement>("#ws-sheet .ws-pn :is(button, input), #ws-sheet .k-actions .k-btn");

export type PhoneWalletFlowSheetProps = Readonly<{
  open: boolean;
  /** Closing (Back, the scrim, Escape, a pull down, Done) returns to the wallet sheet. */
  onOpenChange: (open: boolean) => void;
  tab: WalletTab;
  activeWallet?: HomeWallet;
  /** The flow's panel: {@link WalletDeposit}, {@link WalletWithdraw} or the Bridge panel. */
  children: ReactNode;
  /** Deposit ends with Done, as the board draws it; Withdraw and Bridge carry their own main button. */
  done?: boolean;
}>;

/**
 * The phone wallet's flow sheet (Mobile.dc.html `#ws-sheet`): opened from the wallet sheet's Deposit,
 * Withdraw or Bridge, with "Back to wallet" and the flow's glyph in the title.
 */
export function PhoneWalletFlowSheet({ open, onOpenChange, tab, children, activeWallet, done = false }: PhoneWalletFlowSheetProps) {
  return (
    <KitSheet onOpenChange={onOpenChange} open={open}>
      <KitSheetPopup id="ws-sheet" initialFocus={focusFirst}>
        <KitSheetHeader back closeLabel="Back to wallet" icon={<ActionGlyph tab={tab} title />} title={WALLET_TAB_LABEL[tab]} />
        <div className="ws-pn">
          {activeWallet ? <CopyAddress copyLabel="Copy active wallet address" label="Sui wallet ·" name={activeWallet.label} value={activeWallet.address} /> : null}
          {children}
        </div>
        {done ? (
          <div className="k-actions">
            <KitSheetClose className={kitSlots.primaryAction}>
              <CheckIcon />
              Done
            </KitSheetClose>
          </div>
        ) : null}
      </KitSheetPopup>
    </KitSheet>
  );
}
