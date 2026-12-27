"use client";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { useContext } from "react";

import { SwapIcon } from "../../../Icons.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { KitSheet, KitSheetPopup } from "../../../kit/KitSheet.tsx";
import { PortfolioWallet, type PortfolioWalletProps } from "../portfolio/PortfolioWallet.tsx";
import { LOADING_WALLET } from "../portfolio/loading-wallet.ts";
import { PortfolioPageLink } from "./PortfolioPageLink.tsx";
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
  /** Opens the swap window in this sheet's place. */
  onSwap: () => void;
  /**
   * The total, 24-hour move, and wallet balances.
   * null while it loads: its lines keep their places.
   */
  wallet: PortfolioWalletProps | null;
}>;

/**
 * The phone wallet sheet (Mobile.dc.html `#wl-sheet`), opened from the header's wallet pill: what you
 * hold, then Deposit, Withdraw, Bridge and Swap (`.wl-acts`).
 */
export function PhoneWalletSheet({ open, onOpenChange, onAction, onSwap, wallet }: PhoneWalletSheetProps) {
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
      <KitButton aria-haspopup="dialog" onClick={onSwap}><SwapIcon />Swap</KitButton>
    </div>
  );
  return (
    <KitSheet onOpenChange={onOpenChange} open={open}>
      <KitSheetPopup aria-label="Wallet" className={clsx(kitSlots.walletSheet, styles.sheet)} id="wl-sheet" initialFocus={focusFirstAction}>
        <PortfolioWallet {...(wallet ?? LOADING_WALLET)} onSellAll={() => onAction("sell-all")}>{actions}<div className={styles.whole}><PortfolioPageLink onFollow={() => onOpenChange(false)} /></div></PortfolioWallet>
      </KitSheetPopup>
    </KitSheet>
  );
}
