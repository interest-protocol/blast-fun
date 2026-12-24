import type { KitExample } from "../../../kit/catalog/example.ts";
import { PhoneStage, StageSection } from "../phone/example-phone-stage.tsx";
import styles from "./example-posts.module.css";
import { thesisSamples } from "../../coin/example-theses.tsx";
import { PostedThesis } from "../../coin/PostedThesis.tsx";
import { LatestTrades, PostPlaceholders, PostRows, PostsFrame, PostsLoading, PostSurface, ThesesLoading } from "./PostsFrame.tsx";

/** People's theses over the trades still on their way. */
const theses = (frame: "desktop" | "phone", grid: boolean) => (
  <PostsFrame frame={frame} grid={grid} theses={<PostSurface frame={frame} grid={grid}><PostRows grid={grid}>{thesisSamples(true).map((sample) => <PostedThesis key={sample.thesis.id} {...sample} />)}</PostRows></PostSurface>}>
    <PostPlaceholders count={2} grid={grid} label="Loading trades" />
  </PostsFrame>
);

const examples: KitExample[] = [
  { id: "posts-frame-desktop", title: "The Theses tab before its code: rows", frame: "desktop", height: 1100,
    render: () => <div className={styles.desk}><PostsLoading frame="desktop" view="list" /></div> },
  { id: "posts-frame-desktop-grid", title: "The Theses tab before its code: cards", frame: "desktop", height: 700,
    render: () => <div className={styles.wide}><PostsLoading frame="desktop" view="grid" /></div> },
  { id: "posts-frame-phone", title: "The Theses tab before its code (phone)", frame: "phone", height: 844,
    render: () => <PhoneStage><StageSection><PostsLoading frame="phone" /></StageSection></PhoneStage> },
  { id: "posts-frame-theses", title: "Theses over the latest trades", frame: "desktop", height: 1200, render: () => <div className={styles.wide}>{theses("desktop", false)}</div> },
  { id: "posts-frame-theses-loading", title: "Theses on their way", frame: "desktop", height: 600, render: () => <div className={styles.wide}><ThesesLoading frame="desktop" grid={false} /></div> },
  { id: "posts-frame-trades", title: "Over the trades", frame: "both", render: () => <LatestTrades level={3} /> },
  { id: "posts-frame-theses-grid", title: "Theses as cards of one height", frame: "desktop", height: 900, render: () => <div className={styles.wide}>{theses("desktop", true)}</div> },
  { id: "posts-frame-theses-phone", title: "Theses over the latest trades (phone)", frame: "phone", height: 844, render: () => <PhoneStage><StageSection>{theses("phone", false)}</StageSection></PhoneStage> },
  { id: "posts-frame-more", title: "Loading more alone in the tab's frame", frame: "desktop", height: 500,
    render: () => <div className={styles.wide}><PostsFrame frame="desktop" grid more={<PostPlaceholders count={2} grid label="Loading more trades" />}>{null}</PostsFrame></div> },
];

export default examples;
