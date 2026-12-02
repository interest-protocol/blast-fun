"use client";

import { useId, useState } from "react";

import type { AppHome as AppHomeRead } from "@blast/core/modules/social/contracts/app-home.ts";
import { Segmented } from "#web/components/blast-ui/Segmented.tsx";

import { APP_HOME_TABS, appHomePrefsCookieLine, type AppHomePrefs, type AppHomeTab } from "./app-home-model";
import { AppHome } from "./AppHome";
import { AppHomeFollowing } from "./AppHomeFollowing";
import styles from "./AppHomeScreen.module.css";

const TAB_WORD: Readonly<Record<AppHomeTab, string>> = { launches: "Launches", following: "Following" };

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
 * Home: word tabs over the launch board (Launches) and the coins the people you follow trade
 * (Following). Only the open tab is mounted, so only its reads and live pools run. The device's
 * choices, the tab included, live here and in one cookie.
 */
export function AppHomeScreen({ initial, initialPrefs, nowMs, trading }: AppHomeScreenProps) {
  const [prefs, setPrefs] = useState(initialPrefs);
  // The server clock paints the first panel; a panel opened later starts from the switch, not page load.
  const [switchedAt, setSwitchedAt] = useState<number | null>(null);
  const clock = switchedAt ?? nowMs;
  const save = (next: AppHomePrefs) => { setPrefs(next); writePrefs(next); };
  const ids = useId();
  const tab = prefs.tab;
  const quick = { amount: prefs.amount, pay: prefs.pay, slippageBps: prefs.slippageBps };
  return <div className={styles.screen}>
    <div className={styles.tabs} data-tab={tab}>
      <div className={styles.track}>
        <Segmented
          label="Home" onChange={(next: AppHomeTab) => { setSwitchedAt(Date.now()); save({ ...prefs, tab: next }); }} tabs value={tab}
          options={APP_HOME_TABS.map((key) => [key, <span className={styles.word} key={key}>{TAB_WORD[key]}</span>] as const)}
          panelId={(key) => `${ids}-${key}`} tabId={(key) => `${ids}-tab-${key}`}
        />
        <span aria-hidden="true" className={styles.underline} />
      </div>
    </div>
    <div aria-labelledby={`${ids}-tab-${tab}`} id={`${ids}-${tab}`} role="tabpanel">
      {tab === "launches"
        ? <AppHome initial={initial} nowMs={clock} onPrefs={save} prefs={prefs} trading={trading} />
        : <AppHomeFollowing nowMs={clock} onLaunches={() => { setSwitchedAt(Date.now()); save({ ...prefs, tab: "launches" }); }} onQuick={(next) => save({ ...prefs, ...next })} quick={quick} trading={trading} />}
    </div>
  </div>;
}
