import clsx from "clsx";
import type { KitExample } from "./catalog/example.ts";
import styles from "./Switch.example.module.css";
import { Switch } from "./Switch.tsx";

const examples: KitExample[] = [
  {
    // The filter popover's Verified row (desktop) and filter sheet (phone).
    id: "switch-verified",
    title: "Off (Verified filter)",
    frame: "both",
    height: 100,
    render: () => (
      <div className={clsx("k-glass-thick is-solid", styles.panel)}>
        <div className={styles.row}>
          <span id="switch-verified-l">Verified</span>
          <Switch aria-labelledby="switch-verified-l" />
        </div>
      </div>
    ),
  },
  {
    id: "switch-on",
    title: "On",
    frame: "both",
    height: 100,
    render: () => (
      <div className={clsx("k-glass-thick is-solid", styles.panel)}>
        <div className={styles.row}>
          <span id="switch-on-l">Verified</span>
          <Switch aria-labelledby="switch-on-l" defaultChecked />
        </div>
      </div>
    ),
  },
  {
    id: "switch-settings",
    title: "Settings row (Sound mixer)",
    frame: "both",
    height: 192,
    render: () => (
      <div className={clsx("k-glass-thick is-solid", styles.panel)}>
        <div className={styles.row}>
          <span id="switch-music-l">Background music</span>
          <Switch aria-labelledby="switch-music-l" variant="settings" />
        </div>
        <div className={styles.row}>
          <span id="switch-settings-l">Background music</span>
          <Switch aria-labelledby="switch-settings-l" defaultChecked variant="settings" />
        </div>
      </div>
    ),
  },
  {
    id: "switch-sound-sm",
    title: "Small, on (Sound)",
    frame: "desktop",
    height: 100,
    render: () => (
      <div className={clsx("k-glass-thick is-solid", styles.panel)}>
        <div className={styles.vol}>
          <span id="switch-sound-l">Sound</span>
          <Switch aria-labelledby="switch-sound-l" defaultChecked size="sm" />
        </div>
      </div>
    ),
  },
  {
    id: "switch-menu-xs",
    title: "Extra small, on (chart Overlays)",
    frame: "both",
    height: 100,
    render: () => (
      <div className={clsx("k-glass-thick is-solid", styles.panel)}>
        <div className={styles.row}>
          <span id="switch-menu-l">Dev</span>
          <Switch aria-labelledby="switch-menu-l" defaultChecked size="xs" />
        </div>
      </div>
    ),
  },
  {
    id: "switch-busy",
    title: "Saving",
    frame: "both",
    height: 100,
    render: () => (
      <div className={clsx("k-glass-thick is-solid", styles.panel)}>
        <div className={styles.row}>
          <span id="switch-busy-l">Alerts</span>
          <Switch aria-labelledby="switch-busy-l" busy defaultChecked />
        </div>
      </div>
    ),
  },
  {
    id: "switch-disabled",
    title: "Unavailable",
    frame: "both",
    height: 100,
    render: () => (
      <div className={clsx("k-glass-thick is-solid", styles.panel)}>
        <div className={styles.row}>
          <span id="switch-disabled-l">Alerts</span>
          <Switch aria-labelledby="switch-disabled-l" disabled />
        </div>
      </div>
    ),
  },
];

export default examples;
