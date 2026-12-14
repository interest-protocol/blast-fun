import type { DesktopAccountItem } from "#web/components/blast-ui/blocks/home/desktop/DesktopHeader.tsx";
import { InvitesIcon, ProfileIcon, SettingsIcon } from "#web/components/blast-ui/kit/icons-overlay.tsx";
import { INVITES_PATH, SETTINGS_PATH } from "#web/components/blast-ui/nav.ts";

/** The viewer's callsign can arrive after sign-in. Only offer Profile once its link is known. */
export function shellAccountMenu(profileHref: string | null): readonly DesktopAccountItem[] {
  return [
    // The menu mounts on intent. Warm the dynamic profile only once its link is visible.
    ...(profileHref ? [{ label: "Profile", href: profileHref, prefetch: true, icon: <ProfileIcon /> }] : []),
    { label: "Invites", href: INVITES_PATH, icon: <InvitesIcon /> },
    { label: "Settings", href: SETTINGS_PATH, icon: <SettingsIcon /> },
  ];
}
