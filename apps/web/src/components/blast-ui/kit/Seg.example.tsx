import type { KitExample } from "./catalog/example.ts";
import { GridIcon, ListIcon } from "./icons.tsx";
import styles from "./Seg.example.module.css";
import { Seg, SegTabs } from "./Seg.tsx";

const homeLists = [
  { value: "launches", label: "Launches", hotkey: "Q" },
  { value: "trending", label: "Trending", hotkey: "W" },
  { value: "following", label: "Following", hotkey: "E" },
  { value: "posts", label: "Posts", hotkey: "R" },
] as const;

const timeframes = [
  { value: "5m", label: "5m", "aria-label": "5 minutes" },
  { value: "1h", label: "1h", "aria-label": "1 hour" },
  { value: "6h", label: "6h", "aria-label": "6 hours" },
  { value: "24h", label: "24h", "aria-label": "24 hours" },
] as const;

const scopes = [
  { value: "all", label: "All" },
  { value: "blast", label: "Blast" },
  { value: "sui", label: "Sui" },
] as const;

const views = [
  { value: "list", label: <span>List</span>, icon: <ListIcon /> },
  { value: "grid", label: <span>Grid</span>, icon: <GridIcon /> },
] as const;

const examples: KitExample[] = [
  {
    // The desktop board's Home lists.
    id: "seg-tabs-home",
    title: "Tabs with hotkeys (Home lists)",
    frame: "desktop",
    height: 80,
    render: () => (
      <div className={styles.header}>
        <SegTabs
          aria-label="Home lists"
          className={styles.tabs}
          items={homeLists}
        />
      </div>
    ),
  },
  {
    id: "seg-tabs-dot",
    title: "Tabs, one with something new",
    frame: "desktop",
    height: 80,
    render: () => (
      <div className={styles.header}>
        <SegTabs
          aria-label="Home lists"
          className={styles.tabs}
          defaultValue="trending"
          items={[
            homeLists[0],
            homeLists[1],
            { ...homeLists[2], dot: true },
            homeLists[3],
          ]}
        />
      </div>
    ),
  },
  {
    // The desktop board's List or Grid switch, with its hotkey under it.
    id: "seg-view",
    title: "Small, fit, with icons (View)",
    frame: "desktop",
    height: 130,
    render: () => (
      <>
        <header className={`bar ${styles.deskBar}`} />
        <div className={`${styles.header} ${styles.viewSpot}`}>
          <Seg
            aria-keyshortcuts="G"
            aria-label="View"
            className={styles.view}
            fit
            hotkey={{ key: "G", placement: "below" }}
            items={views}
            size="sm"
          />
        </div>
      </>
    ),
  },
  {
    // The phone board's Trending bar.
    id: "seg-trending-phone",
    title: "Timeframe and scope (phone Trending)",
    frame: "phone",
    height: 80,
    render: () => (
      <div className={styles.bar}>
        <Seg
          aria-label="Timeframe"
          className={styles.timeframe}
          defaultValue="1h"
          items={timeframes}
        />
        <Seg aria-label="Coins" className={styles.scope} items={scopes} />
      </div>
    ),
  },
];

export default examples;
