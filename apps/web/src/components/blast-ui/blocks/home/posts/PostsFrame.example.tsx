import type { KitExample } from "../../../kit/catalog/example.ts";
import { PhoneStage, StageSection } from "../phone/example-phone-stage.tsx";
import styles from "./example-posts.module.css";
import { PostPlaceholders, PostsFrame, PostsLoading } from "./PostsFrame.tsx";

const examples: KitExample[] = [
  { id: "posts-frame-desktop", title: "The Activity tab before its code: rows", frame: "desktop", height: 1100,
    render: () => <div className={styles.desk}><PostsLoading frame="desktop" view="list" /></div> },
  { id: "posts-frame-desktop-grid", title: "The Activity tab before its code: cards", frame: "desktop", height: 700,
    render: () => <div className={styles.wide}><PostsLoading frame="desktop" view="grid" /></div> },
  { id: "posts-frame-phone", title: "The Activity tab before its code (phone)", frame: "phone", height: 844,
    render: () => <PhoneStage><StageSection><PostsLoading frame="phone" /></StageSection></PhoneStage> },
  { id: "posts-frame-more", title: "Loading more alone in the tab's frame", frame: "desktop", height: 500,
    render: () => <div className={styles.wide}><PostsFrame frame="desktop" grid more={<PostPlaceholders count={2} grid label="Loading more activity" />}>{null}</PostsFrame></div> },
];

export default examples;
