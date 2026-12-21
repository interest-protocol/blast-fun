"use client";

import { useHeaderExtras } from "../../../header-extras.tsx";
import { HomeAppearanceMenu, HomeDisplay } from "#web/components/blast-ui/controls.ts";
import { KitMenuItem } from "../../../kit/KitPopover.tsx";
import { Delta } from "../../../kit/Delta.tsx";
import { walletLabel } from "./wallet-label.ts";
import type { PhoneWallet } from "./PhoneHeader.tsx";
import { BookIcon, EyeIcon, InfoIcon, SunIcon } from "../../../Icons.tsx";

import { type ReactNode, type RefObject, useContext, useId, useRef, useState } from "react";
import clsx from "clsx";
import { Menu } from "@base-ui/react/menu";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { RouteLink as Link } from "../../../NavigationLink.tsx";

import { focusModal } from "#web/components/ui-libraries/modal-focus.ts";
import { usePortalContainer } from "#web/components/ui-libraries/portal.ts";

import { KitSheet, KitSheetHeader, KitSheetPopup } from "../../../kit/KitSheet.tsx";
import { type ServiceHealthView, StatusDetails, StatusIcon } from "../../../ServiceStatus.tsx";
import { AudioMenu } from "../../../AudioMenu.tsx";
import { SettingsIcon } from "../../../kit/icons-overlay.tsx";
import { LEADERBOARD_PATH, profileCallsignOf, profileSectionNavigate, SETTINGS_PATH } from "../../../nav.ts";
import { LeaderboardIcon, SoundIcon } from "../../../kit/icons.tsx";
import { MORE_TOOLS } from "../../../more-tools.ts";
import { HeaderPendingProfile } from "../../../HeaderAccountSlots.tsx";
import { AccountIdentity } from "../AccountIdentity.tsx";
import type { ShellViewer } from "../../../shell-viewer.ts";
import { AccountFace, type AccountFaceCard } from "../AccountFace.tsx";
import { MenuBell, MenuBolt, PersonGlyph } from "./phone-icons.tsx";
import scrimStyles from "../../../kit/overlay-scrim.module.css";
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
  /**
   * The phone frame the menu floats in (kit.css places it from the frame's bottom right).
   * Defaults to the Blast UI root, which is the frame on the phone screen.
   */
  container?: HTMLElement | null;
}>;

/** Keep sound available to guests without exposing private profile links. */
export function PhoneProfileMenu({ actionsRef, wallets, service, portfolio, viewer, profileHref, notificationsHref, unread = false, avatar, avatarCard, open, onOpenChange, onQuickBuySettings, onSignIn, container, pending = false, switchingWallet = false }: PhoneProfileMenuProps) {
  const root = usePortalContainer();
  const identityId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [sheet, setSheet] = useState<"sound" | "service" | null>(null);
  const blocked = pending || switchingWallet;
  const className = `tab press m-pf ${styles.ball}`;
  const face = <ProfileBall avatar={avatar} avatarCard={avatarCard} pending={pending} unread={unread} />;
  if (blocked) {
    return <BoardAction surface="profileTab" aria-label={pending ? "Loading profile" : ownProfileLabel(unread)} className={styles.ball} data-header-profile="" disabled>{face}</BoardAction>;
  }
  return <>
    <Menu.Root actionsRef={actionsRef} onOpenChange={(next) => onOpenChange?.(next)} open={open}>
      <Menu.Trigger ref={trigger} aria-label={onSignIn ? "Profile menu" : ownProfileLabel(unread)} className={className} data-header-profile="">
        {face}
      </Menu.Trigger>
      <Menu.Portal container={container ?? root} ref={focusModal}>
        <Menu.Backdrop className={clsx("m-pm-scrim", scrimStyles.menuScrim)} />
        <Menu.Positioner className={styles.place}>
          <Menu.Popup aria-label="Profile menu" aria-describedby={!onSignIn && viewer?.callsign ? identityId : undefined} className="k-glass-thick is-solid m-pm" data-kit="">
            <ProfileEntry identityId={identityId} onSignIn={onSignIn} portfolio={portfolio} profileHref={profileHref} viewer={viewer} />
            {!onSignIn && wallets}
            <MenuLink href={LEADERBOARD_PATH} icon={<LeaderboardIcon />} label="Leaderboard" />
            {MORE_TOOLS.map(({ href, Icon, label }) => <MenuLink href={href} icon={<Icon />} key={href} label={label} />)}
            {!onSignIn && <AccountLinks profileHref={profileHref} notificationsHref={notificationsHref} unread={unread} onQuickBuySettings={onQuickBuySettings} />}
            <AppearanceItems />
            <Menu.Item aria-haspopup="dialog" className="m-pm-i press" closeOnClick onClick={() => setSheet("sound")}>
              <SoundIcon size={20} />
              <span className="t">Sound</span>
            </Menu.Item>
            {service && <KitMenuItem aria-haspopup="dialog" aria-label={`Service status: ${service.label}`} className="m-pm-i" onClick={() => setSheet("service")}>
              <InfoIcon />
              <span className="t">Service status</span>
              <StatusIcon pending={service.pending} tone={service.tone} corner={false} />
            </KitMenuItem>}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
    <AudioMenu profile={{ open: sheet === "sound", onOpenChange: next => setSheet(next ? "sound" : null), trigger }} />
    {service && <KitSheet open={sheet === "service"} onOpenChange={next => setSheet(next ? "service" : null)}>
      <KitSheetPopup finalFocus={trigger}>
        <KitSheetHeader title="Service status" icon={<StatusIcon pending={service.pending} tone={service.tone} corner={false} />} />
        <StatusDetails status={service} />
      </KitSheetPopup>
    </KitSheet>}
  </>;
}

function ProfileEntry({ identityId, onSignIn, portfolio, profileHref, viewer }: Pick<PhoneProfileMenuProps, "onSignIn" | "portfolio" | "profileHref" | "viewer"> & { identityId: string }) {
  return <>
    {!onSignIn && <AccountIdentity href={profileHref} id={identityId} viewer={viewer} />}
    {portfolio && <PortfolioItem {...portfolio} />}
    {onSignIn ? (
      <Menu.Item aria-haspopup="dialog" className="m-pm-i press" closeOnClick onClick={onSignIn}>
        <PersonGlyph size={20} />
        <span className="t">Sign in</span>
      </Menu.Item>
    ) : profileHref && !viewer?.callsign ? <MenuLink href={profileHref} icon={<PersonGlyph size={20} />} label="Profile" prefetch /> : null}
  </>;
}

function AccountLinks({ profileHref, notificationsHref, unread, onQuickBuySettings }: Pick<PhoneProfileMenuProps, "profileHref" | "notificationsHref" | "unread" | "onQuickBuySettings">) {
  return <>
    {notificationsHref ? <MenuLink href={notificationsHref} icon={<MenuBell />} label="Notifications" unread={unread} /> : null}
    {onQuickBuySettings ? (
      <Menu.Item aria-haspopup="dialog" className="m-pm-i press" closeOnClick onClick={onQuickBuySettings}>
        <MenuBolt />
        <span className="t">Quick Buy Settings</span>
      </Menu.Item>
    ) : null}
    <MenuLink href={profileHref && profileCallsignOf(profileHref) ? profileHref + "#settings" : SETTINGS_PATH} icon={<SettingsIcon size={20} />} label="Settings" />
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
        {pending ? <HeaderPendingProfile /> : <AccountFace card={avatarCard} size={24} src={avatar}><PersonGlyph size={15} /></AccountFace>}
      </span>
      {unread && !pending ? <span aria-hidden="true" className={styles.alert} /> : null}
    </>
  );
}

function MenuLink({ href, icon, label, prefetch, unread }: Readonly<{
  href: string;
  icon: ReactNode;
  label: string;
  prefetch?: boolean;
  unread?: boolean;
}>) {
  return (
    <Menu.LinkItem aria-label={unread ? label + ", unread" : label} className="m-pm-i press" closeOnClick render={<Link href={href} onNavigate={profileSectionNavigate(href)} prefetch={prefetch} />}>
      {icon}
      <span className="t">{label}</span>
      {unread ? <span aria-hidden="true" className="tdot" /> : null}
    </Menu.LinkItem>
  );
}

function PortfolioItem(portfolio: NonNullable<PhoneProfileMenuProps["portfolio"]>) {
  return <KitMenuItem aria-haspopup="dialog" aria-label={walletLabel(portfolio.wallet)}
    className="m-pm-i" onClick={portfolio.onWallet}>
    <span className="t">Portfolio</span>
    <strong className="num">{portfolio.wallet.value ?? "—"}{portfolio.wallet.hasUnpricedAssets ? "*" : null}</strong>
    {portfolio.wallet.today && <Delta dir={portfolio.wallet.today.dir} text={portfolio.wallet.today.text} />}
  </KitMenuItem>;
}

function AppearanceItems() {
  const display = useContext(HomeDisplay);
  const { onDisplay } = useHeaderExtras();
  const openDisplay = display ? () => display.setOpen(true) : onDisplay;
  const appearance = useContext(HomeAppearanceMenu);
  return <>
    {openDisplay && <KitMenuItem className="m-pm-i" onClick={openDisplay}>
      <EyeIcon /><span className="t">Display</span>
    </KitMenuItem>}
    {appearance && <>
      <KitMenuItem className="m-pm-i" onClick={() => appearance("theme")}>
        <SunIcon /><span className="t">Theme</span>
      </KitMenuItem>
      <KitMenuItem className="m-pm-i" onClick={() => appearance("guide")}>
        <BookIcon /><span className="t">Home guide</span>
      </KitMenuItem>
    </>}
  </>;
}
