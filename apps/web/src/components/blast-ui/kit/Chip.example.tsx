import type { KitExample } from "./catalog/example.ts";
import { Chip } from "./Chip.tsx";
import styles from "./Chip.example.module.css";

const examples: KitExample[] = [
  {
    id: "chip-toggles",
    title: "Toggle chips (lane filter)",
    frame: "desktop",
    height: 80,
    render: () => (
      <div className={styles.pad}>
        <div className={styles.lane} role="group" aria-label="Age">
          <Chip num pressed>
            5m
          </Chip>
          <Chip num pressed={false}>
            1h
          </Chip>
          <Chip num pressed={false}>
            24h
          </Chip>
        </div>
      </div>
    ),
  },
];

export default examples;
