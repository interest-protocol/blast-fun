"use client";

import { Menu } from "@base-ui/react/menu";
import { RouteLink as Link } from "../../../NavigationLink.tsx";

import { usePortalContainer } from "#web/components/ui-libraries/portal.ts";

import { HeaderPendingProfile } from "../../../HeaderAccountSlots.tsx";
import { AccountFace, type AccountFaceCard } from "../AccountFace.tsx";
import { MenuBolt, PersonGlyph } from "./phone-icons.tsx";
import styles from "./PhoneProfileMenu.module.css";

export type PhoneProfileMenuProps = Readonly<{
  profileHref: string;
  /** The reader's own picture; the person glyph stands in without one. */
  avatar?: string | null;
  avatarCard?: AccountFaceCard;
  open?: boolean;
  pending?: boolean;
  switchingWallet?: boolean;
  onQuickBuySettings?: () => void;
  onOpenChange?: (open: boolean) => void;
  /**
   * The phone frame the menu floats in (kit.css places it from the frame's bottom right).
   * Defaults to the Blast UI root, which is the frame on the phone screen.
   */
  container?: HTMLElement | null;
}>;

/**
 * The tab bar's profile ball and the menu it opens above the bar.
 */
export function PhoneProfileMenu({ profileHref, avatar, avatarCard, open, onOpenChange, onQuickBuySettings, container, pending = false, switchingWallet = false }: PhoneProfileMenuProps) {
  const root = usePortalContainer();
  const blocked = pending || switchingWallet;
  return (
    <Menu.Root onOpenChange={(next) => onOpenChange?.(next)} open={!blocked && open}>
      <Menu.Trigger aria-label={pending ? "Loading profile" : "Your profile"} data-header-profile="" disabled={blocked} className={`tab press m-pf ${styles.ball}`}>
        <span aria-hidden="true" className={styles.face}>{pending ? <HeaderPendingProfile /> : <AccountFace card={avatarCard} size={24} src={avatar}><PersonGlyph size={15} /></AccountFace>}</span>
      </Menu.Trigger>
      <Menu.Portal container={container ?? root}>
        <Menu.Backdrop className="m-pm-scrim" />
        <Menu.Positioner className={styles.place}>
          <Menu.Popup aria-label="Profile menu" className="k-glass-thick is-solid m-pm" data-kit="">
            <Menu.LinkItem className="m-pm-i press" closeOnClick render={<Link href={profileHref} />}>
              <PersonGlyph size={20} />
              <span className="t">Profile</span>
            </Menu.LinkItem>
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
