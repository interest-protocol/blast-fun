"use client";

import { useState } from "react";

import type { AppHome as AppHomeRead } from "@blast/core/modules/social/contracts/app-home.ts";
import { KitToaster } from "#web/components/blast-ui/kit/KitToast.tsx";

import { appHomePrefsCookieLine, type AppHomePrefs } from "./app-home-model";
import { DesktopHome } from "./desktop/DesktopHome";
import { PhoneHome } from "./PhoneHome";
import { QuickBuySheet } from "./QuickBuy";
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
 * choices, the tab included, live here and in one cookie.
 */
export function AppHomeScreen({ initial, initialPrefs, nowMs, trading }: AppHomeScreenProps) {
  const [prefs, setPrefs] = useState(initialPrefs);
  const save = (next: AppHomePrefs) => { setPrefs(next); writePrefs(next); };
  const home = useHomeController(prefs, save);
  const onPhone = useOnPhone();
  const quick = { amount: prefs.amount, pay: prefs.pay, slippageBps: prefs.slippageBps };
  return <>
    <div className={styles.phoneTree}>
      {onPhone === false ? null : <PhoneHome home={home} initial={initial} initialAt={nowMs} live={onPhone === true} nowMs={nowMs} trading={trading} />}
    </div>
    <div className={styles.wideTree}>
      {onPhone === true ? null : <DesktopHome home={home} initial={initial} live={onPhone === false} nowMs={nowMs} trading={trading} />}
    </div>
    <QuickBuySheet onChange={home.setQuick} quick={quick} />
    <KitToaster />
  </>;
}
