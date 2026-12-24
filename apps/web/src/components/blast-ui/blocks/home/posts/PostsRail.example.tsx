import type { KitExample } from "../../../kit/catalog/example.ts";
import { BOARD_TRADED } from "./example-posts.ts";
import { RailExample } from "./example-posts-live.tsx";
import styles from "./example-posts.module.css";

const examples: KitExample[] = [
  // The rail beside the Activity tab: the most traded coins on Launches.
  { id: "posts-rail", title: "Most traded", frame: "desktop", height: 360,
    render: () => <div className={styles.rail}><RailExample traded={BOARD_TRADED} /></div> },
  // A quiet board: one coin traded (was "Talked about only").
  { id: "posts-rail-talk", title: "Most traded, quiet board (one coin)", frame: "desktop", height: 200,
    render: () => <div className={styles.rail}><RailExample traded={BOARD_TRADED.slice(-1)} /></div> },
];

export default examples;
