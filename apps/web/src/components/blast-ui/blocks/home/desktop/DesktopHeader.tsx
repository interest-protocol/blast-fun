"use client";

import { Button } from "@base-ui/react/button";
import clsx from "clsx";
import Link from "next/link";
import { useId, useState, type ReactNode } from "react";

import { HelmetMark } from "../../../Icons.tsx";
import { AvatarBall, type AvatarTone } from "../../../kit/AvatarBall.tsx";
import { Delta, type DeltaDir } from "../../../kit/Delta.tsx";
import { PlusIcon } from "../../../kit/icons.tsx";
import { LogOutIcon, ProfileIcon } from "../../../kit/icons-overlay.tsx";
import { KitButton, KitButtonLink } from "../../../kit/KitButton.tsx";
import {
  KitMenu,
  KitMenuItem,
  KitMenuLinkItem,
  KitMenuPopup,
  KitMenuSeparator,
  KitMenuTrigger,
} from "../../../kit/KitPopover.tsx";
import { Tile, type TileTone } from "../../../kit/Tile.tsx";
import styles from "./DesktopHeader.module.css";
import { useLandFocus } from "./land-focus.ts";

/** One real buy from the trade feed, for the live pill. */
export type DesktopBuy = Readonly<{
  /** The trade's own id: a new id slides the pill in once and flashes it. */
  id: string;
  who: Readonly<{ name: string; avatar?: string | null; tone?: AvatarTone }>;
  /** What they paid, in the coin they paid with: "37.5 SUI", "1,200 USDC". */
  amount: string;
  /** A presale commit reads "put … into"; a trade reads "bought … of". */
  presale?: boolean;
  coin: Readonly<{
    symbol: string;
    name: string;
    logo?: string | null;
    tone?: TileTone;
  }>;
  href: string;
  /** Over 100 SUI: the flash is gold instead of green. */
  big?: boolean;
}>;

/** The wallet pill: the total and today's move, both already formatted ("$14,251.95", "$96.40"). */
export type DesktopWallet = Readonly<{
  total: string;
  today: Readonly<{ amount: string; dir: DeltaDir }>;
}>;

export type DesktopAccountItem = Readonly<{
  label: string;
  href: string;
  icon: ReactNode;
}>;

export type DesktopHeaderProps = Readonly<{
  homeHref: string;
  /** The latest buy; null before the first one arrives (the pill stays out). */
  buy: DesktopBuy | null;
  launch: Readonly<{ href: string; hotkey?: string }>;
  /** Signed in: the wallet pill and the account menu. Null shows Sign in in their place. */
  account: Readonly<{
    wallet: DesktopWallet;
    onWallet: () => void;
    /** The wallet popover is open (the screen owns it). */
    walletOpen?: boolean;
    menu: readonly DesktopAccountItem[];
    onLogOut: () => void;
    menuOpen?: boolean;
    onMenuOpenChange?: (open: boolean) => void;
  }> | null;
  onSignIn?: () => void;
}>;

/**
 * The desktop Home bar: the logo, the live buy pill, then the wallet with today's move, Launch
 * and the account menu. Signed out, Sign in takes the wallet's and the account's place.
 */
export function DesktopHeader({
  homeHref,
  buy,
  launch,
  account,
  onSignIn,
}: DesktopHeaderProps) {
  return (
    <header className={`bar ${styles.bar}`}>
      <div className={`gut wrap-s ${styles.in}`}>
        <Link aria-label="Blast home" className="press hm-logo" href={homeHref}>
          <HelmetMark className={styles.logo} />
        </Link>
        {buy ? <BuyPill buy={buy} /> : null}
        <div className="hd-r">
          {account ? (
            <div className="am-host">
              <WalletPill
                open={account.walletOpen ?? false}
                wallet={account.wallet}
                onPress={account.onWallet}
              />
            </div>
          ) : null}
          <KitButtonLink
            aria-keyshortcuts={launch.hotkey}
            hotkey={launch.hotkey}
            href={launch.href}
            icon={<PlusIcon className="k-ico" />}
            id="launch-b"
            size="sm"
            variant="primary"
          >
            <span>Launch</span>
          </KitButtonLink>
          {account ? (
            <AccountMenu account={account} />
          ) : (
            // Not on the board: the signed-out bar is ours, a primary button like Launch beside it.
            <KitButton size="sm" variant="primary" onClick={onSignIn}>
              Sign in
            </KitButton>
          )}
        </div>
      </div>
    </header>
  );
}

function AccountMenu({
  account,
}: Readonly<{ account: NonNullable<DesktopHeaderProps["account"]> }>) {
  const id = useId();
  const [own, setOwn] = useState(false);
  const shown = account.menuOpen ?? own;
  // The board lands on the first row when the menu opens.
  useLandFocus(shown, id, ".mm-i");
  return (
    <div className="am-host">
      <KitMenu
        onOpenChange={(open) => {
          setOwn(open);
          account.onMenuOpenChange?.(open);
        }}
        open={shown}
      >
        <KitMenuTrigger
          aria-label="Account"
          className={`am-b press ${styles.ball}`}
        >
          <ProfileIcon />
        </KitMenuTrigger>
        <KitMenuPopup aria-label="Account" className="am" id={id}>
          {account.menu.map((item) => (
            <KitMenuLinkItem href={item.href} icon={item.icon} key={item.label}>
              {item.label}
            </KitMenuLinkItem>
          ))}
          <KitMenuSeparator />
          <KitMenuItem
            className="am-out"
            icon={<LogOutIcon />}
            onClick={account.onLogOut}
          >
            Log out
          </KitMenuItem>
        </KitMenuPopup>
      </KitMenu>
    </div>
  );
}

/** Counts buys since the pill appeared; the first one shows still, each later one slides in. */
function useArrivals(id: string): number {
  const [seen, setSeen] = useState({ id, count: 0 });
  if (seen.id !== id) {
    const next = { id, count: seen.count + 1 };
    setSeen(next);
    return next.count;
  }
  return seen.count;
}

function BuyPill({ buy }: Readonly<{ buy: DesktopBuy }>) {
  const count = useArrivals(buy.id);
  const half = count % 2 ? "a" : "b";
  const said = buy.presale
    ? `put ${buy.amount} into`
    : `bought ${buy.amount} of`;
  return (
    <Link
      aria-label={`${buy.who.name} ${said} ${buy.coin.name}. Open ${buy.coin.symbol}`}
      className="tk press"
      data-fx={count ? `${buy.big ? "gold" : "up"}-${half}` : ""}
      href={buy.href}
    >
      {/* A new key remounts the inner line, so its slide replays on every buy. */}
      <span
        aria-hidden="true"
        className={clsx("tk-in", count && `tk-${half}`)}
        key={buy.id}
      >
        <AvatarBall
          name={buy.who.name}
          place="ticker"
          src={buy.who.avatar}
          tone={buy.who.tone}
        />
        <span className="tk-tx">
          <b className="tk-who">{buy.who.name}</b>{" "}
          {buy.presale ? "put in" : "bought"}{" "}
          <b className="num tk-amt">{buy.amount}</b>
        </span>
        <Tile
          className="tk-c"
          size="xs"
          src={buy.coin.logo}
          symbol={buy.coin.symbol}
          tone={buy.coin.tone}
          toneKey={buy.coin.symbol}
        />
        <b className="tk-t">{buy.coin.symbol}</b>
      </span>
    </Link>
  );
}

function WalletPill({
  wallet,
  open,
  onPress,
}: Readonly<{ wallet: DesktopWallet; open: boolean; onPress: () => void }>) {
  const { amount, dir } = wallet.today;
  const sign = dir === "up" ? "+" : dir === "down" ? "−" : "";
  const move = dir === "flat" ? `flat today` : `${dir} ${amount} today`;
  return (
    // The kit has no wallet pill (`mp`); Base UI's button carries the board's classes.
    <Button
      aria-expanded={open}
      aria-haspopup="dialog"
      aria-label={`Wallet ${wallet.total}, ${move}`}
      className={`mp press num ${styles.wallet}`}
      onClick={onPress}
    >
      <span className="mp-v">{wallet.total}</span>
      <Delta dir={dir} text={`${sign}${amount} today`} />
    </Button>
  );
}
