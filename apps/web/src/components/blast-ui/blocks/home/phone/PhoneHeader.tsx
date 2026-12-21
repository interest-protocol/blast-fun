"use client";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { RouteLink as Link } from "../../../NavigationLink.tsx";

import { useRef, type ReactNode, type Ref } from "react";
import { useFeedbackReveal } from "../../../feedback-motion.ts";
import type { HeaderAccountState } from "#web/components/blast-ui/header-account-state.ts";
import { walletLabel } from "./wallet-label.ts";
import { PendingStatus } from "../../../Skeleton.tsx";
import { HeaderWalletSkeleton } from "../../../HeaderAccountSlots.tsx";
import { ChevronDownIcon } from "../../../kit/icons.tsx";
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
  homeRef?: Ref<HTMLAnchorElement>;
  lead?: ReactNode;
  ticker?: ReactNode;
  /** Home gives the market its own scrolling row below the sticky account bar. */
  tickerBelow?: boolean;
  /** The wallet pill's figures; null when signed out, which shows Sign in in its place. */
  wallet: PhoneWallet | null;
  status?: ReactNode;
  accountState?: HeaderAccountState;
  switchingWallet?: boolean;
  /** Whether the wallet sheet the pill opens is open. */
  walletOpen?: boolean;
  onWallet?: () => void;
  onRetryAccount?: () => void;
  onSignIn?: () => void;
}>;

/**
 * The shared mobile 48 px header (`header.bar`): the helmet home and the wallet pill
 * with today's move when signed in, or Sign in for guests. Notifications sit in the tab
 * bar's profile menu (`PhoneProfileMenu`), not here (Jose, 2026-12-11).
 */
export function PhoneHeader({ homeHref, homeRef, lead, ticker, tickerBelow = false, status, ...account }: PhoneHeaderProps) {
  const market = <div className={styles.tape}>{ticker}</div>;
  return <>
    <header data-shell-topbar="" data-tape={tickerBelow ? "below" : ""} className={clsx("bar", styles.bar)}>
      {lead ?? <Link ref={homeRef} aria-label="Blast home" className={kitSlots.homeLink} href={homeHref}>
        <HelmetLogo />
      </Link>}
      {status}
      {!tickerBelow && market}
      <div className={account.accountState ? styles.account : undefined} data-header-account={account.accountState}>
        <HeaderAccount {...account} compact={tickerBelow} />
      </div>
    </header>
    {tickerBelow && market}
  </>;
}

type HeaderAccountProps = Pick<PhoneHeaderProps, "accountState" | "wallet" | "switchingWallet" | "walletOpen" | "onWallet" | "onSignIn" | "onRetryAccount"> & { compact: boolean };

function HeaderAccount({ compact, wallet, accountState, switchingWallet, walletOpen = false, onWallet, onSignIn, onRetryAccount }: HeaderAccountProps) {
  if (onRetryAccount && !switchingWallet) {
    return <BoardAction surface="account" {...touchPress} aria-label="Retry loading account" onClick={onRetryAccount}>
      <span className="mp-v">Retry account</span>
    </BoardAction>;
  }
  if (accountState === "loading" || switchingWallet) {
    return <span>
      <HeaderWalletSkeleton />
      <PendingStatus label={switchingWallet ? "Switching wallets" : "Loading portfolio"} />
    </span>;
  }
  if (wallet) return <WalletButton compact={compact} onWallet={onWallet} wallet={wallet} walletOpen={walletOpen} />;
  return <BoardAction surface="account" {...touchPress} data-header-sign-in="" disabled={accountState === "guest-pending"} focusableDisabled onClick={onSignIn}>
    <span className="mp-v">Sign in</span>
  </BoardAction>;
}

function WalletButton({ compact, wallet, walletOpen, onWallet }: Readonly<{
  compact: boolean;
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
      {compact && <ChevronDownIcon className={styles.chevron} />}
    </BoardAction>
  );
}
