"use client";

import { useRef, useState } from "react";

import type { AppHome as AppHomeRead } from "@blast/core/modules/social/contracts/app-home.ts";
import { KitToaster } from "#web/components/blast-ui/kit/KitToast.tsx";

import { appHomePrefsCookieLine, type AppHomePrefs } from "./app-home-model";
import { DesktopHome } from "./desktop/DesktopHome";
import { PhoneHome } from "./PhoneHome";
import { useOnPhone } from "./use-home-board";
import { useHomeController } from "./use-home-controller";
import styles from "./AppHomeScreen.module.css";

function writePrefs(prefs: AppHomePrefs) {
  try {
    document.cookie = appHomePrefsCookieLine(prefs, window.location.protocol === "https:");
  } catch {
    // A refused cookie: the choice still holds for this visit.
  }
}

export type AppHomeScreenProps = Readonly<{
  initial: AppHomeRead | null;
  initialPrefs: AppHomePrefs;
  nowMs: number;
  trading: boolean;
}>;

/**
 * Home. A phone gets the phone Home (`PhoneHome`: the board's phone screen); a wider screen gets the
 * desktop Home (`DesktopHome`: the board's desktop page, with its own rail, header and dock). Before
 * the width is known (the server's paint) both render and CSS shows one. Only the open tab is mounted, so only its reads and live pools run. The device's
 * choices (the tab, the lane, the view, the filters, the quick buy) live here and in one cookie, which the server reads, so
 * both trees paint the first frame as the reader left it.
 */
export function AppHomeScreen({ initial, initialPrefs, nowMs, trading }: AppHomeScreenProps) {
  const [prefs, setPrefs] = useState(initialPrefs);
  // The latest choices, so two changes in one press both apply; a press that changes nothing writes nothing.
  const latest = useRef(initialPrefs);
  const update = (change: (now: AppHomePrefs) => AppHomePrefs) => {
    const next = change(latest.current);
    if (JSON.stringify(next) === JSON.stringify(latest.current)) return;
    latest.current = next;
    setPrefs(next);
    writePrefs(next);
  };
  const home = useHomeController(prefs, update);
  const onPhone = useOnPhone();
  return <>
    <div className={styles.phoneTree}>
      {onPhone === false ? null : <PhoneHome home={home} initial={initial} initialAt={nowMs} live={onPhone === true} nowMs={nowMs} trading={trading} />}
    </div>
    <div className={styles.wideTree}>
      {onPhone === true ? null : <DesktopHome home={home} initial={initial} live={onPhone === false} nowMs={nowMs} trading={trading} />}
    </div>
    <KitToaster />
  </>;
}
