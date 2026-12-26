"use client";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { Dialog } from "@base-ui/react/dialog";
import { useContext } from "react";

import { KitButton } from "../../../kit/KitButton.tsx";
import { KitSheet, KitSheetPopup } from "../../../kit/KitSheet.tsx";
import { PortfolioWallet, type PortfolioWalletProps } from "../portfolio/PortfolioWallet.tsx";
import { ActionGlyph } from "./wallet-icons.tsx";
import { WALLET_TAB_LABEL, WalletTabs, type WalletPage } from "./wallet-tab.ts";

import styles from "./PhoneWalletSheet.module.css";

// As on the board, the wallet sheet opens with focus on its first action.
const focusFirstAction = () => document.querySelector<HTMLElement>("#wl-sheet .wl-acts .k-btn");

export type PhoneWalletSheetProps = Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Deposit, Withdraw, Bridge or Sell all: opens its flow sheet over this one. */
  onAction: (page: WalletPage) => void;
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
  // With nothing in the wallet, adding money is the one next step.
  const empty = wallet?.holdingsPending !== true && wallet?.hasUnpricedAssets !== true && wallet?.total === "$0.00";
  const actions = (
    <div className={clsx("wl-acts", styles.actions)}>
      {useContext(WalletTabs).map((tab) => (
        <KitButton aria-haspopup="dialog" key={tab} onClick={() => onAction(tab)} variant={empty && tab === "deposit" ? "primary" : undefined}>
          <ActionGlyph tab={tab} />
          {WALLET_TAB_LABEL[tab]}
        </KitButton>
      ))}
    </div>
  );
  return (
    <KitSheet onOpenChange={onOpenChange} open={open}>
      <KitSheetPopup aria-label={wallet ? "Wallet" : undefined} className={clsx(kitSlots.walletSheet, styles.sheet)} id="wl-sheet" initialFocus={focusFirstAction}>
        {wallet ? <PortfolioWallet {...wallet} onSellAll={() => onAction("sell-all")}>{actions}</PortfolioWallet> : (
          <>
            <Dialog.Title className="vh">Wallet</Dialog.Title>
            {actions}
          </>
        )}
      </KitSheetPopup>
    </KitSheet>
  );
}
