import type { KitExample } from "./catalog/example.ts";
import styles from "./KitTooltip.example.module.css";
import { KitTooltip } from "./KitTooltip.tsx";

const examples: KitExample[] = [
  {
    // The desktop rail's Swap tip with its S hotkey, open.
    id: "tooltip-swap",
    title: "Rail tip with hotkey",
    frame: "desktop",
    height: 120,
    render: () => (
      <div className={styles.lane}>
        <KitTooltip
          defaultOpen
          hotkey={<span className="sc-interp">S</span>}
          label="Swap"
        >
          <a aria-label="Swap" className={styles.trigger} href="#swap" />
        </KitTooltip>
      </div>
    ),
  },
  {
    // The rail's Home tip: a label alone.
    id: "tooltip-home",
    title: "Rail tip",
    frame: "desktop",
    height: 120,
    render: () => (
      <div className={styles.lane}>
        <KitTooltip defaultOpen label="Home">
          <a aria-label="Home" className={styles.trigger} href="#home" />
        </KitTooltip>
      </div>
    ),
  },
];

export default examples;
