"use client";

import { useHeaderExtras } from "../../../header-extras.tsx";
import { HomeAppearanceMenu, HomeDisplay } from "#web/components/blast-ui/controls.ts";
import { KitMenuSeparator } from "../../../kit/KitPopover.tsx";
import { Delta } from "../../../kit/Delta.tsx";
import { walletLabel } from "./wallet-label.ts";
import { totalNote } from "../../../portfolio.ts";
import { NO_VALUE } from "@blast/core/lib/format.ts";
import type { PhoneWallet } from "./PhoneHeader.tsx";
import { BellIcon, BookIcon, CoinsIcon, EyeIcon, InfoIcon, LeaderboardIcon, PieIcon, SlidersIcon, SoundIcon, SunIcon, UserIcon } from "../../../Icons.tsx";

import { type ReactNode, type RefObject, useContext, useId, useRef, useState } from "react";
import clsx from "clsx";
import { Menu } from "@base-ui/react/menu";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { RouteLink as Link } from "../../../NavigationLink.tsx";

import { KitMenuSheet, KitMenuSheetPopup, KitSheet, KitSheetHeader, KitSheetPopup } from "../../../kit/KitSheet.tsx";
import { type ServiceHealthView, StatusDetails, StatusIcon } from "../../../ServiceStatus.tsx";
import { AudioMenu } from "../../../AudioMenu.tsx";
import { BlastMenuTrigger } from "../../../BlastMenu.tsx";
import { LEADERBOARD_PATH, profileCallsignOf, profileSectionNavigate, SETTINGS_PATH, TRADE_PATH } from "../../../nav.ts";
import { MORE_TOOLS } from "../../../more-tools.ts";
import { useDisplayFromMenu, useShellAction, useShellActions } from "../../../shell-actions.tsx";
import { HeaderPendingProfile } from "../../../HeaderAccountSlots.tsx";
import { AccountIdentity } from "../AccountIdentity.tsx";
import type { ShellViewer } from "../../../shell-viewer.ts";
import { AccountFace, type AccountFaceCard } from "../AccountFace.tsx";
import styles from "./PhoneProfileMenu.module.css";

export type PhoneProfileActions = Menu.Root.Actions;

export type PhoneProfileMenuProps = Readonly<{
  wallets?: ReactNode;
  actionsRef?: RefObject<PhoneProfileActions | null>;
  service?: ServiceHealthView;
  portfolio?: { wallet: PhoneWallet; onWallet: () => void };
  profileHref?: string;
  /** The notifications page; the menu carries its row, which the phone header's bell left to it. */
  notificationsHref?: string;
  /** Unread notifications: a pink dot on the row and on the ball, which is visible with the menu shut. */
  unread?: boolean;
  /** The reader's own picture; the person glyph stands in without one. */
  avatar?: string | null;
  avatarCard?: AccountFaceCard;
  viewer?: ShellViewer;
  open?: boolean;
  pending?: boolean;
  switchingWallet?: boolean;
  onSignIn?: () => void;
  onQuickBuySettings?: () => void;
  onOpenChange?: (open: boolean) => void;
}>;

/**
 * The Profile tab's menu, as a sheet from the bottom edge like Swap and the wallet: it spans the screen,
 * covers the tab bar and pulls down to close. The account, its money and its wallet are plain rows on
 * top; under the line the places are tiles, three to a row, and the settings one strip, so the menu fits a phone
 * without scrolling. A setting opens its own sheet, whose Back opens this menu again. It keeps sound
 * available to guests without exposing private profile links.
 */
export function PhoneProfileMenu({ actionsRef, wallets, service, portfolio, viewer, profileHref, notificationsHref, unread = false, avatar, avatarCard, open, onOpenChange, onQuickBuySettings, onSignIn, pending = false, switchingWallet = false }: PhoneProfileMenuProps) {
  const identityId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [sheet, setSheet] = useState<"sound" | "service" | null>(null);
  const [shown, setShown] = useState(false);
  const change = (next: boolean) => {
    setShown(next);
    onOpenChange?.(next);
  };
  const back = () => {
    setSheet(null);
    change(true);
  };
  useShellAction("openProfileMenu", back);
  const blocked = pending || switchingWallet;
  // The menu and its sheets leave with their account; the next account's start shut.
  if (blocked && (shown || sheet)) {
    setShown(false);
    setSheet(null);
  }
  const className = `tab press m-pf ${styles.ball}`;
  const face = <ProfileBall avatar={avatar} avatarCard={avatarCard} pending={pending} unread={unread} />;
  if (blocked) {
    return <BoardAction surface="profileTab" aria-label={pending ? "Loading profile" : ownProfileLabel(unread)} className={styles.ball} data-header-profile="" disabled>{face}</BoardAction>;
  }
  return <>
    <KitMenuSheet actionsRef={actionsRef} onOpenChange={change} open={open ?? shown}>
      <BlastMenuTrigger ref={trigger} aria-label={onSignIn ? "Profile menu" : ownProfileLabel(unread)} className={className} data-header-profile="">
        {face}
      </BlastMenuTrigger>
      <KitMenuSheetPopup aria-label="Profile menu" aria-describedby={!onSignIn && viewer?.callsign ? identityId : undefined} className={clsx("m-pm", styles.sheet)}>
        <div className={styles.rows}>
          <ProfileEntry identityId={identityId} onSignIn={onSignIn} portfolio={portfolio} profileHref={profileHref} viewer={viewer} />
          {!onSignIn && wallets}
        </div>
        <KitMenuSeparator />
        <div className={styles.tiles}>
          <Places guest={Boolean(onSignIn)} notificationsHref={notificationsHref} onQuickBuySettings={onQuickBuySettings} profileHref={profileHref} unread={unread} />
        </div>
        <div className={styles.strip}>
          <AppearanceItems />
          <MenuButton icon={<SoundIcon size={20} />} label="Sound" onClick={() => setSheet("sound")} />
          {service && <MenuButton aria-label={`Service status: ${service.label}`} icon={<InfoIcon />} label="Status" mark={<StatusIcon pending={service.pending} tone={service.tone} />} onClick={() => setSheet("service")} />}
        </div>
      </KitMenuSheetPopup>
    </KitMenuSheet>
    <AudioMenu profile={{ open: sheet === "sound", onOpenChange: next => setSheet(next ? "sound" : null), onBack: back, trigger }} />
    {service && <KitSheet open={sheet === "service"} onOpenChange={next => setSheet(next ? "service" : null)}>
      <KitSheetPopup finalFocus={trigger}>
        <KitSheetHeader onBack={back} title="Service status" icon={<StatusIcon pending={service.pending} tone={service.tone} />} />
        <StatusDetails status={service} />
      </KitSheetPopup>
    </KitSheet>}
  </>;
}

function ProfileEntry({ identityId, onSignIn, portfolio, profileHref, viewer }: Pick<PhoneProfileMenuProps, "onSignIn" | "portfolio" | "profileHref" | "viewer"> & { identityId: string }) {
  return <>
    {!onSignIn && <AccountIdentity className={styles.account} href={profileHref} id={identityId} viewer={viewer} />}
    {portfolio && <PortfolioItem {...portfolio} />}
    {onSignIn ? (
      <MenuButton icon={<UserIcon size={20} />} label="Sign in" onClick={onSignIn} />
    ) : profileHref && !viewer?.callsign ? <MenuLink href={profileHref} icon={<UserIcon size={20} />} label="Profile" prefetch /> : null}
  </>;
}

function Places({ guest, notificationsHref, onQuickBuySettings, profileHref, unread }: Pick<PhoneProfileMenuProps, "notificationsHref" | "onQuickBuySettings" | "profileHref" | "unread"> & { guest: boolean }) {
  const settings = profileHref && profileCallsignOf(profileHref) ? profileHref + "#settings" : SETTINGS_PATH;
  return <>
    {!guest && notificationsHref ? <MenuLink href={notificationsHref} icon={<BellIcon size={20} />} label="Signals" unread={unread} /> : null}
    {!guest && onQuickBuySettings ? (
      <MenuButton icon={<CoinsIcon size={20} />} label="Buy preset" onClick={onQuickBuySettings} />
    ) : null}
    <MenuLink href={LEADERBOARD_PATH} icon={<LeaderboardIcon />} label="Leaderboard" />
    {/* The whole page, not only its outline: a tool's page holds no reader's data and no price, so it may open from memory. */}
    {MORE_TOOLS.map(({ href, Icon, label }) => <MenuLink href={href} icon={<Icon />} key={href} label={label} prefetch />)}
    {!guest && <MenuLink href={settings} icon={<SlidersIcon size={20} />} label="Settings" />}
  </>;
}

/** The ball's spoken name: the dot it draws is never the only word for unread notifications. */
function ownProfileLabel(unread: boolean): string {
  return unread ? "Your profile, unread notifications" : "Your profile";
}

/** The ball itself: the reader's face, with the unread dot while the menu is shut. */
function ProfileBall({ avatar, avatarCard, pending, unread }: Pick<PhoneProfileMenuProps, "avatar" | "avatarCard"> & Readonly<{ pending: boolean; unread: boolean }>) {
  return (
    <>
      <span aria-hidden="true" className={styles.face}>
        {pending ? <HeaderPendingProfile /> : <AccountFace card={avatarCard} size={24} src={avatar}><UserIcon size={15} /></AccountFace>}
      </span>
      {unread && !pending ? <span aria-hidden="true" className={styles.alert} /> : null}
    </>
  );
}

/** The item's name, with its mark beside it. */
function Word({ label, mark }: Readonly<{ label: string; mark?: ReactNode }>) {
  const word = <span className="t">{label}</span>;
  return mark ? <span className={styles.word}>{word}{mark}</span> : word;
}

/** An item that opens its own sheet. */
function MenuButton({ icon, label, mark, children, ...item }: Readonly<{
  icon: ReactNode;
  label: string;
  onClick: () => void;
  /** Beside the word, such as the status light. */
  mark?: ReactNode;
  /** A row's figures, at its far edge. */
  children?: ReactNode;
  "aria-label"?: string;
}>) {
  return <Menu.Item {...item} aria-haspopup="dialog" className="m-pm-i press" closeOnClick>{icon}<Word label={label} mark={mark} />{children}</Menu.Item>;
}

function MenuLink({ href, icon, label, said = label, prefetch, unread, children }: Readonly<{
  href: string;
  icon: ReactNode;
  label: string;
  /** What a screen reader hears, when the row has more than its name. */
  said?: string;
  prefetch?: boolean;
  unread?: boolean;
  /** A row's figures, at its far edge. */
  children?: ReactNode;
}>) {
  return (
    <Menu.LinkItem aria-label={unread ? said + ", unread" : said} className="m-pm-i press" closeOnClick render={<Link href={href} onNavigate={profileSectionNavigate(href)} prefetch={prefetch} />}>
      {icon}
      <Word label={label} mark={unread ? <span aria-hidden="true" className="tdot" /> : null} />
      {children}
    </Menu.LinkItem>
  );
}

function PortfolioItem(portfolio: NonNullable<PhoneProfileMenuProps["portfolio"]>) {
  const figures = <>
    <strong className="num">{portfolio.wallet.value ?? NO_VALUE}{totalNote(portfolio.wallet) ? "*" : null}</strong>
    {portfolio.wallet.today && <Delta dir={portfolio.wallet.today.dir} text={portfolio.wallet.today.text} />}
  </>;
  // One name, one place: with a Portfolio page this row opens it, and the header's total keeps the quick look.
  if (TRADE_PATH) return <MenuLink href={TRADE_PATH} icon={<PieIcon />} label="Portfolio" said={walletLabel(portfolio.wallet)}>{figures}</MenuLink>;
  return <MenuButton aria-label={walletLabel(portfolio.wallet)} icon={<PieIcon />} label="Portfolio" onClick={portfolio.onWallet}>{figures}</MenuButton>;
}

function AppearanceItems() {
  const run = useShellActions();
  const [, setFromMenu] = useDisplayFromMenu();
  const display = useContext(HomeDisplay);
  const { onDisplay } = useHeaderExtras();
  const openDisplay = display ? () => display.setOpen(true) : onDisplay;
  const appearance = useContext(HomeAppearanceMenu);
  return <>
    {openDisplay && <MenuButton icon={<EyeIcon />} label="Display" onClick={() => { setFromMenu(true); openDisplay(); }} />}
    {appearance && <>
      <MenuButton icon={<SunIcon />} label="Theme" onClick={() => appearance("theme", () => run("openProfileMenu"))} />
      <MenuButton aria-label="Home guide" icon={<BookIcon />} label="Guide" onClick={() => appearance("guide")} />
    </>}
  </>;
}
