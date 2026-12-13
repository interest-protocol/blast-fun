"use client";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { Dialog } from "@base-ui/react/dialog";

import { KitButton } from "../../../kit/KitButton.tsx";
import { KitSheet, KitSheetPopup } from "../../../kit/KitSheet.tsx";
import { PortfolioWallet, type PortfolioWalletProps } from "../portfolio/PortfolioWallet.tsx";
import { ActionGlyph, type WalletTab } from "./wallet-icons.tsx";
import { WALLET_TAB_LABEL } from "./WalletDialog.tsx";

import styles from "./PhoneWalletSheet.module.css";

const ACTIONS: readonly WalletTab[] = ["deposit", "withdraw", "bridge"];

// As on the board, the wallet sheet opens with focus on its first action.
const focusFirstAction = () => document.querySelector<HTMLElement>("#wl-sheet .wl-acts .k-btn");

export type PhoneWalletSheetProps = Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Deposit, Withdraw or Bridge: opens its flow sheet over this one. */
  onAction: (tab: WalletTab) => void;
  /**
   * The total, 24-hour move, and wallet balances.
   * null while it loads, when the sheet shows the actions alone.
   */
  wallet: PortfolioWalletProps | null;
}>;

/**
 * The phone wallet sheet (Mobile.dc.html `#wl-sheet`), opened from the header's wallet pill: what you
 * hold, then Deposit, Withdraw and Bridge (`.wl-acts`).
 */
export function PhoneWalletSheet({ open, onOpenChange, onAction, wallet }: PhoneWalletSheetProps) {
  const actions = (
    <div className={clsx("wl-acts", styles.actions)}>
      {ACTIONS.map((tab) => (
        <KitButton aria-haspopup="dialog" key={tab} onClick={() => onAction(tab)} variant="line">
          <ActionGlyph tab={tab} />
          {WALLET_TAB_LABEL[tab]}
        </KitButton>
      ))}
    </div>
  );
  return (
    <KitSheet onOpenChange={onOpenChange} open={open}>
      <KitSheetPopup aria-label={wallet ? "Wallet" : undefined} className={clsx(kitSlots.walletSheet, styles.sheet)} id="wl-sheet" initialFocus={focusFirstAction}>
        {wallet ? <PortfolioWallet {...wallet}>{actions}</PortfolioWallet> : (
          <>
            <Dialog.Title className="vh">Wallet</Dialog.Title>
            {actions}
          </>
        )}
      </KitSheetPopup>
    </KitSheet>
  );
}
