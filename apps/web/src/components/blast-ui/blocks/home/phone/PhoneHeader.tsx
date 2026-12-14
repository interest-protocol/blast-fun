"use client";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { RouteLink as Link } from "../../../NavigationLink.tsx";

import { useRef, type ReactNode } from "react";
import { useFeedbackReveal } from "../../../feedback-motion.ts";
import type { HeaderAccountState } from "#web/components/blast-ui/header-account-state.ts";
import { PendingStatus } from "../../../Skeleton.tsx";
import { HeaderWalletSkeleton, useWalletPreview } from "../../../HeaderAccountSlots.tsx";
import { PARTIAL_BALANCE_NOTE } from "../../../account-balance-model.ts";
import { Delta } from "../../../kit/Delta.tsx";
import { HelmetLogo } from "./phone-icons.tsx";
import { touchPress } from "./touch-press.ts";
import styles from "./PhoneHeader.module.css";

/** The signed-in wallet pill's figures, as shown. */
export type PhoneWallet = Readonly<{
  /** The wallet's total in dollars, e.g. "$14,251"; null until it is known (the pill says "Wallet"). */
  value: string | null;
  pricedSubtotal?: boolean;
  /** Today's move, e.g. { text: "+$96", dir: "up" }; null until it is known (the pill shows the total alone). */
  today: Readonly<{ text: string; dir: "up" | "down" | "flat" }> | null;
}>;

export type PhoneHeaderProps = Readonly<{
  homeHref: string;
  /** The wallet pill's figures; null when signed out, which shows Sign in in its place. */
  wallet: PhoneWallet | null;
  walletSwitcher?: ReactNode;
  status?: ReactNode;
  accountState?: HeaderAccountState;
  switchingWallet?: boolean;
  /** Whether the wallet sheet the pill opens is open. */
  walletOpen?: boolean;
  onWallet?: () => void;
  onRetryAccount?: () => void;
  onSignIn?: () => void;
}>;

/** "Wallet $14,251, up $96 today": the pill's spoken name. */
function walletLabel(wallet: PhoneWallet): string {
  if (wallet.value === null) return "Wallet.";
  if (!wallet.today) return `Wallet ${wallet.value}.`;
  const move = wallet.today.text.replace(/^[+−-]/, "");
  const said = wallet.today.dir === "flat"
    ? `Wallet ${wallet.value}, flat over 24 hours`
    : `Wallet ${wallet.value}, ${wallet.today.dir} ${move} over 24 hours`;
  return `${said}.`;
}

/**
 * The shared mobile 60 px header (`header.bar`): the helmet home and the wallet pill
 * with today's move when signed in, or Sign in for guests. Notifications sit in the tab
 * bar's profile menu (`PhoneProfileMenu`), not here (Jose, 2026-12-11).
 */
export function PhoneHeader({ homeHref, wallet, walletSwitcher, status, accountState, switchingWallet = false, walletOpen = false, onWallet, onSignIn, onRetryAccount }: PhoneHeaderProps) {
  return (
    <header data-shell-topbar="" className={clsx("bar", styles.bar)}>
      <Link aria-label="Blast home" className={kitSlots.homeLink} href={homeHref}>
        <HelmetLogo />
      </Link>
      {status ?? (accountState === "loading" && <span aria-hidden="true" className={styles.statusSlot} />)}
      <span className={styles.spacer} />
      <div className={accountState ? styles.account : undefined} data-header-account={accountState}>
        {onRetryAccount && !switchingWallet ? (
          <BoardAction surface="account" {...touchPress} aria-label="Retry loading account" onClick={onRetryAccount}>
            <span className="mp-v">Retry account</span>
          </BoardAction>
        ) : accountState === "loading" || switchingWallet ? (
          <PendingWallet switching={switchingWallet} />
        ) : wallet ? (
          <>
            {walletSwitcher}
            <WalletButton onWallet={onWallet} wallet={wallet} walletOpen={walletOpen} />
          </>
        ) : (
          <BoardAction surface="account" {...touchPress} data-header-sign-in="" disabled={accountState === "guest-pending"} focusableDisabled onClick={onSignIn}>
            <span className="mp-v">Sign in</span>
          </BoardAction>
        )}
      </div>
    </header>
  );
}

function PendingWallet({ switching }: Readonly<{ switching: boolean }>) {
  const preview = useWalletPreview();
  return (
    <>
      <span data-header-wallet="loading" data-switch-address={preview.address}>
        <HeaderWalletSkeleton text={preview.label} />
        <PendingStatus label={switching ? "Switching wallets" : "Loading wallet"} />
      </span>
      <HeaderWalletSkeleton text={preview.balance} />
    </>
  );
}

function WalletButton({ wallet, walletOpen, onWallet }: Readonly<{
  wallet: PhoneWallet;
  walletOpen: boolean;
  onWallet?: () => void;
}>) {
  const amount = useRef<HTMLSpanElement>(null);
  useFeedbackReveal(wallet.value?.split(".")[0] ?? "", amount);
  return (
    <BoardAction surface="balance" {...touchPress} aria-expanded={walletOpen} aria-haspopup="dialog" aria-label={wallet.pricedSubtotal ? `${walletLabel(wallet)} ${PARTIAL_BALANCE_NOTE}` : walletLabel(wallet)} onClick={onWallet} title={wallet.pricedSubtotal ? PARTIAL_BALANCE_NOTE : undefined}>
      <span ref={amount} className="mp-v">{wallet.value ?? "Wallet"}</span>
      {wallet.today ? <Delta className={kitSlots.portfolioDelta} dir={wallet.today.dir} text={wallet.today.text} /> : null}
    </BoardAction>
  );
}
