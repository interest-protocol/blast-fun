import type { KitExample } from "../../../kit/catalog/example.ts";
import { PhoneStage, StageSection } from "../phone/example-phone-stage.tsx";
import { FEED_POSTS } from "./example-posts.ts";
import { PostsExample, TradesWindowExample } from "./example-posts-live.tsx";
import styles from "./example-posts.module.css";

const RUN = FEED_POSTS[0]!;
const run = RUN.run!;
const ONE = { ...RUN, id: "t1", author: run.people[0]!, run: { ...run, people: run.people.slice(0, 1), sold: null } };
const WAITING = { ...RUN, id: "t2", run: { ...run, total: "waiting" as const } };
const FLOOR = { ...RUN, id: "t3", run: { ...run, bought: "Bought $985+", sold: "9 sells", total: "floor" as const } };

const cards = [RUN, ONE, WAITING, FLOOR];

const examples: KitExample[] = [
  // Many traders, one trader, a run the next page may lengthen, and one past that page: "at least".
  { id: "trade-run-desktop", title: "Runs of trades: many traders, one, still counting, at least", frame: "desktop", height: 900,
    render: () => <div className={styles.desk}><PostsExample frame="desktop" more={false} posts={cards} /></div> },
  { id: "trade-run-phone", title: "Runs of trades (phone)", frame: "phone", height: 900,
    render: () => <PhoneStage><StageSection><PostsExample defs={false} frame="phone" more={false} posts={cards} /></StageSection></PhoneStage> },
  { id: "trade-run-window", title: "A run's trades in their window", frame: "both", height: 844, render: () => <TradesWindowExample post={RUN} /> },
];

export default examples;
