import type { KitExample } from "../../../kit/catalog/example.ts";
import { BOARD_CALLS, BOARD_TALK } from "./example-posts.ts";
import { RailExample } from "./example-posts-live.tsx";
import styles from "./example-posts.module.css";

const examples: KitExample[] = [
  // The board's rail beside the Posts tab: Talked about, then Calls.
  { id: "posts-rail", title: "Talked about and Calls (board)", frame: "desktop", height: 520,
    render: () => <div className={styles.rail}><RailExample calls={BOARD_CALLS} talk={BOARD_TALK} /></div> },
  { id: "posts-rail-talk", title: "Talked about only (no calls on screen)", frame: "desktop", height: 300,
    render: () => <div className={styles.rail}><RailExample calls={[]} talk={BOARD_TALK} /></div> },
];

export default examples;
