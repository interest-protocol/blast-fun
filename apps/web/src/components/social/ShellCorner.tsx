"use client";

/*
 * The right-edge dock: Sound, social links, documentation and service status.
 *
 * It was Home's -- `DesktopHome` was the only page that imported `DesktopCorner` -- so on the coin
 * page the 60px right gutter Home reserves for it held nothing at all. It is the shell's now, like
 * the header and for the same reason: the chrome around a page should not depend on which page it
 * is. The dock is fixed to the window, so it costs the page no layout.
 *
 * The sound hotkey is Home's: only the board teaches letters, so the shell shows the shortcut on
 * the button where a page lends one up (`header-extras.tsx`) and leaves it off everywhere else.
 */

import { SITE_DOCS_URL, SITE_MAP_URL, SITE_TELEGRAM_URL, SITE_X_URL } from "#web/lib/site.ts";

import { DesktopCorner } from "#web/components/blast-ui/blocks/home/desktop/DesktopCorner.tsx";
import { useHeaderExtras } from "#web/components/blast-ui/header-extras.tsx";
import { useSoundEnabled } from "#web/components/blast-feel/feel-sound-pref.ts";

import { ServiceStatus } from "#web/components/blast-ui/ServiceStatus.tsx";
import { useSoundSwitch } from "./settings/use-sound-switch";
import { useOnPhone } from "./app-home/use-home-board.ts";


/** The right-edge dock. A phone never mounts it, for the reason `ShellDesktopHeader` records. */
export function ShellCorner() {
  return useOnPhone() === true ? null : <CornerDock />;
}

function CornerDock() {
  const extras = useHeaderExtras();
  const soundOn = useSoundEnabled();
  const setSound = useSoundSwitch();
  return (
    <DesktopCorner
      links={{ docs: SITE_DOCS_URL, map: SITE_MAP_URL, telegram: SITE_TELEGRAM_URL, x: SITE_X_URL }}
      sound={{ on: soundOn, onChange: (on) => setSound(on) }}
      soundKey={extras.soundKey}
      status={<ServiceStatus corner prices={extras.prices} />}
    />
  );
}
