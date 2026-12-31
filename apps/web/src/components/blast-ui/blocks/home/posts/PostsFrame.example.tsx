import { Fragment } from "react";

import type { KitExample } from "../../../kit/catalog/example.ts";
import { thesisSamples } from "../../coin/example-theses.tsx";
import { PostedThesis } from "../../coin/PostedThesis.tsx";
import { PhoneStage, StageSection } from "../phone/example-phone-stage.tsx";
import { feedTrades } from "./example-feed.tsx";
import styles from "./example-posts.module.css";
import { FeedTradesExample } from "./FeedTrades.example.client.tsx";
import { LatestTrades, PostRows, PostsFrame, ThesesLoading } from "./PostsFrame.tsx";
import { WriteThesisExample } from "./WriteThesis.example.client.tsx";

/** One feed: the writing line, then trades between people's theses. */
const feed = (frame: "desktop" | "phone", grid: boolean) => (
  <PostsFrame frame={frame} grid={grid} waiting={2} write={<WriteThesisExample frame={frame} grid={grid} />}>
    <PostRows grid={grid}>
      {thesisSamples(true).map((sample, index) => <Fragment key={sample.thesis.id}>
        {index < 2 && <FeedTradesExample grid={grid} rows={feedTrades(frame).slice(index * 2)} />}
        <PostedThesis {...sample} />
      </Fragment>)}
    </PostRows>
  </PostsFrame>
);
const loading = (frame: "desktop" | "phone", grid: boolean) => (
  <PostsFrame frame={frame} grid={grid} write={<WriteThesisExample frame={frame} grid={grid} />}><ThesesLoading grid={grid} /></PostsFrame>
);

const examples: KitExample[] = [
  { id: "posts-frame-feed", title: "Theses and trades in one feed", frame: "desktop", height: 1200, render: () => <div className={styles.wide}>{feed("desktop", false)}</div> },
  { id: "posts-frame-feed-grid", title: "Theses and trades as cards of one height", frame: "desktop", height: 900, render: () => <div className={styles.wide}>{feed("desktop", true)}</div> },
  { id: "posts-frame-feed-phone", title: "Theses and trades in one feed (phone)", frame: "phone", height: 844, render: () => <PhoneStage><StageSection>{feed("phone", false)}</StageSection></PhoneStage> },
  { id: "posts-frame-loading", title: "The feed on its way: rows", frame: "desktop", height: 900, render: () => <div className={styles.wide}>{loading("desktop", false)}</div> },
  { id: "posts-frame-loading-grid", title: "The feed on its way: cards", frame: "desktop", height: 700, render: () => <div className={styles.wide}>{loading("desktop", true)}</div> },
  { id: "posts-frame-loading-phone", title: "The feed on its way (phone)", frame: "phone", height: 844, render: () => <PhoneStage><StageSection>{loading("phone", false)}</StageSection></PhoneStage> },
  { id: "posts-frame-trades", title: "Over an author's own trades", frame: "both", render: () => <LatestTrades /> },
];

export default examples;
