"use client";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { RouteLink as Link } from "../../../NavigationLink.tsx";

import { useRef, type ReactNode, type Ref } from "react";
import { useFeedbackReveal } from "../../../feedback-motion.ts";
import type { HeaderAccountState } from "#web/components/blast-ui/header-account-state.ts";
import { walletLabel } from "./wallet-label.ts";
import { totalNote } from "../../../portfolio.ts";
import { NO_VALUE } from "@blast/core/lib/format.ts";
import { PendingStatus } from "../../../Skeleton.tsx";
import { HeaderWalletSkeleton } from "../../../HeaderAccountSlots.tsx";
import { ChevronDownIcon, HelmetMark } from "../../../Icons.tsx";
import { Delta } from "../../../kit/Delta.tsx";
import { touchPress } from "./touch-press.ts";
import styles from "./PhoneHeader.module.css";

/** The signed-in wallet pill's figures, as shown. */
export type PhoneWallet = Readonly<{
  /** The portfolio value in dollars, e.g. "$14,251"; null until it is known. */
  value: string | null;
  hasUnpricedAssets?: boolean;
  outdated?: boolean;
  /** Today's move, e.g. { text: "+1%", dir: "up" }; null until it is known (the pill shows the total alone). */
  today: Readonly<{ text: string; dir: "up" | "down" | "flat" }> | null;
}>;

export type PhoneHeaderProps = Readonly<{
  homeHref: string;
  barRef?: Ref<HTMLElement>;
  /** A page's way back, after the helmet (`PageBack`). */
  lead?: ReactNode;
  /** The live strip. It has its own row under the bar on every page and scrolls away with the page; without it there is no row. */
  ticker?: ReactNode;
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
 * The shared mobile 48 px header (`header.bar`), the same on every page: the helmet home, a page's
 * way back (`lead`), and the wallet button with today's move when signed in, or Sign in for guests.
 * Nothing sits between them but a service warning (Jose, 2026-12-23): the live strip has its own
 * row below. Notifications sit in the tab bar's profile menu (`PhoneProfileMenu`), not here
 * (Jose, 2026-12-11).
 */
export function PhoneHeader({ homeHref, barRef, lead, ticker, status, ...account }: PhoneHeaderProps) {
  return <>
    <header ref={barRef} data-shell-topbar="" className={clsx("bar", styles.bar)}>
      <Link aria-label="Blast home" className={kitSlots.homeLink} href={homeHref}>
        <HelmetMark size={22} />
      </Link>
      {lead}
      {/* On the right, so a way back that arrives after the first paint moves nothing. */}
      <div className={styles.end}>
        {status}
        <div className={account.accountState ? styles.account : undefined} data-header-account={account.accountState}>
          <HeaderAccount {...account} />
        </div>
      </div>
    </header>
    {ticker && <div className={styles.strip} data-shell-strip="">{ticker}</div>}
  </>;
}

export type HeaderAccountProps = Pick<PhoneHeaderProps, "accountState" | "wallet" | "switchingWallet" | "walletOpen" | "onWallet" | "onSignIn" | "onRetryAccount">;

/** The balance, Sign in or their wait, in one slot: the header's, and a coin page's Menu. */
export function HeaderAccount({ wallet, accountState, switchingWallet, walletOpen = false, onWallet, onSignIn, onRetryAccount }: HeaderAccountProps) {
  if (onRetryAccount && !switchingWallet) {
    return <BoardAction surface="account" {...touchPress} aria-label="Retry loading account" onClick={onRetryAccount}>
      <span className="mp-v">Retry account</span>
    </BoardAction>;
  }
  // A balance that came with the page is there before the account is: it opens the wallet sheet as soon as the account answers.
  if (switchingWallet || (accountState === "loading" && !wallet?.value)) {
    return <span>
      <HeaderWalletSkeleton />
      <PendingStatus label={switchingWallet ? "Switching wallets" : "Loading portfolio"} />
    </span>;
  }
  if (wallet) return <WalletButton onWallet={onWallet} wallet={wallet} walletOpen={walletOpen} />;
  return <BoardAction surface="account" {...touchPress} data-header-sign-in="" disabled={accountState === "guest-pending"} focusableDisabled onClick={onSignIn}>
    <span className="mp-v">Sign in</span>
  </BoardAction>;
}

function WalletButton({ wallet, walletOpen, onWallet }: Readonly<{
  wallet: PhoneWallet;
  walletOpen: boolean;
  onWallet?: () => void;
}>) {
  const amount = useRef<HTMLSpanElement>(null);
  useFeedbackReveal(wallet.value?.split(".")[0] ?? "", amount);
  const length = (wallet.value?.length ?? 0) + (wallet.today?.text.length ?? 0) + Number(totalNote(wallet) !== null);
  return (
    <BoardAction data-balance="" data-long-pair={length > 10 || undefined} surface="balance" {...touchPress} aria-expanded={walletOpen} aria-haspopup="dialog" aria-label={walletLabel(wallet)} onClick={onWallet}>
      <span ref={amount} className="mp-v">{wallet.value ?? NO_VALUE}{totalNote(wallet) ? "*" : null}</span>
      {wallet.today ? <Delta className={kitSlots.portfolioDelta} dir={wallet.today.dir} text={wallet.today.text} /> : null}
      <ChevronDownIcon className={styles.chevron} />
    </BoardAction>
  );
}
