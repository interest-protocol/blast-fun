"use client";

/*
 * The account menu behind the header's avatar. It was Home's (`desktopAccountMenu` in
 * `DesktopHome`); the header is the shell's now, so the menu is too, and every page shows the same
 * rows. Hotkeys is the one row that is not on every page: only Home teaches letters, so it appears
 * where Home lends the shell a way to open its sheet (`header-extras.tsx`).
 */

import { MoonIcon, SunIcon } from "#web/components/blast-ui/Icons.tsx";
import type { DesktopAccountItem } from "#web/components/blast-ui/blocks/home/desktop/DesktopHeader.tsx";
import { KeyboardIcon } from "#web/components/blast-ui/blocks/home/desktop/desktop-icons.tsx";
import { INVITES_PATH, SETTINGS_PATH } from "#web/components/blast-ui/nav.ts";
import { FeedbackIcon, InvitesIcon, ProfileIcon, SettingsIcon } from "#web/components/blast-ui/kit/icons-overlay.tsx";
import { applyTheme } from "#web/components/blast-ui/use-shell-prefs.ts";

export type ShellAccountMenuInput = Readonly<{
  dark: boolean;
  /** The viewer's own profile page; null before their callsign is known. */
  profileHref: string | null;
  onFeedback: () => void;
  /** Home's Hotkeys sheet; left out, the row stays out. */
  hotkeys?: () => void;
}>;

/**
 * `preferences` is what a guest may change (theme, feedback, and hotkeys where there are any);
 * `account` is the signed-in menu: their places first, then the same preferences.
 */
export function shellAccountMenu({ dark, profileHref, onFeedback, hotkeys }: ShellAccountMenuInput): Readonly<{
  preferences: readonly DesktopAccountItem[];
  account: readonly DesktopAccountItem[];
}> {
  const preferences: readonly DesktopAccountItem[] = [
    { label: dark ? "Light theme" : "Dark theme", icon: dark ? <SunIcon /> : <MoonIcon />, onPress: () => applyTheme(dark ? "light" : "dark", document.activeElement) },
    { label: "Feedback", icon: <FeedbackIcon />, onPress: onFeedback },
    ...(hotkeys ? [{ label: "Hotkeys", icon: <KeyboardIcon />, onPress: hotkeys }] : []),
  ];
  // Profile is the only place the menu goes: Settings, Invites and Claims are doors on the profile
  // itself (the 2026-12-11 board), so the header stops being a second way in.
  const account: readonly DesktopAccountItem[] = [
    ...(profileHref ? [{ label: "Profile", href: profileHref, prefetch: true, icon: <ProfileIcon /> }] : [
      { label: "Settings", href: SETTINGS_PATH, icon: <SettingsIcon /> },
      { label: "Invites", href: INVITES_PATH, icon: <InvitesIcon /> },
    ]),
    ...preferences,
  ];
  return { preferences, account };
}
