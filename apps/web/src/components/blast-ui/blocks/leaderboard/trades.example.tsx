import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import styles from "./Leaderboard.module.css";
import { History } from "./Leaderboard.example.client.tsx";
import { players } from "./example-board.ts";
const examples: KitExample[] = [
  {
    id: "leaderboard-trades",
    title: "Wallet with no realized sales",
    frame: "both",
    render: () => (
      <div className={styles.page}>
        <History p={{ ...players[1]!, wins: 0, losses: 0 }} checkpoint="1" />
      </div>
    ),
  },
];
export default examples;
