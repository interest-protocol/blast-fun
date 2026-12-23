import type { KitExample } from "../../../kit/catalog/example.ts";
import { PhoneStage, StageSection } from "../phone/example-phone-stage.tsx";
import { FEED_POSTS } from "./example-posts.ts";
import { TradesExample } from "./example-posts-live.tsx";
import styles from "./example-posts.module.css";

const RUN = FEED_POSTS[0]!;
const ONE = { ...RUN, id: "t1", moreTrades: { count: 1, buys: 1, open: false } };
const WAITING = { ...RUN, id: "t2", moreTrades: { count: 19, buys: 13, open: false, total: "waiting" as const } };
const FLOOR = { ...RUN, id: "t3", moreTrades: { count: 24, buys: 13, open: false, total: "floor" as const } };

const examples: KitExample[] = [
  // Buys against sells on the left of the post's last line; the tap lists the rest of the run.
  { id: "trade-run-desktop", title: "A run of 14 trades (desktop)", frame: "desktop", height: 280,
    render: () => <div className={styles.card}><TradesExample frame="desktop" post={RUN} /></div> },
  { id: "trade-run-phone", title: "A run of 14 trades (phone)", frame: "phone", height: 844,
    render: () => <PhoneStage><StageSection><TradesExample frame="phone" post={RUN} /></StageSection></PhoneStage> },
  { id: "trade-run-one", title: "One more trade", frame: "phone", height: 844,
    render: () => <PhoneStage><StageSection><TradesExample frame="phone" post={ONE} /></StageSection></PhoneStage> },
  // The run reaches the end of what is loaded: its figures wait for the next page; past that page it says "at least".
  { id: "trade-run-waiting", title: "A run the next page may lengthen", frame: "phone", height: 844,
    render: () => <PhoneStage><StageSection><TradesExample frame="phone" post={WAITING} /></StageSection></PhoneStage> },
  { id: "trade-run-floor", title: "A run that goes on past the next page", frame: "phone", height: 844,
    render: () => <PhoneStage><StageSection><TradesExample frame="phone" post={FLOOR} /></StageSection></PhoneStage> },
];

export default examples;
