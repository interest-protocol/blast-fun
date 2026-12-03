"use client";

import { useId, useState, type ReactNode } from "react";

import type { AppHome as AppHomeRead } from "@blast/core/modules/social/contracts/app-home.ts";
import { IconButton } from "#web/components/blast-ui/Button.tsx";
import { GridIcon, ListIcon } from "#web/components/blast-ui/Icons.tsx";
import { Segmented } from "#web/components/blast-ui/Segmented.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { SearchTrigger } from "#web/components/blast-ui/blocks/nav/SearchTrigger.tsx";
import { KitToaster } from "#web/components/blast-ui/kit/KitToast.tsx";

import { APP_HOME_TABS, appHomePrefsCookieLine, type AppHomePrefs, type AppHomeTab, type AppHomeView } from "./app-home-model";
import { AppHome } from "./AppHome";
import { AppHomeFollowing } from "./AppHomeFollowing";
import { LaneFilter } from "./LaneFilter";
import { PhoneHome } from "./PhoneHome";
import { QuickBuyDock, QuickBuySheet } from "./QuickBuy";
import { useOnPhone } from "./use-home-board";
import { useHomeController } from "./use-home-controller";
import styles from "./AppHomeScreen.module.css";

const TAB_WORD: Readonly<Record<AppHomeTab, string>> = { launches: "Launches", following: "Following" };
const VIEW_WORD: Readonly<Record<AppHomeView, string>> = { list: "List", grid: "Grid" };
const VIEW_ICON: Readonly<Record<AppHomeView, () => ReactNode>> = { list: () => <ListIcon />, grid: () => <GridIcon /> };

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
 * Home. A phone gets the phone Home (`PhoneHome`: the board's phone screen); a wider screen gets one
 * row of tabs (Launches, Following), search and the board's view over the open tab, and the dock with
 * your coins and the ⚡ amount under it. Before the width is known (the server's paint) both render
 * and CSS shows one. Only the open tab is mounted, so only its reads and live pools run. The device's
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
      {onPhone === true ? null : <WideHome initial={initial} nowMs={nowMs} onPrefs={save} prefs={prefs} trading={trading} />}
    </div>
    <QuickBuySheet onChange={home.setQuick} quick={quick} />
    <KitToaster />
  </>;
}

type WideHomeProps = Readonly<{ initial: AppHomeRead | null; nowMs: number; prefs: AppHomePrefs; onPrefs: (prefs: AppHomePrefs) => void; trading: boolean }>;

/** Home on a wider screen: the tabs row, the open tab's board, and the dock. */
function WideHome({ initial, nowMs, prefs, onPrefs: save, trading }: WideHomeProps) {
  // A panel opened later starts its clock from the switch; the server board stays dated by the server time.
  const [switchedAt, setSwitchedAt] = useState<number | null>(null);
  const clock = switchedAt ?? nowMs;
  const open = (next: AppHomeTab) => { setSwitchedAt(Date.now()); save({ ...prefs, tab: next }); };
  const run = useShellActions();
  const ids = useId();
  const tab = prefs.tab;
  const launches = tab === "launches";
  const quick = { amount: prefs.amount, pay: prefs.pay, slippageBps: prefs.slippageBps };
  const setQuick = (next: typeof quick) => save({ ...prefs, ...next });
  const other: AppHomeView = prefs.view === "list" ? "grid" : "list";
  return <div className={styles.screen}>
    <div className={styles.bar}>
      <div className={styles.tabs}>
        <Segmented
          label="Home" onChange={open} size="lg" tabs value={tab}
          options={APP_HOME_TABS.map((key) => [key, TAB_WORD[key]] as const)}
          panelId={(key) => `${ids}-${key}`} tabId={(key) => `${ids}-tab-${key}`}
        />
      </div>
      <div className={styles.search}><SearchTrigger onOpen={() => run("openSearch")} placeholder="Search coins, people" /></div>
      {launches ? <div className={styles.tools}>
        <Segmented
          className={styles.view} label="View" onChange={(view: AppHomeView) => save({ ...prefs, view })} size="sm" value={prefs.view}
          options={(["list", "grid"] as const).map((view) => [view, <>{VIEW_ICON[view]()}{VIEW_WORD[view]}</>] as const)}
        />
        {/* A phone: one button that shows the view a tap gives, and the shown lane's filters. */}
        <IconButton aria-label={`${VIEW_WORD[other]} view`} className={styles.phoneTool} onClick={() => save({ ...prefs, view: other })} size="touch">{VIEW_ICON[other]()}</IconButton>
        <span className={styles.phoneTool}>
          <LaneFilter column={prefs.lane} filters={prefs.filters[prefs.lane]} onChange={(filters) => save({ ...prefs, filters: { ...prefs.filters, [prefs.lane]: filters } })} size="touch" />
        </span>
      </div> : null}
    </div>
    <div aria-labelledby={`${ids}-tab-${tab}`} id={`${ids}-${tab}`} role="tabpanel">
      {launches
        ? <AppHome initial={initial} initialAt={nowMs} nowMs={clock} onPrefs={save} prefs={prefs} trading={trading} />
        : <AppHomeFollowing nowMs={clock} onLaunches={() => open("launches")} quick={quick} trading={trading} />}
    </div>
    <QuickBuyDock onChange={setQuick} quick={quick} />
  </div>;
}
