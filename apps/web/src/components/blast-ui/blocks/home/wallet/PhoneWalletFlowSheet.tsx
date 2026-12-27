"use client";

import clsx from "clsx";
import type { ReactNode } from "react";

import type { HomeWallet } from "../../../portfolio.ts";
import { KitButton } from "../../../kit/KitButton.tsx";
import { noReturn } from "../../../kit/dialog-parts.ts";
import { KitSheet, KitSheetClose, KitSheetHeader, KitSheetPopup } from "../../../kit/KitSheet.tsx";
import { ActionGlyph, type WalletTab } from "./wallet-icons.tsx";
import { WALLET_TAB_LABEL } from "./wallet-tab.ts";
import { ActiveWalletLine } from "./WalletDialog.tsx";
import styles from "./PhoneWalletFlowSheet.module.css";

// As on the board, a flow sheet opens with focus on its first control that works yet. While none does, that is Back:
// focus on Done, at the foot, scrolled a small phone past the title.
const focusFirst = () => document.querySelector<HTMLElement>("#ws-sheet .ws-pn :is(button, input):enabled")
  ?? document.querySelector<HTMLElement>("#ws-sheet .k-head button");

export type PhoneWalletFlowSheetProps = Readonly<{
  open: boolean;
  /** Closing (Back, the scrim, Escape, a pull down, Done) returns to the wallet sheet, or to the page when `alone`. */
  onOpenChange: (open: boolean) => void;
  tab: WalletTab;
  /** Named above the panel. Null while it is read: its line keeps its place. */
  activeWallet?: HomeWallet | null;
  /** The flow's panel: {@link WalletDeposit}, {@link WalletWithdraw} or the Bridge panel. */
  children: ReactNode;
  /** Opened from a page, with no wallet sheet to go back to. */
  alone?: boolean;
  /** Deposit ends with Done; Withdraw and Bridge carry their own main button. */
  done?: boolean;
}>;

/**
 * The phone wallet's flow sheet (Mobile.dc.html `#ws-sheet`): opened from the wallet sheet's Deposit,
 * Withdraw or Bridge, with "Back to wallet" and the flow's glyph in the title.
 */
export function PhoneWalletFlowSheet({ open, onOpenChange, tab, children, activeWallet, alone = false, done = false }: PhoneWalletFlowSheetProps) {
  return (
    <KitSheet onOpenChange={onOpenChange} open={open}>
      <KitSheetPopup className={clsx(!done && styles.docked, tab === "bridge" && styles.bridge)} finalFocus={open ? noReturn : undefined} id="ws-sheet" initialFocus={focusFirst}>
        <KitSheetHeader back closeLabel={alone ? "Back" : "Back to wallet"} icon={<ActionGlyph tab={tab} title />} title={WALLET_TAB_LABEL[tab]} />
        <div className="ws-pn">
          {activeWallet === undefined || tab === "bridge" ? null : <ActiveWalletLine copies={tab !== "deposit"} wallet={activeWallet} />}
          {children}
        </div>
        {done ? (
          <div className="k-actions">
            {/* Quiet: the panel's own Copy is what a deposit is about. */}
            <KitSheetClose render={<KitButton block size="lg">Done</KitButton>} />
          </div>
        ) : null}
      </KitSheetPopup>
    </KitSheet>
  );
}
