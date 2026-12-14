import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import styles from "./Leaderboard.module.css";
import { Effects, Fireworks } from "./Leaderboard.example.client.tsx";
import { StageLights } from "./art.tsx";
const examples: KitExample[] = [
  {
    id: "leaderboard-celebration",
    title: "Fireworks, music and pause",
    frame: "both",
    render: () => (
      <Effects>
        <div className={styles.stage}>
          <div className={styles.sky}>
            <StageLights />
            <Fireworks />
          </div>
        </div>
      </Effects>
    ),
  },
];
export default examples;
