"use client";

import { useState } from "react";
import { online } from "./example-service-health.ts";
import { DesktopHealth } from "./service-notices.ts";
import { AppShell } from "./AppShell.tsx";
import { HeaderExample } from "./blocks/home/desktop/example-bar.tsx";
import { DesktopHotkeys } from "./blocks/home/desktop/DesktopHotkeys.tsx";
import { DESKTOP_TAB_ORDER } from "./blocks/home/desktop/desktop-tabs.ts";
import { DEFAULT_HOTKEYS } from "./blocks/home/desktop/hotkeys.ts";
import { HeaderExtrasProvider, usePublishHeaderExtras } from "./header-extras.tsx";
import type { ShellNavKey } from "./nav.ts";

function BoardShortcuts() {
  const [open, setOpen] = useState(false);
  const [keys, setKeys] = useState(DEFAULT_HOTKEYS);
  usePublishHeaderExtras({ buy: null, railKeys: keys.actions, onHotkeys: () => setOpen(true) });
  return <DesktopHotkeys hotkeys={{ open, onOpenChange: setOpen, keys, onChange: setKeys, tabOrder: DESKTOP_TAB_ORDER }} />;
}

export function ShellExample({ home = false, guest = false, current }: Readonly<{ home?: boolean; guest?: boolean; current?: ShellNavKey }>) {
  return (
    <HeaderExtrasProvider><DesktopHealth value={online}>
      <AppShell
        aside={null}
        currentItem={current}
        desktopHeader={<HeaderExample who={guest ? "guest" : "ready"} />}
        home={home}
        notificationsHref="#notifications"
        portfolio={{ status: "unavailable" }}
        signedIn={!guest}
        signInHref="#sign-in"
        viewer={guest ? null : { accountId: "a-kai", callsign: "kaimoreno", displayName: "Kai Moreno", avatarUrl: null, verified: true }}
      >
        {home ? <BoardShortcuts /> : null}
      </AppShell>
    </DesktopHealth></HeaderExtrasProvider>
  );
}
