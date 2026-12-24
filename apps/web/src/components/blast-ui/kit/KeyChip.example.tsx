import type { KitExample } from "./catalog/example.ts";
import styles from "./KeyChip.example.module.css";
import { KeyChip } from "./KeyChip.tsx";

const examples: KitExample[] = [
  {
    // The desktop board's search field hint.
    id: "keychip-inline",
    title: "Hotkey, inline",
    frame: "desktop",
    height: 80,
    render: () => (
      <div className={styles.inField}>
        <KeyChip>/</KeyChip>
      </div>
    ),
  },
  {
    id: "keychip-on-action",
    title: "Hotkey on a pink action",
    frame: "desktop",
    height: 80,
    render: () => (
      <div className={styles.row}>
        <KeyChip onAction>L</KeyChip>
      </div>
    ),
  },
];

export default examples;
