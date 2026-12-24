import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import styles from "./Leaderboard.module.css";
import { Helmet, StageLights } from "./art.tsx";
const examples: KitExample[] = [
  {
    id: "leaderboard-medals",
    title: "Gold, silver and bronze",
    frame: "both",
    render: () => (
      <div className={styles.stage}>
        <div className={styles.sky}>
          <StageLights />
        </div>
        <div className={styles.stands}>
          {[2, 1, 3].map((rank) => (
            <Helmet key={rank} rank={rank} />
          ))}
        </div>
      </div>
    ),
  },
];
export default examples;
