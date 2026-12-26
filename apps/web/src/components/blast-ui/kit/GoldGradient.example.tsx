import type { KitExample } from "./catalog/example.ts";
import { GoldGradient } from "./GoldGradient.tsx";
import styles from "./Tile.example.module.css";
import { TileRing } from "./Tile.tsx";

const examples: KitExample[] = [
  {
    // The gold as a plain disc, and the ring that wears it. The ring is on screen, so the gold shines.
    id: "gold-gradient",
    title: "Gold of a ring from 90%, shining",
    frame: "both",
    height: 96,
    render: () => (
      <div className={styles.row}>
        <svg aria-hidden="true" height="40" viewBox="0 0 40 40" width="40">
          <defs><GoldGradient /></defs>
          <circle cx="20" cy="20" fill="url(#lr-gold)" r="20" />
        </svg>
        <TileRing form="rich" progress={99} symbol="SNOW" tone="violet" />
      </div>
    ),
  },
];

export default examples;
