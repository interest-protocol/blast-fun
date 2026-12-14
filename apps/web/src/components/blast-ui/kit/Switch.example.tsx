import type { KitExample } from "./catalog/example.ts";
import { Glass } from "./Glass.tsx";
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
      <Glass className={styles.panel} solid weight="thick">
        <div className={styles.row}>
          <span id="switch-verified-l">Verified</span>
          <Switch aria-labelledby="switch-verified-l" />
        </div>
      </Glass>
    ),
  },
  {
    id: "switch-on",
    title: "On",
    frame: "both",
    height: 100,
    render: () => (
      <Glass className={styles.panel} solid weight="thick">
        <div className={styles.row}>
          <span id="switch-on-l">Verified</span>
          <Switch aria-labelledby="switch-on-l" defaultChecked />
        </div>
      </Glass>
    ),
  },
  {
    id: "switch-settings",
    title: "Settings row (Sound mixer)",
    frame: "both",
    height: 192,
    render: () => (
      <Glass className={styles.panel} solid weight="thick">
        <div className={styles.row}>
          <span id="switch-music-l">Background music</span>
          <Switch aria-labelledby="switch-music-l" variant="settings" />
        </div>
        <div className={styles.row}>
          <span id="switch-settings-l">Background music</span>
          <Switch aria-labelledby="switch-settings-l" defaultChecked variant="settings" />
        </div>
      </Glass>
    ),
  },
  {
    id: "switch-sound-sm",
    title: "Small, on (Sound)",
    frame: "desktop",
    height: 100,
    render: () => (
      <Glass className={styles.panel} solid weight="thick">
        <div className={styles.vol}>
          <span id="switch-sound-l">Sound</span>
          <Switch aria-labelledby="switch-sound-l" defaultChecked size="sm" />
        </div>
      </Glass>
    ),
  },
  {
    id: "switch-busy",
    title: "Saving",
    frame: "both",
    height: 100,
    render: () => (
      <Glass className={styles.panel} solid weight="thick">
        <div className={styles.row}>
          <span id="switch-busy-l">Alerts</span>
          <Switch aria-labelledby="switch-busy-l" busy defaultChecked />
        </div>
      </Glass>
    ),
  },
  {
    id: "switch-disabled",
    title: "Unavailable",
    frame: "both",
    height: 100,
    render: () => (
      <Glass className={styles.panel} solid weight="thick">
        <div className={styles.row}>
          <span id="switch-disabled-l">Alerts</span>
          <Switch aria-labelledby="switch-disabled-l" disabled />
        </div>
      </Glass>
    ),
  },
];

export default examples;
