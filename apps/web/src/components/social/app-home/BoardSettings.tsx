"use client";

import { HomeDisplay } from "#web/components/blast-ui/controls.ts";
import { DisplayMenu } from "#web/components/blast-ui/blocks/home/Display.tsx";
import { DesktopHotkeys } from "#web/components/blast-ui/blocks/home/desktop/DesktopHotkeys.tsx";
import { TabOrder } from "#web/components/blast-ui/blocks/home/desktop/DesktopTabs.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { saveDesktopPrefs, tabOrderControls, useDesktopPrefs } from "./desktop/desktop-prefs.ts";
import { useBoardDensity } from "./use-home-prefs.ts";

/** Edit Home preferences without mounting the board, its ticker, or its wallet reads. */
export default function BoardSettings({ panel, close, walletReady }: Readonly<{
  panel: "display" | "hotkeys";
  close: () => void;
  walletReady: boolean;
}>) {
  const phone = usePhoneLayout();
  const density = useBoardDensity();
  const prefs = useDesktopPrefs();
  const onOpenChange = (open: boolean) => { if (!open) close(); };
  if (panel === "hotkeys") return <DesktopHotkeys hotkeys={{
    keys: prefs.keys, tabOrder: prefs.tabs, onChange: (keys) => saveDesktopPrefs({ keys }),
    hidden: walletReady ? ["blast"] : ["blast", "pay"], open: true, onOpenChange,
  }} />;
  return <HomeDisplay value={{ ...density, open: true, setOpen: onOpenChange, top: false, setTop() {}, rankings: null }}>
    <DisplayMenu phone={phone}>
      {!phone && <TabOrder tabs={prefs.tabs} {...tabOrderControls(prefs)} />}
    </DisplayMenu>
  </HomeDisplay>;
}
