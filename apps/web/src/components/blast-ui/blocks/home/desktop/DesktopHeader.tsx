"use client";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { IntentLink as Link } from "../../../NavigationLink.tsx";
import { useContext, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";

import { HeaderPendingProfile, HeaderWalletFeedback, HeaderWalletSkeleton, useWalletPreview } from "../../../HeaderAccountSlots.tsx";
import { SkeletonRegion } from "../../../Skeleton.tsx";
import type { HeaderAccountState } from "#web/components/blast-ui/header-account-state.ts";
import { AvatarBall, type AvatarTone } from "../../../kit/AvatarBall.tsx";
import type { SellReturn as Result } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { SellReturn } from "../../../SellReturn.tsx";
import { sellReturnLabel } from "../../../sell-return.ts";
import { BuyLifetime, useFocusedBuy } from "../BuyLifetime.tsx";
import { AccountIdentity } from "../AccountIdentity.tsx";
import type { ShellViewer } from "../../../shell-viewer.ts";
import { AccountFace, type AccountFaceCard } from "../AccountFace.tsx";
import { ProfileAnchor } from "./profile-anchor.ts";
import { BoltIcon } from "../../../Icons.tsx";
import { LogOutIcon, ProfileIcon } from "../../../kit/icons-overlay.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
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
import portfolioStyles from "./DesktopPortfolio.module.css";
import { useLandFocus } from "./land-focus.ts";

/** One real buy from the trade feed, for the live pill. */
export type DesktopBuy = Readonly<{
  /** The trade's own id: a new id slides the pill in once and flashes it. */
  id: string;
  expiresAt?: number;
  who: Readonly<{ name: string; avatar?: string | null; tone?: AvatarTone }>;
  /** What they paid, in the coin they paid with: "37.5 SUI", "1,200 USDC". */
  amount: string;
  /** A presale commit reads "put … into"; a trade reads "bought … of". */
  presale?: boolean;
  sell?: true;
  details?: string;
  fee?: string;
  sellReturn?: Result;
  coin: Readonly<{
    symbol: string;
    name: string;
    logo?: string | null;
    toneKey?: string;
    tone?: TileTone;
  }>;
  href: string;
  /** Over 100 SUI: the flash is gold instead of green. */
  big?: boolean;
}>;

export type DesktopAccountItem = Readonly<{ label: string; icon: ReactNode; href: string; prefetch?: boolean }>;

export type DesktopHeaderProps = Readonly<{
  /** The latest buy; null before the first one arrives (the pill stays out). */
  buy: DesktopBuy | null;
  /**
   * Whether the device's "Show trader names" switch is on. The focused pill is a pinned snapshot, so
   * a name in it has to be let go when the naming changes at all -- another tab can flip the switch,
   * and a trader can go private, while this pill holds focus. Pass the tape's whole naming state:
   * any value that stays the same object while the names do. Undefined pins until blur, which is
   * right for a buy whose name cannot change under it.
   */
  names?: unknown;

  /** Signed in: the account menu. Null shows Sign in in its place. */
  account: Readonly<{
    menu: readonly DesktopAccountItem[];
    /** The reader's own picture; the person glyph stands in without one. */
    avatar?: string | null;
    avatarCard?: AccountFaceCard;
    viewer?: ShellViewer;
    onQuickBuySettings?: () => void;
    onLogOut?: () => void;
    menuOpen?: boolean;
    onMenuOpenChange?: (open: boolean) => void;
  }> | null;
  /**
   * The bar's left track, which Home leaves empty: a page with somewhere to go back to draws its
   * back link here (the coin page). The buy pill stays centred on the bar whatever sits here.
   */
  lead?: ReactNode;
  /** The portfolio button and wallet switcher. */
  money?: ReactNode;
  accountState?: HeaderAccountState;
  accountFailure?: Readonly<{ message?: string; retry: () => void }>;
  switchingWallet?: boolean;
  onSignIn?: () => void;
}>;

/**
 * The desktop Home bar: the live buy pill centred on it; on the right, money (portfolio and balances),
 * then you (the address pill and the account menu). Guests see Sign in. When the bar narrows, the buy pill steps out first.
 */
export function DesktopHeader({
  buy,
  account,
  lead,
  money,
  accountFailure,
  accountState = account ? "signed-in" : "guest",
  switchingWallet = false,
  onSignIn,
  names,
}: DesktopHeaderProps) {
  const profile = useRef<HTMLButtonElement>(null);
  const ticker = useFocusedBuy(buy, names);
  const live = useRef<HTMLDivElement>(null);
  useInertWhenWrapped(live, ticker.current?.id);
  return (
    <header className={clsx("bar", styles.bar)}>
      <div className={clsx("gut wrap-s", styles.in)}>
        <div className={styles.lead}>{lead}</div>
        {/*
          * The live buy pill, centred on the bar. The zero-width first item keeps the line, so a pill too
          * wide for the room left wraps to the hidden second line instead of squeezing the money.
          */}
        <div className={styles.live} ref={live}>
          <span aria-hidden="true" className={styles.liveLine} />
          {ticker.current ? <BuyPill buy={ticker.current} onBlur={ticker.onBlur} onFocus={ticker.onFocus} /> : null}
        </div>
        <div className={clsx("hd-r", styles.actions)} data-header-actions="">
          <ProfileAnchor value={profile}>
            {(accountFailure || accountState === "signed-in" || accountState === "loading") && (
              <div className={styles.money} data-header-money="">
                {accountFailure ? <>
                  <span aria-hidden="true" className={portfolioStyles.pillSkeleton} data-header-balance="" />
                  <HeaderWalletFeedback error accountError={accountFailure.message} />
                </> : money ?? <DesktopMoneySkeleton switching={switchingWallet} />}
              </div>
            )}
            <div className={styles.account} data-header-account={accountState}>
              <DesktopAccountAction account={account} state={accountState} failure={accountFailure} switchingWallet={switchingWallet} onSignIn={onSignIn} />
            </div>
          </ProfileAnchor>
        </div>
      </div>
    </header>
  );
}

/** Same two slots from the server frame through verification and the first portfolio read. */
export function DesktopMoneySkeleton({ switching }: Readonly<{ switching: boolean }>) {
  const preview = useWalletPreview();
  return (
    <SkeletonRegion className={styles.money} label={switching ? "Switching wallets" : "Loading wallet"}>
      <span className={portfolioStyles.pillSkeleton} data-header-balance="loading"><HeaderWalletSkeleton /></span>
      <span data-header-wallet="loading" data-switch-address={preview.address}><HeaderWalletSkeleton text={preview.label} /></span>
    </SkeletonRegion>
  );
}

function DesktopAccountAction({ account, state, failure, switchingWallet, onSignIn }: Readonly<{
  account: DesktopHeaderProps["account"];
  state: HeaderAccountState;
  failure?: DesktopHeaderProps["accountFailure"];
  switchingWallet: boolean;
  onSignIn?: () => void;
}>) {
  if (failure) {
    return <KitButton aria-label="Retry loading account" className={styles.retry} data-header-profile="" onClick={failure.retry} size="sm" variant="text">Retry</KitButton>;
  }
  if (state === "loading") return <span data-header-profile=""><HeaderPendingProfile /></span>;
  if (state === "signed-in" && account) return <AccountMenu account={account} switchingWallet={switchingWallet} />;
  const pending = state === "guest-pending";
  return (
    <KitButton aria-disabled={pending || undefined} className={styles.signIn} data-header-sign-in="" size="sm" variant="primary" onClick={pending ? undefined : onSignIn}>
      Sign in
    </KitButton>
  );
}

function AccountMenu({
  account,
  switchingWallet = false,
}: Readonly<{ account: NonNullable<DesktopHeaderProps["account"]>; switchingWallet?: boolean }>) {
  const profile = useContext(ProfileAnchor);
  const id = useId();
  const [own, setOwn] = useState(false);
  const shown = !switchingWallet && (account.menuOpen ?? own);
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
        <KitMenuTrigger ref={profile}
          aria-label="Account"
          data-header-profile=""
          disabled={switchingWallet}
          className={clsx(kitSlots.accountTrigger, styles.ball)}
        >
          <AccountFace card={account.avatarCard} size={36} src={account.avatar}><ProfileIcon /></AccountFace>
        </KitMenuTrigger>
        <KitMenuPopup aria-label="Account" aria-describedby={account.viewer?.callsign ? id + "-viewer" : undefined} className={kitSlots.accountMenu} id={id}>
          <AccountIdentity id={id + "-viewer"} viewer={account.viewer} />
          {account.menu.map((item) => (
            <KitMenuLinkItem href={item.href} icon={item.icon} key={item.label} prefetch={item.prefetch}>{item.label}</KitMenuLinkItem>
          ))}
          {account.onQuickBuySettings ? (
            <KitMenuItem icon={<BoltIcon />} onClick={account.onQuickBuySettings}>Quick Buy Settings</KitMenuItem>
          ) : null}
          {account.onLogOut ? <>
            <KitMenuSeparator />
            <KitMenuItem className={kitSlots.logOut} icon={<LogOutIcon />} onClick={account.onLogOut}>
              Log out
            </KitMenuItem>
          </> : null}
        </KitMenuPopup>
      </KitMenu>
    </div>
  );
}

/** Flash the first fill after a quiet spell, then alternate animations for successive fills. */
function useArrivals(id: string): number {
  const [seen, setSeen] = useState({ id, count: 1 });
  if (seen.id !== id) {
    const next = { id, count: seen.count + 1 };
    setSeen(next);
    return next.count;
  }
  return seen.count;
}

/**
 * A pill that wrapped to the clipped second line is out of sight: take it out of the tab order and the
 * accessibility tree too, so a Tab never lands on it and scrolls the clip box.
 */
function useInertWhenWrapped(box: RefObject<HTMLDivElement | null>, pill: string | undefined): void {
  useLayoutEffect(() => {
    const room = box.current;
    if (!room || pill === undefined) return undefined;
    const check = () => {
      const top = room.getBoundingClientRect().top;
      for (const item of room.querySelectorAll<HTMLElement>("[data-home-live-trade]")) {
        item.inert = item.getBoundingClientRect().top - top > room.clientHeight / 2;
      }
    };
    check();
    // The room, and each pill: a pill that widens in a room that does not (a late font) can wrap too.
    const observer = new ResizeObserver(check);
    observer.observe(room);
    for (const item of room.querySelectorAll("[data-home-live-trade]")) observer.observe(item);
    return () => observer.disconnect();
  }, [box, pill]);
}

function describeTrade(buy: DesktopBuy) {
  const result = buy.sell && sellReturnLabel(buy.sellReturn);
  const details = [result && `Return on tokens sold ${result}`, buy.details, buy.fee].filter(Boolean);
  const action = buy.sell
    ? `sold ${buy.coin.name} for ${buy.amount}`
    : `${buy.presale ? `put ${buy.amount} into` : `bought ${buy.amount} of`} ${buy.coin.name}`;
  return { action, details };
}

function BuyPill({ buy, onBlur, onFocus }: Readonly<{ buy: DesktopBuy; onBlur: () => void; onFocus: (event: React.FocusEvent<HTMLAnchorElement>) => void }>) {
  const count = useArrivals(buy.id);
  const { action, details } = describeTrade(buy);
  const half = count % 2 ? "a" : "b";
  const token = <>
    <Tile className={kitSlots.tickerCoin} size="xs" src={buy.coin.logo} symbol={buy.coin.symbol} tone={buy.coin.tone} toneKey={buy.coin.toneKey} />
    <b className="tk-t">{buy.coin.symbol}</b>
  </>;
  return (
    <Link
      aria-description={details.join(". ") || undefined}
      aria-label={`${buy.who.name} ${action}. Open ${buy.coin.symbol}`}
      className={clsx(kitSlots.ticker, styles.ticker)}
      data-home-live-trade=""
      data-fx={count && !buy.sell ? `${buy.big ? "gold" : "up"}-${half}` : ""}
      href={buy.href}
      onBlur={onBlur}
      onFocus={onFocus}
      title={details.join("\n") || undefined}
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
        {buy.sell ? <>
          <span className="tk-tx"><b className={clsx("tk-who", styles.who)} key={buy.who.name}>{buy.who.name}</b> sold</span>
          {token}
          <span className="tk-tx">for <b className={clsx("num", styles.sellAmount)}>{buy.amount}</b></span>
          <SellReturn value={buy.sellReturn} />
        </> : <>
          <span className="tk-tx">
            <b className={clsx("tk-who", styles.who)} key={buy.who.name}>{buy.who.name}</b>{" "}
            {buy.presale ? "put in" : "bought"}{" "}
            <b className="num tk-amt">{buy.amount}</b>
          </span>
          {token}
        </>}
      </span>
      <BuyLifetime expiresAt={buy.expiresAt} />
    </Link>
  );
}
