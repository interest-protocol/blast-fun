import type { KitExample } from "../../../kit/catalog/example.ts";
import { PhoneStage, StageSection } from "../phone/example-phone-stage.tsx";
import { BOARD_TRADED, DESKTOP_POSTS, FEED_POSTS, PHONE_POSTS } from "./example-posts.ts";
import { LivePostsExample, PostsExample } from "./example-posts-live.tsx";
import styles from "./example-posts.module.css";

type Start = Parameters<typeof PostsExample>[0];

const desk = (props: Partial<Start>) => (
  <div className={styles.desk}>
    <PostsExample frame="desktop" posts={DESKTOP_POSTS} traded={BOARD_TRADED} {...props} />
  </div>
);

const phone = (props: Partial<Start>) => (
  <PhoneStage>
    <StageSection>
      <PostsExample defs={false} frame="phone" posts={PHONE_POSTS} {...props} />
    </StageSection>
  </PhoneStage>
);

const examples: KitExample[] = [
  // Main.dc.html's Theses tab, now Activity, at 1440: newest first, twelve rows, the rail's Most traded.
  { id: "posts-panel-desktop", title: "Activity tab (board)", frame: "desktop", height: 2900, render: () => desk({}) },
  // The feed as dev serves it: trades without words, a run of trades, a call, missing figures.
  { id: "posts-panel-desktop-feed", title: "Activity feed: trades, a call, missing figures", frame: "desktop", height: 1400,
    render: () => desk({ posts: FEED_POSTS, more: false }) },
  // The same feed as cards: one height, whatever a card says; loading cards stand as tall.
  { id: "posts-panel-desktop-grid", title: "Activity as cards of one height", frame: "desktop", height: 900,
    render: () => <div className={styles.wide}><PostsExample frame="desktop" posts={[...FEED_POSTS, ...DESKTOP_POSTS.slice(0, 3)]} traded={BOARD_TRADED} view="grid" /></div> },
  // A wide desktop: the feed fills the row and the rail ends at the right edge.
  { id: "posts-panel-desktop-top", title: "Wide desktop: the feed fills beside the rail", frame: "desktop", height: 1200,
    render: () => <div className={styles.wide}><PostsExample frame="desktop" posts={DESKTOP_POSTS} traded={BOARD_TRADED} /></div> },
  {
    id: "posts-panel-desktop-new",
    title: "Two new updates waiting (the pill shows them)",
    frame: "desktop",
    height: 1200,
    render: () => desk({ newPosts: DESKTOP_POSTS.slice(6, 8).map((post) => ({ ...post, id: `n-${post.id}`, ago: "now" })) }),
  },
  { id: "posts-panel-desktop-loading", title: "First page loading", frame: "desktop", height: 1100, render: () => desk({ posts: [], more: false, loading: true }) },
  {
    id: "posts-panel-desktop-empty",
    title: "No activity, no most traded",
    frame: "desktop",
    height: 300,
    render: () => desk({ posts: [], more: false, empty: "No activity yet", traded: [] }),
  },
  { id: "posts-panel-desktop-live", title: "Live: the first coin trades every two seconds", frame: "desktop", height: 800,
    render: () => <div className={styles.desk}><LivePostsExample frame="desktop" posts={DESKTOP_POSTS} /></div> },
  // Mobile.dc.html's Theses tab, now Activity: eighteen rows, then loading more.
  { id: "posts-panel-phone", title: "Activity tab (board)", frame: "phone", height: 844, render: () => phone({}) },
  { id: "posts-panel-phone-feed", title: "Activity feed: trades, a call, missing figures", frame: "phone", height: 1600,
    render: () => phone({ posts: FEED_POSTS, more: false }) },
  {
    id: "posts-panel-phone-new",
    title: "Three new updates waiting",
    frame: "phone",
    height: 844,
    render: () => phone({ newPosts: PHONE_POSTS.slice(3, 6).map((post) => ({ ...post, id: `n-${post.id}`, ago: "now" })) }),
  },
  { id: "posts-panel-phone-open", title: "A thesis open with its replies", frame: "phone", height: 844, render: () => phone({ open: "p1", draft: "Same" }) },
  { id: "posts-panel-phone-loading", title: "First page loading", frame: "phone", height: 844, render: () => phone({ posts: [], more: false, loading: true }) },
  { id: "posts-panel-phone-empty", title: "Activity did not load", frame: "phone", height: 844,
    render: () => phone({ posts: [], more: false, empty: "Activity did not load" }) },
  { id: "posts-panel-phone-live", title: "Live: the first coin trades every two seconds", frame: "phone", height: 844,
    render: () => <PhoneStage><StageSection><LivePostsExample defs={false} frame="phone" posts={PHONE_POSTS} /></StageSection></PhoneStage> },
];

export default examples;
