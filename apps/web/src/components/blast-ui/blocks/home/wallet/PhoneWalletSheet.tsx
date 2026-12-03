"use client";

import { Dialog } from "@base-ui/react/dialog";

import { KitButton } from "../../../kit/KitButton.tsx";
import { KitSheet, KitSheetPopup } from "../../../kit/KitSheet.tsx";
import { PortfolioWallet, type PortfolioWalletProps } from "../portfolio/PortfolioWallet.tsx";
import { ActionGlyph, type WalletTab } from "./wallet-icons.tsx";
import { WALLET_TAB_LABEL } from "./WalletDialog.tsx";

const ACTIONS: readonly WalletTab[] = ["deposit", "withdraw", "bridge"];

// As on the board, the wallet sheet opens with focus on its first action.
const focusFirstAction = () => document.querySelector<HTMLElement>("#wl-sheet .wl-acts .k-btn");

export type PhoneWalletSheetProps = Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Deposit, Withdraw or Bridge: opens its flow sheet over this one. */
  onAction: (tab: WalletTab) => void;
  /**
   * The money around the actions (the portfolio's: the total, today's move, SUI and USDC, the Portfolio link);
   * null while it loads, when the sheet shows the actions alone.
   */
  wallet: PortfolioWalletProps | null;
}>;

/**
 * The phone wallet sheet (Mobile.dc.html `#wl-sheet`), opened from the header's wallet pill: what you
 * hold, then Deposit, Withdraw and Bridge (`.wl-acts`), then the way to the portfolio.
 */
export function PhoneWalletSheet({ open, onOpenChange, onAction, wallet }: PhoneWalletSheetProps) {
  const actions = (
    <div className="wl-acts">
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
      <KitSheetPopup aria-label={wallet ? "Wallet" : undefined} className="wl-sheet" id="wl-sheet" initialFocus={focusFirstAction}>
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
