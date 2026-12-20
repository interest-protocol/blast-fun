"use client";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { RouteLink as Link } from "../../../NavigationLink.tsx";

import { useRef, type ReactNode } from "react";
import { useFeedbackReveal } from "../../../feedback-motion.ts";
import type { HeaderAccountState } from "#web/components/blast-ui/header-account-state.ts";
import { UNAVAILABLE_NOTE, UNPRICED_NOTE } from "../../../portfolio.ts";
import { PendingStatus } from "../../../Skeleton.tsx";
import { HeaderWalletSkeleton, useWalletPreview } from "../../../HeaderAccountSlots.tsx";
import { Delta } from "../../../kit/Delta.tsx";
import { HelmetLogo } from "./phone-icons.tsx";
import { touchPress } from "./touch-press.ts";
import styles from "./PhoneHeader.module.css";

/** The signed-in wallet pill's figures, as shown. */
export type PhoneWallet = Readonly<{
  /** The portfolio value in dollars, e.g. "$14,251"; null until it is known. */
  value: string | null;
  hasUnpricedAssets?: boolean;
  /** Today's move, e.g. { text: "+1%", dir: "up" }; null until it is known (the pill shows the total alone). */
  today: Readonly<{ text: string; dir: "up" | "down" | "flat" }> | null;
}>;

export type PhoneHeaderProps = Readonly<{
  homeHref: string;
  lead?: ReactNode;
  ticker?: ReactNode;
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

/** "Portfolio $14,251, up 1% over 24 hours": the pill's spoken name. */
export function walletLabel(wallet: PhoneWallet): string {
  if (wallet.value === null) return `${UNAVAILABLE_NOTE} Open wallet.`;
  const note = wallet.hasUnpricedAssets ? ` ${UNPRICED_NOTE}` : "";
  if (!wallet.today) return `Portfolio ${wallet.value}.${note}`;
  const move = wallet.today.text.replace(/^[+−-]/, "");
  const said = wallet.today.dir === "flat"
    ? `Portfolio ${wallet.value}, flat over 24 hours`
    : `Portfolio ${wallet.value}, ${wallet.today.dir} ${move} over 24 hours`;
  return `${said}.${note}`;
}

/**
 * The shared mobile 60 px header (`header.bar`): the helmet home and the wallet pill
 * with today's move when signed in, or Sign in for guests. Notifications sit in the tab
 * bar's profile menu (`PhoneProfileMenu`), not here (Jose, 2026-12-11).
 */
export function PhoneHeader({ homeHref, lead, ticker, wallet, walletSwitcher, status, accountState, switchingWallet = false, walletOpen = false, onWallet, onSignIn, onRetryAccount }: PhoneHeaderProps) {
  return (
    <header data-shell-topbar="" data-tape={ticker ? "" : undefined} className={clsx("bar", styles.bar)}>
      {lead ?? <Link aria-label="Blast home" className={kitSlots.homeLink} href={homeHref}>
        <HelmetLogo />
      </Link>}
      {status ?? (!ticker && accountState === "loading" && <span aria-hidden="true" className={styles.statusSlot} />)}
      {ticker ?? <span className={styles.spacer} />}
      <div className={accountState ? styles.account : undefined} data-header-account={accountState}>
        {onRetryAccount && !switchingWallet ? (
          <BoardAction surface="account" {...touchPress} aria-label="Retry loading account" onClick={onRetryAccount}>
            <span className="mp-v">Retry account</span>
          </BoardAction>
        ) : accountState === "loading" || switchingWallet ? (
          <PendingWallet switching={switchingWallet} compact={Boolean(ticker)} />
        ) : wallet ? (
          <>
            {walletSwitcher}
            {!ticker && <WalletButton onWallet={onWallet} wallet={wallet} walletOpen={walletOpen} />}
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

function PendingWallet({ switching, compact }: Readonly<{ switching: boolean; compact: boolean }>) {
  const preview = useWalletPreview();
  return (
    <>
      <span data-header-wallet="loading" data-switch-address={preview.address}>
        <HeaderWalletSkeleton text={preview.label} />
        <PendingStatus label={switching ? "Switching wallets" : "Loading wallet"} />
      </span>
      {!compact && <HeaderWalletSkeleton />}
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
  const length = (wallet.value?.length ?? 0) + (wallet.today?.text.length ?? 0) + Number(!!wallet.hasUnpricedAssets);
  return (
    <BoardAction data-long-pair={length > 10 || undefined} surface="balance" {...touchPress} aria-expanded={walletOpen} aria-haspopup="dialog" aria-label={walletLabel(wallet)} onClick={onWallet}>
      <span ref={amount} className="mp-v">{wallet.value ?? "—"}{wallet.hasUnpricedAssets ? "*" : null}</span>
      {wallet.today ? <Delta className={kitSlots.portfolioDelta} dir={wallet.today.dir} text={wallet.today.text} /> : null}
    </BoardAction>
  );
}
