import type { KitExample } from "../../../kit/catalog/example.ts";
import { PhoneStage, StageSection } from "../phone/example-phone-stage.tsx";
import { FEED_POSTS } from "./example-posts.ts";
import { TradesExample } from "./example-posts-live.tsx";
import styles from "./example-posts.module.css";

const RUN = FEED_POSTS[0]!;
const ONE = { ...RUN, id: "t1", moreTrades: { count: 1, buys: 1, open: false } };

const examples: KitExample[] = [
  // Buys against sells on the left of the post's last line; the tap lists the rest of the run.
  { id: "trade-run-desktop", title: "A run of 14 trades (desktop)", frame: "desktop", height: 280,
    render: () => <div className={styles.card}><TradesExample frame="desktop" post={RUN} /></div> },
  { id: "trade-run-phone", title: "A run of 14 trades (phone)", frame: "phone", height: 844,
    render: () => <PhoneStage><StageSection><TradesExample frame="phone" post={RUN} /></StageSection></PhoneStage> },
  { id: "trade-run-one", title: "One more trade", frame: "phone", height: 844,
    render: () => <PhoneStage><StageSection><TradesExample frame="phone" post={ONE} /></StageSection></PhoneStage> },
];

export default examples;
