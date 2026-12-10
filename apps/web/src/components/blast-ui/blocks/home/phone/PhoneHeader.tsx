"use client";

import { Button } from "@base-ui/react/button";
import { RouteLink as Link } from "../../../NavigationLink.tsx";

import type { ReactNode } from "react";
import type { HeaderAccountState } from "#web/components/social/use-header-account-state";
import { HeaderWalletSkeleton } from "../../../HeaderAccountSlots.tsx";
import { PARTIAL_BALANCE_NOTE } from "../../../account-balance-model.ts";
import { Delta } from "../../../kit/Delta.tsx";
import { Glass } from "../../../kit/Glass.tsx";
import { IconButtonLink } from "../../../kit/IconButton.tsx";
import { BellIcon } from "../../../kit/icons.tsx";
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
  notificationsHref: string;
  /** Unread notifications: a pink dot on the bell. */
  unread?: boolean;
  /** The wallet pill's figures; null when signed out, which shows Sign in in its place. */
  wallet: PhoneWallet | null;
  walletSwitcher?: ReactNode;
  accountState?: HeaderAccountState;
  switchingWallet?: boolean;
  /** Whether the wallet sheet the pill opens is open. */
  walletOpen?: boolean;
  onWallet?: () => void;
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
 * The phone Home's sticky 60 px header (`header.bar`): the helmet home, the wallet pill with
 * today's move and notifications when signed in, or Sign in for guests.
 */
export function PhoneHeader({ homeHref, notificationsHref, unread, wallet, walletSwitcher, accountState, switchingWallet = false, walletOpen = false, onWallet, onSignIn }: PhoneHeaderProps) {
  return (
    <header className={`bar ${styles.bar}`}>
      <Link aria-label="Blast home" className="press hm-prod" href={homeHref}>
        <HelmetLogo />
      </Link>
      <span className={styles.spacer} />
      <div className={accountState ? styles.account : undefined} data-header-account={accountState}>
        {accountState === "loading" ? (
          <><span data-header-wallet=""><HeaderWalletSkeleton /></span><HeaderWalletSkeleton /></>
        ) : wallet ? (
          <>
            {walletSwitcher}
            <Button {...touchPress} disabled={switchingWallet} focusableWhenDisabled aria-expanded={walletOpen} aria-haspopup="dialog" aria-label={wallet.pricedSubtotal ? `${walletLabel(wallet)} ${PARTIAL_BALANCE_NOTE}` : walletLabel(wallet)} className="mp press num" onClick={onWallet} title={wallet.pricedSubtotal ? PARTIAL_BALANCE_NOTE : undefined}>
              <span className="mp-v">{wallet.value ?? "Wallet"}</span>
              {wallet.today ? <Delta className="mp-d" dir={wallet.today.dir} text={wallet.today.text} /> : null}
            </Button>
          </>
        ) : (
          <Button {...touchPress} className={`mp press ${styles.signIn}`} data-header-sign-in="" disabled={accountState === "guest-pending"} focusableWhenDisabled onClick={onSignIn}>
            <span className="mp-v">Sign in</span>
          </Button>
        )}
      </div>
      <PhoneNotifications accountState={accountState} notificationsHref={notificationsHref} unread={unread} wallet={wallet} />
    </header>
  );
}

function PhoneNotifications({ accountState, notificationsHref, unread = false, wallet }: Pick<PhoneHeaderProps, "accountState" | "notificationsHref" | "unread" | "wallet">) {
  const signedIn = accountState ? accountState === "signed-in" : wallet !== null;
  if (!signedIn) return null;
  return (
    <Glass className="hm-bell" dock="md" render={
      <IconButtonLink {...touchPress} aria-label={unread ? "Notifications, unread" : "Notifications"} dot={unread} href={notificationsHref} size="sm">
        <BellIcon />
      </IconButtonLink>
    } />
  );
}
