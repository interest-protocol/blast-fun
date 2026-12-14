"use client";

import { uiSlots } from "#web/components/blast-ui/control-classes.ts";
import clsx from "clsx";
import type { ReactNode } from "react";

import styles from "./AppShell.module.css";
import { BlastMenu, BlastMenuItem, type MenuHandle } from "./BlastMenu";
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
 * does), and Log out. Words only: no dividers or item icons (2026-11-14
 * design pass), and Log out does not repeat the handle the first row shows.
 * Its trigger is the top bar's avatar (`AppShell`), detached through `handle`.
 */
export function AccountMenu({
  handle,
  children,
  viewer,
  switchingWallet = false,
  theme,
  onProfile,
  onSettings,
  onSound,
  onInvites,
  onCycleTheme,
  onFeedback,
  onLogOut,
  onOpen,
}: Readonly<{
  handle: MenuHandle<undefined>;
  children?: ReactNode;
  viewer: ShellViewer | null;
  switchingWallet?: boolean;
  theme: ThemeSetting;
  onProfile: () => void;
  onSettings: () => void;
  onSound?: () => void;
  onInvites: () => void;
  onCycleTheme: (origin: HTMLElement) => void;
  onFeedback: () => void;
  onLogOut: () => void;
  onOpen?: () => void;
}>) {
  if (!viewer && !onSound) return null;
  const handleText = viewer?.callsign ? `@${viewer.callsign}` : null;
  return (
    <BlastMenu
      className={clsx(styles.menu, styles.accountMenu)}
      handle={handle}
      id={ACCOUNT_MENU_ID}
      label="Account"
      onOpenChange={viewer && onOpen ? (open) => { if (open) onOpen(); } : undefined}
      placement={accountMenuPlacement}
      // Keyboard closes return to the avatar; pointer closes keep the clicked target's focus.
      finalFocus={(closeType) => closeType === "keyboard"}
    >
      {viewer ? <>
        <BlastMenuItem nativeButton aria-label={`View ${handleText ?? "your"} profile`} className={clsx(styles.mitem, styles.acctMe)} disabled={switchingWallet} onClick={onProfile} render={<button type="button" />}>
          <ShellAvatar size={40} viewer={viewer} />
          <span className={styles.mtext}>
            <b>
              <span className="nm">{viewer.displayName ?? viewer.callsign ?? "Your account"}</span>
              {viewer.verified ? <VerifiedBadge className={uiSlots.verified} /> : null}
            </b>
            <span>{handleText ?? "View profile"}</span>
          </span>
          <ChevronIcon />
        </BlastMenuItem>
        {children}
        <BlastMenuItem nativeButton className={styles.mitem} disabled={switchingWallet} onClick={onInvites} render={<button type="button" />}>
          <span className={styles.mtext}><b>Invites</b></span>
        </BlastMenuItem>
        <BlastMenuItem nativeButton className={styles.mitem} disabled={switchingWallet} onClick={onSettings} render={<button type="button" />}>
          <span className={styles.mtext}>
            <b>Settings</b>
          </span>
        </BlastMenuItem>
      </> : null}
      {onSound ? (
        <BlastMenuItem className={styles.mitem} onClick={onSound}>
          <span className={styles.mtext}><b>Sound</b></span>
        </BlastMenuItem>
      ) : null}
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
      <BlastMenuItem className={styles.mitem} onClick={onFeedback}>
        <span className={styles.mtext}><b>Send feedback</b></span>
      </BlastMenuItem>
      {viewer ? <BlastMenuItem nativeButton className={clsx(styles.mitem, styles.danger)} disabled={switchingWallet} onClick={onLogOut} render={<button type="button" />}>
        Log out
      </BlastMenuItem> : null}
    </BlastMenu>
  );
}
