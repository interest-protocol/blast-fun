"use client";

import { Button } from "@base-ui/react/button";
import { Menu } from "@base-ui/react/menu";
import Link from "next/link";

import { usePortalContainer } from "#web/components/ui-libraries/portal.ts";

import { PAY_COIN_ICON, type PayCoin } from "../../../kit/icons-coin.tsx";
import { AccountFace, type AccountFaceCard } from "../AccountFace.tsx";
import { MenuBolt, PersonGlyph } from "./phone-icons.tsx";
import styles from "./PhoneProfileMenu.module.css";

export type PhoneProfileMenuProps = Readonly<{
  profileHref: string;
  /** The reader's own picture; the person glyph stands in without one. */
  avatar?: string | null;
  avatarCard?: AccountFaceCard;
  /** The quick-buy amount every bolt spends, shown in the menu; red when the wallet holds less. */
  quickBuy: Readonly<{ amount: string; coin: PayCoin; low: boolean }>;
  /** Opens the quick-buy amount sheet. The menu closes first. */
  onQuickBuy: () => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /**
   * The phone frame the menu floats in (kit.css places it from the frame's bottom right).
   * Defaults to the Blast UI root, which is the frame on the phone screen.
   */
  container?: HTMLElement | null;
}>;

/**
 * The tab bar's profile ball and the small menu it opens above the bar: Profile, and the
 * quick-buy amount with its coin. Base UI gives the menu roles, arrow keys, Escape and focus return.
 */
export function PhoneProfileMenu({ profileHref, avatar, avatarCard, quickBuy, onQuickBuy, open, onOpenChange, container }: PhoneProfileMenuProps) {
  const root = usePortalContainer();
  return (
    <Menu.Root onOpenChange={(next) => onOpenChange?.(next)} open={open}>
      <Menu.Trigger aria-label="Your profile" className={`tab press m-pf ${styles.ball}`}>
        <span aria-hidden="true" className={styles.face}><AccountFace card={avatarCard} size={24} src={avatar}><PersonGlyph size={15} /></AccountFace></span>
        <b aria-hidden="true" className="tab-w">You</b>
      </Menu.Trigger>
      <Menu.Portal container={container ?? root}>
        <Menu.Backdrop className="m-pm-scrim" />
        <Menu.Positioner className={styles.place}>
          <Menu.Popup aria-label="Profile menu" className="k-glass-thick m-pm" data-kit="">
            <Menu.LinkItem className="m-pm-i press" closeOnClick render={<Link href={profileHref} />}>
              <PersonGlyph size={20} />
              <span className="t">Profile</span>
            </Menu.LinkItem>
            <Menu.Item aria-haspopup="dialog" aria-label={`Quick buy amount, ${quickBuy.amount} ${quickBuy.coin}. Change`} className="m-pm-i press"
              data-low={quickBuy.low ? "true" : "false"} nativeButton onClick={onQuickBuy} render={<Button />}>
              <MenuBolt />
              <span className="t">Quick buy</span>
              <span className="v">
                <span className="n num">{quickBuy.amount}</span>
                {/* eslint-disable-next-line @next/next/no-img-element -- a 16 px local coin mark, as the board draws it */}
                <img alt="" src={PAY_COIN_ICON[quickBuy.coin]} />
                <span>{quickBuy.coin}</span>
              </span>
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
