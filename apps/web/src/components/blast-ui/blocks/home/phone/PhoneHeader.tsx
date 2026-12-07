"use client";

import { Button } from "@base-ui/react/button";
import Link from "next/link";

import { CopyAddress } from "../../../CopyAddress.tsx";
import type { HomeWallet } from "../../../portfolio.ts";
import { PARTIAL_BALANCE_NOTE } from "../../../account-balance-model.ts";
import { Delta } from "../../../kit/Delta.tsx";
import { Glass } from "../../../kit/Glass.tsx";
import { IconButtonLink } from "../../../kit/IconButton.tsx";
import { BellIcon } from "../../../kit/icons.tsx";
import { HelmetLogo } from "./phone-icons.tsx";
import styles from "./PhoneHeader.module.css";

/** The signed-in wallet pill's figures, as shown. */
export type PhoneWallet = Readonly<{
  /** The wallet's total in dollars, e.g. "$14,251". */
  value: string;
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
  activeWallet?: HomeWallet;
  /** Whether the wallet sheet the pill opens is open. */
  walletOpen?: boolean;
  onWallet?: () => void;
  onSignIn?: () => void;
}>;

/** "Wallet $14,251, up $96 today": the pill's spoken name. */
function walletLabel(wallet: PhoneWallet): string {
  if (!wallet.today) return `Wallet ${wallet.value}.`;
  const move = wallet.today.text.replace(/^[+−-]/, "");
  const said = wallet.today.dir === "flat"
    ? `Wallet ${wallet.value}, flat over 24 hours`
    : `Wallet ${wallet.value}, ${wallet.today.dir} ${move} over 24 hours`;
  return `${said}.`;
}

/**
 * The phone Home's sticky 60 px header (`header.bar`): the helmet home, the wallet pill with
 * today's move (or Sign in), and the bell on its glass dock.
 */
export function PhoneHeader({ homeHref, notificationsHref, unread = false, wallet, activeWallet, walletOpen = false, onWallet, onSignIn }: PhoneHeaderProps) {
  return (
    <header className={`bar ${styles.bar}`}>
      <Link aria-label="Blast home" className="press hm-prod" href={homeHref}>
        <HelmetLogo />
      </Link>
      <span className={styles.spacer} />
      {wallet && activeWallet ? <CopyAddress className={styles.walletLabel} copyLabel="Copy active wallet address" name={activeWallet.label} value={activeWallet.address} /> : null}
      {wallet ? (
        <Button aria-expanded={walletOpen} aria-haspopup="dialog" aria-label={wallet.pricedSubtotal ? `${walletLabel(wallet)} ${PARTIAL_BALANCE_NOTE}` : walletLabel(wallet)} className="mp press num" onClick={onWallet} title={wallet.pricedSubtotal ? PARTIAL_BALANCE_NOTE : undefined}>
          <span className="mp-v">{wallet.value}</span>
          {wallet.today ? <Delta className="mp-d" dir={wallet.today.dir} text={wallet.today.text} /> : null}
        </Button>
      ) : (
        // No signed-out header on the board: Sign in takes the wallet pill's place and size.
        <Button className="mp press" onClick={onSignIn}>
          <span className="mp-v">Sign in</span>
        </Button>
      )}
      <Glass className={styles.dock} dock="md">
        <IconButtonLink aria-label={unread ? "Notifications, unread" : "Notifications"} dot={unread} hit href={notificationsHref} size="sm">
          <BellIcon />
        </IconButtonLink>
      </Glass>
    </header>
  );
}
