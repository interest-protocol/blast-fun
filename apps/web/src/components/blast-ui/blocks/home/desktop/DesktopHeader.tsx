"use client";

import { DesktopNotifications, HomeAppearanceMenu } from "#web/components/blast-ui/controls.ts";
import { useShellAction } from "../../../shell-actions.tsx";
import { blastModeSwitch, turnOffBlastMode } from "./blast-mode-switch.ts";
import { keyShortcuts } from "./hotkeys.ts";
import { useHeaderExtras } from "../../../header-extras.tsx";
import { BoltIcon, BookIcon, CoinsIcon, EyeIcon, KeyboardIcon, LogOutIcon, PlusIcon, SunIcon, UserIcon, WalletIcon } from "../../../Icons.tsx";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { IntentLink as Link } from "../../../NavigationLink.tsx";
import type { OpeningCoin } from "../../../opening-coin.ts";
import { createContext, useContext, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useStore } from "zustand";

import { preventMenuTypeahead } from "../../../menu-keys.ts";
import { BlastMenuItem } from "../../../BlastMenu.tsx";
import { DisclosureButton } from "../../../kit/DisclosureButton.tsx";
import { HeaderPendingProfile, HeaderWalletFeedback, HeaderWalletSkeleton, useWalletPreview } from "../../../HeaderAccountSlots.tsx";
import { SkeletonBox, SkeletonRegion } from "../../../Skeleton.tsx";
import type { HeaderAccountState } from "#web/components/blast-ui/header-account-state.ts";
import { AvatarBall, type AvatarTone } from "../../../kit/AvatarBall.tsx";
import type { SellReturn as Result } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { SellReturn } from "../../../SellReturn.tsx";
import { sellReturnLabel } from "../../../sell-return.ts";
import { BuyLifetime, useFocusedBuy } from "../BuyLifetime.tsx";
import { hintSentence, type TickerHintView } from "../ticker-hint.ts";
import { TickerHintLine } from "../TickerHintLine.tsx";
import { AccountIdentity } from "../AccountIdentity.tsx";
import type { ShellViewer } from "../../../shell-viewer.ts";
import { AccountFace, type AccountFaceCard } from "../AccountFace.tsx";
import { ProfileAnchor } from "./profile-anchor.ts";
import { HoverTip } from "../../../kit/HoverTip.tsx";
import { KitButton, KitButtonLink } from "../../../kit/KitButton.tsx";
import { headerSignInProps, type HeaderSignIn } from "../../../HeaderSignIn.tsx";
import {
  KitMenu,
  KitMenuItem,
  KitMenuLinkItem,
  KitMenuPopup,
  KitMenuSeparator,
  KitMenuTrigger,
} from "../../../kit/KitPopover.tsx";
import { Tile, type TileTone } from "../../../kit/Tile.tsx";
import toolbar from "../../../kit/Toolbar.module.css";
import styles from "./DesktopHeader.module.css";
import portfolioStyles from "./DesktopPortfolio.module.css";
import { useLandFocus } from "./land-focus.ts";
import { LAUNCH_PATH, profileSectionNavigate } from "../../../nav.ts";

/** One real buy from the trade feed, for the live pill. */
export type DesktopBuy = Readonly<{
  /** The trade's own id: a new id slides the pill in once and flashes it. */
  id: string;
  /** The trade's id in the server's list of trades, which knows the amount it settled at. */
  trade?: string;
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
    kind?: OpeningCoin["kind"];
  }>;
  href: string;
  /** Over 100 SUI: the flash is gold instead of green. */
  big?: boolean;
}>;

export type DesktopAccountItem = Readonly<{ label: string; icon: ReactNode; href: string; prefetch?: boolean }>;

export type DesktopHeaderProps = Readonly<{
  /** The latest buy; null before the first one arrives (the pill stays out). */
  buy: DesktopBuy | null;
  /** A market event on its timer (a coin bonding, a big launch, a buy rush): it holds the pill over the buy until it runs out. */
  hint?: TickerHintView | null;
  /**
   * What the focused pill was drawn for: the tape's names, whether amounts hide and who is looking. That pill is a pinned
   * copy, so it has to go when any of them changes: another tab can flip a switch, and a trader can go private, while it
   * holds focus. Pass a value that stays the same object until then (`use-pinned-for.ts`). Undefined pins until blur, which
   * is right for a buy that cannot change under it.
   */
  pinnedFor?: unknown;
  /** The trade with the amount it settled at, for a pinned pill that a newer trade has replaced. */
  settle?: (pinned: DesktopBuy) => DesktopBuy;

  /** Signed in: the account menu. Null shows Sign in in its place. */
  account: Readonly<{
    menu: readonly DesktopAccountItem[];
    /** The viewer's profile: the identity row at the top of the menu links there. */
    profileHref?: string | null;
    /** The reader's own picture; the person glyph stands in without one. */
    avatar?: string | null;
    avatarCard?: AccountFaceCard;
    viewer?: ShellViewer;
    onQuickBuySettings?: () => void;
    onLogOut?: () => void;
    menuOpen?: boolean;
    onMenuOpenChange?: (open: boolean) => void;
  }> | null;
  /** The bar's left track: the helmet, then a page's back link. The buy pill stays centred on the bar whatever sits here. */
  lead?: ReactNode;
  /** The portfolio button and wallet switcher. */
  money?: ReactNode;
  accountState?: HeaderAccountState;
  accountFailure?: Readonly<{ message?: string; retry: () => void }>;
  switchingWallet?: boolean;
  signIn?: HeaderSignIn;
  /** Home has no action of its own, so Sign in is its filled button. Elsewhere the page's own action is. */
  signInLeads?: boolean;
}>;

/**
 * The desktop Home bar: the live buy pill centred on it; on the right, money (portfolio and balances), Launch,
 * then the combined account and wallet menu. Guests see Sign in. When the bar narrows, the buy pill steps out first.
 */
export function DesktopHeader({
  buy,
  hint = null,
  account,
  lead,
  money,
  accountFailure,
  accountState = account ? "signed-in" : "guest",
  switchingWallet = false,
  signIn,
  signInLeads = false,
  pinnedFor,
  settle,
}: DesktopHeaderProps) {
  const profile = useRef<HTMLButtonElement>(null);
  const notifications = useContext(DesktopNotifications);
  const menu = accountState === "signed-in" && !switchingWallet && !accountFailure ? account : null;
  const ticker = useFocusedBuy<DesktopBuy | TickerHintView>(hint ?? buy, pinnedFor, settle && ((pinned) => "kind" in pinned ? pinned : settle(pinned)));
  const live = useRef<HTMLDivElement>(null);
  useInertWhenWrapped(live, ticker.current?.id);
  const shown = ticker.current;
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
          {shown ? <LivePill onBlur={ticker.onBlur} onFocus={ticker.onFocus} shown={shown} /> : null}
        </div>
        <div className={clsx("hd-r", styles.actions)} data-header-actions="">
          <KeptBlastMode />
          {notifications}
          <ProfileAnchor value={profile}>
            <DesktopAccount value={menu}>
              <div className={styles.money} data-header-account={accountState}
                data-header-money={accountFailure || accountState === "signed-in" || accountState === "loading" ? "" : undefined}>
                {accountFailure ? <>
                  <span aria-hidden="true" className={portfolioStyles.pillSkeleton} data-header-balance="" />
                  <HeaderLaunch />
                  <span className={styles.retry} data-header-wallet="" data-header-profile="">
                    <HeaderWalletFeedback error accountError={accountFailure.message} />
                    <KitButton aria-label="Retry loading account" onClick={accountFailure.retry} size="sm" variant="text">Retry</KitButton>
                  </span>
                </> : accountState === "guest" || accountState === "guest-pending" ? (
                  <>
                    <GuestSettings />
                    <HeaderLaunch />
                    <KitButtonLink {...headerSignInProps(signIn, accountState === "guest-pending")} size="sm" variant={signInLeads ? "primary" : "default"}>
                      Sign in
                    </KitButtonLink>
                  </>
                ) : money ?? <DesktopMoney switching={switchingWallet} />}
              </div>
            </DesktopAccount>
          </ProfileAnchor>
        </div>
      </div>
    </header>
  );
}

/** Blast mode is on, but a press on this page never trades. */
function KeptBlastMode() {
  const on = useStore(blastModeSwitch, (mode) => mode.on);
  const here = useHeaderExtras().buyMode;
  if (!on || here) return null;
  return <HoverTip belowQuote hint="Press to turn it off" say="Clicks trade on Home only">
    <KitButton aria-label="Turn off Blast mode" className={styles.kept} onClick={turnOffBlastMode} size="sm" variant="line">
      <BoltIcon /><span className={styles.keptWords}>Blast mode</span>
    </KitButton>
  </HoverTip>;
}

/** The shell owns the profile and actions. The portfolio slot supplies the active wallet. */
const DesktopAccount = createContext<DesktopHeaderProps["account"]>(null);

/** The keyboard was on a Launch link that this commit takes away. */
let launchHadFocus = false;

/**
 * The money beside Launch arrives with a new link of its own. The keyboard's place moves to it: React runs the old
 * link's cleanup while it still has the focus, then the new link's effect, in one commit.
 */
function useLaunchFocus() {
  const link = useRef<HTMLAnchorElement>(null);
  useLayoutEffect(() => {
    const own = link.current;
    if (launchHadFocus) own?.focus({ preventScroll: true });
    launchHadFocus = false;
    return () => {
      launchHadFocus = own !== null && document.activeElement === own;
      // No new link came with this commit: a later one must not take the focus.
      queueMicrotask(() => { launchHadFocus = false; });
    };
  }, []);
  return link;
}

/** Launch, left of the wallet in every state of the header. */
function HeaderLaunch() {
  const key = useHeaderExtras().railKeys?.launch;
  return <KitButtonLink ref={useLaunchFocus()} aria-label="Launch" aria-keyshortcuts={key && keyShortcuts(key)} className={clsx(styles.launch, toolbar.action)} data-header-launch=""
    href={LAUNCH_PATH} icon={<PlusIcon size={16} strokeWidth={3} />} size="sm">
    <span className={styles.launchWord}>Launch</span>
  </KitButtonLink>;
}

/**
 * The header's money: the balance, Launch, the wallet. A slot without its content yet holds its place, so nothing moves
 * when it comes.
 */
export function DesktopMoney({ switching = false, balance, wallet, children }: Readonly<{
  switching?: boolean;
  balance?: ReactNode;
  wallet?: ReactNode;
  /** A popover anchored elsewhere, such as Buy preset. */
  children?: ReactNode;
}>) {
  return <>
    {balance ?? <SkeletonRegion label={switching ? "Switching wallets" : "Loading wallet"}>
      <span className={portfolioStyles.pillSkeleton} data-header-balance="loading"><HeaderWalletSkeleton /></span>
    </SkeletonRegion>}
    {children}
    <HeaderLaunch />
    {wallet ?? <DesktopWalletSkeleton />}
  </>;
}

function DesktopWalletSkeleton() {
  const preview = useWalletPreview();
  return (
    <span data-header-wallet="loading" data-switch-address={preview.address}>
      <span className={styles.pending} data-header-profile="">
        <DesktopAccountFace />
        <HeaderWalletSkeleton text={preview.label} />
      </span>
    </span>
  );
}

function DesktopAccountFace() {
  const account = useContext(DesktopAccount);
  return (
    <span className={styles.face}>
      {account ? (
        <AccountFace card={account.avatarCard} size={26} src={account.avatar}><UserIcon /></AccountFace>
      ) : <HeaderPendingProfile />}
    </span>
  );
}

function HomeSettings() {
  const appearance = useContext(HomeAppearanceMenu);
  const { buyMode, onDisplay, displayKey, onHotkeys, railKeys } = useHeaderExtras();
  return <>
    {buyMode && <KitMenuItem icon={<BoltIcon />} aria-keyshortcuts={railKeys && keyShortcuts(railKeys.buyMode)} onClick={buyMode.toggle}>
      {buyMode.on ? "Exit Blast mode" : "Blast mode"}
    </KitMenuItem>}
    {onDisplay && <KitMenuItem icon={<EyeIcon />} aria-keyshortcuts={displayKey && keyShortcuts(displayKey)} onClick={onDisplay}>
      Display
    </KitMenuItem>}
    {appearance && <KitMenuItem icon={<SunIcon />} onClick={() => appearance("theme")}>Theme</KitMenuItem>}
    {onHotkeys && <KitMenuItem icon={<KeyboardIcon />} aria-keyshortcuts={railKeys && keyShortcuts(railKeys.help)} onClick={onHotkeys}>
      Keyboard shortcuts
    </KitMenuItem>}
    {appearance && <KitMenuItem icon={<BookIcon />} onClick={() => appearance("guide")}>Home guide</KitMenuItem>}
  </>;
}

function useAccountMenuTrigger() {
  const profile = useContext(ProfileAnchor);
  const keys = useHeaderExtras().railKeys;
  useShellAction("openAccountMenu", () => {
    profile?.current?.focus({ preventScroll: true });
    profile?.current?.click();
  });
  return { ref: profile, "aria-keyshortcuts": keys && keyShortcuts(keys.account) };
}

export function GuestSettings() {
  const trigger = useAccountMenuTrigger();
  const appearance = useContext(HomeAppearanceMenu);
  if (!appearance) return null;
  return <KitMenu>
    <KitMenuTrigger {...trigger} render={<KitButton size="sm" variant="text" aria-label="Home settings" title="Home settings" />}>•••</KitMenuTrigger>
    <KitMenuPopup aria-label="Home settings" className={clsx(kitSlots.accountMenu, styles.panel)}>
      <HomeSettings />
    </KitMenuPopup>
  </KitMenu>;
}

export function DesktopAccountMenu({ wallet, children }: Readonly<{
  wallet?: Readonly<{ label: string; description: string; title: string }>;
  children: (close: () => void) => ReactNode;
}>) {
  const account = useContext(DesktopAccount);
  const trigger = useAccountMenuTrigger();
  const id = useId();
  const [open, setOpen] = useState(false);
  const shown = account?.menuOpen ?? open;
  // Start on the active wallet so opening the menu never warms a different wallet.
  useLandFocus(shown, id, '.mm-i[aria-checked="true"], .mm-i[aria-expanded], .mm-i[href]');
  if (!account) return null;
  function change(open: boolean) {
    setOpen(open);
    account?.onMenuOpenChange?.(open);
  }
  return (
    <KitMenu highlightItemOnHover={false} onOpenChange={change} open={shown}>
      <KitMenuTrigger {...trigger}
        aria-label={wallet ? `Account, active wallet: ${wallet.label}` : "Account"}
        aria-description={wallet?.description}
        title={wallet?.title}
        data-header-profile=""
        data-header-wallet={wallet ? "" : undefined}
        className={clsx(styles.trigger, toolbar.action)}
        render={<DisclosureButton leadingIcon={<DesktopAccountFace />} size="chip">
          <span className={styles.label}>{wallet?.label ?? "Account"}</span>
          {wallet && <span aria-hidden="true" className={styles.suffix}>…{wallet.title.slice(-4)}</span>}
        </DisclosureButton>}
      />
      <KitMenuPopup aria-label="Account" aria-describedby={account.viewer?.callsign ? id + "-viewer" : undefined} className={clsx(kitSlots.accountMenu, styles.panel)} id={id} onKeyDown={preventMenuTypeahead}>
        <AccountIdentity href={account.profileHref} id={id + "-viewer"} viewer={account.viewer} />
        {children(() => change(false))}
        {account.menu.map((item) => (
          <KitMenuLinkItem href={item.href} icon={item.icon} key={item.label} onNavigate={profileSectionNavigate(item.href)} prefetch={item.prefetch}>{item.label}</KitMenuLinkItem>
        ))}
        <HomeSettings />
        {account.onQuickBuySettings ? (
          <KitMenuItem icon={<CoinsIcon />} onClick={account.onQuickBuySettings}>Quick Buy Settings</KitMenuItem>
        ) : null}
        {account.onLogOut ? <>
          <KitMenuSeparator />
          <KitMenuItem className={kitSlots.logOut} icon={<LogOutIcon />} onClick={account.onLogOut}>
            Log out
          </KitMenuItem>
        </> : null}
      </KitMenuPopup>
    </KitMenu>
  );
}

/** Reserve a row without exposing an unverified login or adding a focus target. */
export function PendingWalletRow() {
  return (
    <SkeletonRegion label="Checking linked wallet" className={styles.pendingRow}>
      <SkeletonBox className={styles.pendingMark} round />
      <span className={styles.pendingDetails}>
        <SkeletonBox className={styles.pendingName} />
        <SkeletonBox className={styles.pendingAddress} />
      </span>
    </SkeletonRegion>
  );
}

/** Keep the wallet tools in the same keyboard menu as Profile and Quick Buy Settings. */
export function WalletDisclosure({ count, label, mark, children, collapsed, defaultOpen = false }: Readonly<{
  count: number;
  label: string;
  mark: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  collapsed?: boolean;
}>) {
  const short = !collapsed && count <= 3;
  // A late linked session can grow an open list. Keep its focused row mounted until the menu closes.
  const [expanded, setExpanded] = useState(short || defaultOpen);
  return <>
    {!short && <BlastMenuItem aria-expanded={expanded} className={clsx(kitSlots.menuItem, styles.wallets)}
      closeOnClick={false} nativeButton onClick={() => setExpanded(open => !open)}
      render={<DisclosureButton leadingIcon={<WalletIcon size={14} strokeWidth={2} className={collapsed ? styles.sheetMark : undefined} />} size="chip" variant="ghost">
        <span>{count > 1 ? "Switch wallet" : "Your wallet"}</span>
        <span className={styles.current}>{mark}<span className={styles.label} title={label}>{label}</span></span>
      </DisclosureButton>} />}
    {(short || expanded) && children}
  </>;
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
    // The room, and each pill: a pill that widens in a room that does not (a late font) can wrap too. It answers for a
    // new pill in the same frame, once the page is laid out: asking here made the whole page lay itself out twice.
    const observer = new ResizeObserver(check);
    observer.observe(room);
    for (const item of room.querySelectorAll("[data-home-live-trade]")) observer.observe(item);
    return () => observer.disconnect();
  }, [box, pill]);
}

function describeTrade(buy: DesktopBuy) {
  const result = buy.sell && sellReturnLabel(buy.sellReturn);
  const details = [result && `Return on tokens sold ${result}`, buy.details, buy.fee].filter(Boolean);
  return { action: tradeAction(buy), details };
}

const buyVerb = ({ amount, presale }: DesktopBuy) => !presale ? "bought" : amount ? "put in" : "backed";

/** Without the amount when nobody can say it whole. */
function tradeAction({ amount, coin, presale, sell }: DesktopBuy) {
  if (sell) return `sold ${coin.name}${amount && ` for ${amount}`}`;
  if (presale) return amount ? `put ${amount} into ${coin.name}` : `backed ${coin.name}`;
  return `bought ${amount && `${amount} of `}${coin.name}`;
}

/** The pill for what is on show: a market event or a buy. */
function LivePill({ shown, onBlur, onFocus }: Readonly<{ shown: DesktopBuy | TickerHintView; onBlur: () => void; onFocus: (event: React.FocusEvent<HTMLAnchorElement>) => void }>) {
  return "kind" in shown ? <HintPill hint={shown} onBlur={onBlur} onFocus={onFocus} /> : <BuyPill buy={shown} onBlur={onBlur} onFocus={onFocus} />;
}

/** A market event in the pill: the same link, flash, roll and timer bar as a buy, with the event's line. */
function HintPill({ hint, onBlur, onFocus }: Readonly<{ hint: TickerHintView; onBlur: () => void; onFocus: (event: React.FocusEvent<HTMLAnchorElement>) => void }>) {
  const count = useArrivals(hint.id);
  const half = count % 2 ? "a" : "b";
  return (
    <Link
      aria-label={`${hintSentence(hint)}. Open ${hint.coin.symbol}`}
      className={clsx(kitSlots.ticker, styles.ticker)}
      data-home-live-trade=""
      data-fx={count ? `${hint.gold ? "gold" : "up"}-${half}` : ""}
      destinationCoin={{ ...hint.coin, address: hint.coin.toneKey }}
      href={hint.coin.href}
      onBlur={onBlur}
      onFocus={onFocus}
    >
      {/* A new key remounts the line, so its slide replays on every event. */}
      <TickerHintLine hint={hint} key={hint.id} place="desktop" roll={count ? half : null} />
      <BuyLifetime expiresAt={hint.expiresAt} />
    </Link>
  );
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
      destinationCoin={{ ...buy.coin, logo: buy.coin.logo ?? null, address: buy.coin.toneKey }}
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
          {buy.amount && <span className="tk-tx">for <b className={clsx("num", styles.sellAmount)}>{buy.amount}</b></span>}
          <SellReturn value={buy.sellReturn} />
        </> : <>
          <span className="tk-tx">
            <b className={clsx("tk-who", styles.who)} key={buy.who.name}>{buy.who.name}</b>{" "}
            {buyVerb(buy)}
            {buy.amount && <>{" "}<b className="num tk-amt">{buy.amount}</b></>}
          </span>
          {token}
        </>}
      </span>
      <BuyLifetime expiresAt={buy.expiresAt} />
    </Link>
  );
}
