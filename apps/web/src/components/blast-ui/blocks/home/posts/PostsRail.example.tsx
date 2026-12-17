import type { KitExample } from "../../../kit/catalog/example.ts";
import { BOARD_TRADED } from "./example-posts.ts";
import { RailExample } from "./example-posts-live.tsx";
import styles from "./example-posts.module.css";

const examples: KitExample[] = [
  // The rail beside the Theses tab: the most traded coins on Launches.
  { id: "posts-rail", title: "Most traded", frame: "desktop", height: 360,
    render: () => <div className={styles.rail}><RailExample traded={BOARD_TRADED} /></div> },
];

export default examples;
