import clsx from "clsx";
import { kitSlots } from "./board-slots.ts";
import type { KitExample } from "./catalog/example.ts";
import { GridIcon, ListIcon } from "../Icons.tsx";
import styles from "./Seg.example.module.css";
import { Seg, SegLinks, SegTabs } from "./Seg.tsx";

const homeLists = [
  { value: "launches", label: "Launches", hotkey: "Q" },
  { value: "trending", label: "Trending", hotkey: "W" },
  { value: "posts", label: "Activity", hotkey: "R" },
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
  { value: "list", label: null, "aria-label": "List", icon: <ListIcon /> },
  { value: "grid", label: null, "aria-label": "Grid", icon: <GridIcon /> },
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
          ]}
        />
      </div>
    ),
  },
  {
    // The desktop board's List or Grid switch, with its hotkey under it.
    id: "seg-view",
    title: "List and Grid, icons with accessible names",
    frame: "desktop",
    height: 130,
    render: () => (
      <>
        <header className={clsx("bar", styles.deskBar)} />
        <div className={clsx(styles.header, styles.viewSpot)}>
          <Seg
            aria-keyshortcuts="G"
            aria-label="View"
            className={kitSlots.viewSwitch}
            fit
            hotkey={{ key: "G", placement: "below" }}
            items={views}
          />
        </div>
      </>
    ),
  },
  {
    id: "seg-launch-stage",
    title: "Launch stage",
    frame: "desktop",
    height: 80,
    render: () => (
      <div className={styles.header}>
        <Seg aria-label="Lane" fit size="sm" items={[
          { value: "new", label: "New" },
          { value: "graduating", label: "Bonding" },
          { value: "graduated", label: "Graduated" },
        ]} />
      </div>
    ),
  },
  {
    id: "seg-chart-intervals-tight",
    title: "Chart intervals: seven short labels, tight segments",
    frame: "desktop",
    height: 80,
    render: () => (
      <div className={styles.header}>
        <Seg aria-label="Candle interval" size="lg" tight defaultValue="5m"
          items={["1m", "5m", "15m", "1h", "4h", "1d", "1w"].map(value => ({ value, label: value }))} />
      </div>
    ),
  },
  {
    id: "seg-chart-intervals-toolbar",
    title: "Coin chart toolbar: small intervals, the ones a 1h range cannot show turned off",
    frame: "desktop",
    height: 80,
    render: () => (
      <div className={styles.header}>
        <Seg aria-label="Candle interval" size="sm" tight defaultValue="1m"
          items={["1m", "5m", "15m", "1h", "4h", "1d", "1w"].map((value, index) => ({ value, label: value, disabled: index > 1 }))} />
      </div>
    ),
  },
  {
    id: "seg-disabled",
    title: "Timeframe with an unavailable choice",
    frame: "phone",
    height: 80,
    render: () => (
      <div className={styles.bar}>
        <Seg aria-label="Timeframe" className={styles.timeframe} defaultValue="1h"
          items={[...timeframes.slice(0, 3), { ...timeframes[3], disabled: true, "aria-label": "24 hours, unavailable with Following" }]} />
      </div>
    ),
  },
  {
    id: "seg-links",
    title: "Links: each choice has its own address",
    frame: "desktop",
    height: 80,
    render: () => (
      <div className={styles.header}>
        <SegLinks aria-label="Competition archive" fit items={[
          { href: "#current", label: "Current & upcoming", current: true },
          { href: "#past", label: "Past", current: false },
        ]} />
      </div>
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
