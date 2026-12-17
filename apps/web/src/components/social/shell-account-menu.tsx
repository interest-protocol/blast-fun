import type { DesktopAccountItem } from "#web/components/blast-ui/blocks/home/desktop/DesktopHeader.tsx";
import { InvitesIcon, SettingsIcon } from "#web/components/blast-ui/kit/icons-overlay.tsx";
import { INVITES_PATH, SETTINGS_PATH } from "#web/components/blast-ui/nav.ts";

/**
 * The viewer's callsign can arrive after sign-in. Once its link is known, the identity row at the
 * top of the menu is the way to the profile, so no Profile item repeats it here.
 * Settings opens the profile's Settings tool, as the phone's account menu does.
 */
export function shellAccountMenu(profileHref: string | null): readonly DesktopAccountItem[] {
  // Keep the account actions available while the profile link is resolving.
  if (!profileHref) return [
    { label: "Settings", href: SETTINGS_PATH, icon: <SettingsIcon /> },
    { label: "Invites", href: INVITES_PATH, icon: <InvitesIcon /> },
  ];
  return [
    { label: "Settings", href: profileHref + "#settings", icon: <SettingsIcon /> },
  ];
}
