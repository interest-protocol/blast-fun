"use client";

import { Menu } from "@base-ui/react/menu";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { RouteLink as Link } from "../../../NavigationLink.tsx";

import { usePortalContainer } from "#web/components/ui-libraries/portal.ts";

import { HeaderPendingProfile } from "../../../HeaderAccountSlots.tsx";
import { AccountFace, type AccountFaceCard } from "../AccountFace.tsx";
import { MenuBell, MenuBolt, PersonGlyph } from "./phone-icons.tsx";
import styles from "./PhoneProfileMenu.module.css";

export type PhoneProfileMenuProps = Readonly<{
  profileHref: string;
  /** The notifications page; the menu carries its row, which the phone header's bell left to it. */
  notificationsHref?: string;
  /** Unread notifications: a pink dot on the row and on the ball, which is visible with the menu shut. */
  unread?: boolean;
  /** The reader's own picture; the person glyph stands in without one. */
  avatar?: string | null;
  avatarCard?: AccountFaceCard;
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

/**
 * The tab bar's profile ball and the menu it opens above the bar: Profile, Notifications
 * (which left the phone header's bell, Jose 2026-12-11) and Quick Buy settings. The ball
 * carries the unread dot, so a shut menu still says there is something new.
 */
export function PhoneProfileMenu({ profileHref, notificationsHref, unread = false, avatar, avatarCard, open, onOpenChange, onQuickBuySettings, onSignIn, container, pending = false, switchingWallet = false }: PhoneProfileMenuProps) {
  const root = usePortalContainer();
  const blocked = pending || switchingWallet;
  const className = `tab press m-pf ${styles.ball}`;
  const face = <ProfileBall avatar={avatar} avatarCard={avatarCard} pending={pending} unread={unread} />;
  if (blocked || onSignIn) {
    return (
      <BoardAction surface="profileTab" aria-haspopup={onSignIn ? "dialog" : undefined} aria-label={pending ? "Loading profile" : onSignIn ? "Sign in to your profile" : ownProfileLabel(unread)} className={styles.ball} data-header-profile="" disabled={blocked} onClick={onSignIn}>
        {face}
      </BoardAction>
    );
  }
  return (
    <Menu.Root onOpenChange={(next) => onOpenChange?.(next)} open={open}>
      <Menu.Trigger aria-label={ownProfileLabel(unread)} className={className} data-header-profile="">
        {face}
      </Menu.Trigger>
      <Menu.Portal container={container ?? root}>
        <Menu.Backdrop className="m-pm-scrim" />
        <Menu.Positioner className={styles.place}>
          <Menu.Popup aria-label="Profile menu" className="k-glass-thick m-pm" data-kit="">
            <Menu.LinkItem className="m-pm-i press" closeOnClick render={<Link href={profileHref} />}>
              <PersonGlyph size={20} />
              <span className="t">Profile</span>
            </Menu.LinkItem>
            {notificationsHref ? <NotificationsRow href={notificationsHref} unread={unread} /> : null}
            {onQuickBuySettings ? (
              <Menu.Item aria-haspopup="dialog" className="m-pm-i press" closeOnClick onClick={onQuickBuySettings}>
                <MenuBolt />
                <span className="t">Quick Buy settings</span>
              </Menu.Item>
            ) : null}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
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

/** The Notifications row, which the phone header's bell left to this menu (Jose, 2026-12-11). */
function NotificationsRow({ href, unread }: Readonly<{ href: string; unread: boolean }>) {
  return (
    <Menu.LinkItem aria-label={unread ? "Notifications, unread" : "Notifications"} className="m-pm-i press" closeOnClick render={<Link href={href} />}>
      <MenuBell />
      <span className="t">Notifications</span>
      {unread ? <span aria-hidden="true" className="tdot" /> : null}
    </Menu.LinkItem>
  );
}
