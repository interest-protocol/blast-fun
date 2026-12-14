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
 * View profile` and a chevron, to their profile), Appearance (cycles
 * System → Light → Dark and stays open, as the gate's does), and Log out.
 * The profile is the only place it goes: Settings, Invites and Claims are
 * doors on the profile itself (the 2026-12-11 board), so neither the header
 * nor the phone's account sheet is a second way in. Words only: no dividers
 * or item icons (2026-11-14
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
  onSound,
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
  onSound?: () => void;
  onCycleTheme: (origin: HTMLElement) => void;
  onFeedback: () => void;
  onLogOut: () => void;
  onOpen?: () => void;
}>) {
  if (!viewer && !onSound) return null;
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
        <ProfileItem viewer={viewer} disabled={switchingWallet} onClick={onProfile} />
        {children}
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

function ProfileItem({ viewer, disabled, onClick }: Readonly<{ viewer: ShellViewer; disabled: boolean; onClick: () => void }>) {
  const handleText = viewer.callsign ? `@${viewer.callsign}` : null;
  return (
    <BlastMenuItem nativeButton aria-label={handleText ? "View " + handleText + " profile" : "Settings"} className={clsx(styles.mitem, styles.acctMe)} disabled={disabled} onClick={onClick} render={<button type="button" />}>
      <ShellAvatar size={40} viewer={viewer} />
      <span className={styles.mtext}>
        <b>
          <span className="nm">{viewer.displayName ?? viewer.callsign ?? "Your account"}</span>
          {viewer.verified ? <VerifiedBadge className={uiSlots.verified} /> : null}
        </b>
        <span>{handleText ?? "Settings"}</span>
      </span>
      <ChevronIcon />
    </BlastMenuItem>
  );
}
