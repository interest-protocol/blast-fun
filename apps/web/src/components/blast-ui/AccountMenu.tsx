"use client";

import clsx from "clsx";
import Link from "next/link";
import type { ReactNode } from "react";

import styles from "./AppShell.module.css";
import { BlastMenu, BlastMenuItem, BlastMenuLinkItem, type MenuHandle } from "./BlastMenu";
import { ChevronIcon, VerifiedBadge } from "./Icons";
import { accountMenuPlacement } from "./menu-placement.ts";
import { themeLabel, type ThemeSetting } from "./prefs";
import type { ShellViewer } from "./shell-viewer";
import { ShellAvatar } from "./ShellAvatar";

export const ACCOUNT_MENU_ID = "blast-account-menu";

/**
 * The account menu (FEATURE-MAP §1.4; OA-41's `accountMenuHTML`, oa41
 * 8831–8839) on base-ui's `Menu` (`BlastMenu`): the viewer's row (`@handle ·
 * View profile` and a chevron, to their profile), Invites, Settings
 * ("Notifications, privacy, wallets"; it left the rail and the tab bar),
 * Appearance (cycles System → Light → Dark and stays open, as the gate's
 * does), and Log out. On a phone it also carries Notifications, which the
 * header's bell leaves to this menu (Jose, 2026-12-11). Words only: no dividers or item icons (2026-11-14
 * design pass), and Log out does not repeat the handle the first row shows.
 * Its trigger is the top bar's avatar (`AppShell`), detached through `handle`.
 */
export function AccountMenu({
  handle,
  children,
  viewer,
  theme,
  onProfile,
  onSettings,
  onInvites,
  onCycleTheme,
  onLogOut,
  notifications,
}: Readonly<{
  handle: MenuHandle<undefined>;
  children?: ReactNode;
  viewer: ShellViewer | null;
  theme: ThemeSetting;
  onProfile: () => void;
  onSettings: () => void;
  onInvites: () => void;
  onCycleTheme: (origin: HTMLElement) => void;
  onLogOut: () => void;
  /** Phone-only Notifications row: on a phone the bell leaves the header for this menu. */
  notifications?: Readonly<{ count: number; href: string }> | null;
}>) {
  if (viewer === null) return null;
  const handleText = viewer.callsign ? `@${viewer.callsign}` : null;
  return (
    <BlastMenu
      className={clsx(styles.menu, styles.accountMenu)}
      handle={handle}
      id={ACCOUNT_MENU_ID}
      label="Account"
      placement={accountMenuPlacement}
      // Keyboard closes return to the avatar; pointer closes keep the clicked target's focus.
      finalFocus={(closeType) => closeType === "keyboard"}
    >
      <BlastMenuItem nativeButton aria-label={`View ${handleText ?? "your"} profile`} className={clsx(styles.mitem, styles.acctMe)} onClick={onProfile} render={<button type="button" />}>
        <ShellAvatar size={40} viewer={viewer} />
        <span className={styles.mtext}>
          <b>
            <span className="nm">{viewer.displayName ?? viewer.callsign ?? "Your account"}</span>
            {viewer.verified ? <VerifiedBadge className="verified" /> : null}
          </b>
          <span>{handleText ?? "View profile"}</span>
        </span>
        <ChevronIcon />
      </BlastMenuItem>
      {children}
      {notifications ? (
        <BlastMenuLinkItem
          aria-label={notifications.count > 0 ? `Notifications, ${notifications.count} unread` : "Notifications"}
          className={clsx(styles.mitem, styles.acctAlerts)}
          closeOnClick
          render={<Link href={notifications.href} />}
        >
          <span className={styles.mtext}>
            <b>Notifications</b>
          </span>
          {notifications.count > 0 ? (
            <em aria-hidden="true" className={styles.acctAlertCount}>{notifications.count > 99 ? "99+" : notifications.count}</em>
          ) : null}
        </BlastMenuLinkItem>
      ) : null}
      <BlastMenuItem nativeButton className={styles.mitem} onClick={onInvites} render={<button type="button" />}>
        <span className={styles.mtext}><b>Invites</b></span>
      </BlastMenuItem>
      <BlastMenuItem nativeButton className={styles.mitem} onClick={onSettings} render={<button type="button" />}>
        <span className={styles.mtext}>
          <b>Settings</b>
        </span>
      </BlastMenuItem>
      <BlastMenuItem
        nativeButton
        className={styles.mitem}
        closeOnClick={false}
        onClick={(event) => onCycleTheme(event.currentTarget)}
        render={<button type="button" />}
      >
        <span className={styles.mtext}>
          <b>Appearance</b>
          <span>{themeLabel(theme)}</span>
        </span>
      </BlastMenuItem>
      <BlastMenuItem nativeButton className={clsx(styles.mitem, styles.danger)} onClick={onLogOut} render={<button type="button" />}>
        Log out
      </BlastMenuItem>
    </BlastMenu>
  );
}
