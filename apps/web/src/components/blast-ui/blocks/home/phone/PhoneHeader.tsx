"use client";

import { Button } from "@base-ui/react/button";
import Link from "next/link";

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
  /** Today's move, e.g. { text: "+$96", dir: "up" }; null until it is known (the pill shows the total alone). */
  today: Readonly<{ text: string; dir: "up" | "down" | "flat" }> | null;
  /**
   * Some of what you hold has no price, so the total is a subtotal: the pill says " · Partial" and
   * this sentence says why. Absent when the total is whole.
   */
  partial?: string;
}>;

export type PhoneHeaderProps = Readonly<{
  homeHref: string;
  notificationsHref: string;
  /** Unread notifications: a pink dot on the bell. */
  unread?: boolean;
  /** The wallet pill's figures; null when signed out, which shows Sign in in its place. */
  wallet: PhoneWallet | null;
  /** Whether the wallet sheet the pill opens is open. */
  walletOpen?: boolean;
  onWallet?: () => void;
  onSignIn?: () => void;
}>;

/** "Wallet $14,251, up $96 today": the pill's spoken name. */
function walletLabel(wallet: PhoneWallet): string {
  const why = wallet.partial ? ` ${wallet.partial}` : "";
  if (!wallet.today) return `Wallet ${wallet.value}.${why}`;
  const move = wallet.today.text.replace(/^[+−-]/, "");
  const said = wallet.today.dir === "flat"
    ? `Wallet ${wallet.value}, flat today`
    : `Wallet ${wallet.value}, ${wallet.today.dir} ${move} today`;
  return `${said}.${why}`;
}

/**
 * The phone Home's sticky 60 px header (`header.bar`): the helmet home, the wallet pill with
 * today's move (or Sign in), and the bell on its glass dock.
 */
export function PhoneHeader({ homeHref, notificationsHref, unread = false, wallet, walletOpen = false, onWallet, onSignIn }: PhoneHeaderProps) {
  return (
    <header className={`bar ${styles.bar}`}>
      <Link aria-label="Blast home" className="press hm-prod" href={homeHref}>
        <HelmetLogo />
      </Link>
      <span className={styles.spacer} />
      {wallet ? (
        <Button aria-expanded={walletOpen} aria-haspopup="dialog" aria-label={walletLabel(wallet)} className="mp press num" onClick={onWallet}>
          <span className="mp-v">{wallet.value}</span>
          {wallet.today ? <Delta className="mp-d" dir={wallet.today.dir} text={wallet.today.text} /> : null}
          {wallet.partial ? <span aria-hidden="true" className="mp-p">· Partial</span> : null}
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
