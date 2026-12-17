import type { DesktopAccountItem } from "#web/components/blast-ui/blocks/home/desktop/DesktopHeader.tsx";
import { InvitesIcon, ProfileIcon, SettingsIcon } from "#web/components/blast-ui/kit/icons-overlay.tsx";
import { INVITES_PATH, SETTINGS_PATH } from "#web/components/blast-ui/nav.ts";

/**
 * The viewer's callsign can arrive after sign-in. Only offer Profile once its link is known.
 * Settings opens the profile's Settings tool, as the phone's account menu does.
 */
export function shellAccountMenu(profileHref: string | null): readonly DesktopAccountItem[] {
  // Keep the account actions available while the profile link is resolving.
  if (!profileHref) return [
    { label: "Settings", href: SETTINGS_PATH, icon: <SettingsIcon /> },
    { label: "Invites", href: INVITES_PATH, icon: <InvitesIcon /> },
  ];
  return [
    { label: "Profile", href: profileHref, prefetch: true, icon: <ProfileIcon /> },
    { label: "Settings", href: profileHref + "#settings", icon: <SettingsIcon /> },
  ];
}
