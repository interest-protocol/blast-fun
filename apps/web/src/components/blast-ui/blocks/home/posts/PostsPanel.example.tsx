import type { KitExample } from "../../../kit/catalog/example.ts";
import { PhoneStage, StageSection } from "../phone/example-phone-stage.tsx";
import { BOARD_CALLS, BOARD_TALK, DESKTOP_POSTS, FEED_POSTS, FEED_SIGNALS, PHONE_POSTS } from "./example-posts.ts";
import { LivePostsExample, PostsExample } from "./example-posts-live.tsx";
import styles from "./example-posts.module.css";

type Start = Parameters<typeof PostsExample>[0];

const desk = (props: Partial<Start>) => (
  <div className={styles.desk}>
    <PostsExample calls={BOARD_CALLS} frame="desktop" posts={DESKTOP_POSTS} talk={BOARD_TALK} {...props} />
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
  // Main.dc.html's Posts tab at 1440: Latest, twelve posts, the rail's Talked about and Calls.
  { id: "posts-panel-desktop", title: "Posts tab (board)", frame: "desktop", height: 2900, render: () => desk({}) },
  // The feed as dev serves it: trades without words, a run of trades, a call, missing figures, signals between.
  { id: "posts-panel-desktop-feed", title: "Signals feed: trades, a call, missing figures", frame: "desktop", height: 1400,
    render: () => desk({ posts: FEED_POSTS, signals: FEED_SIGNALS, sort: "signals", more: false }) },
  { id: "posts-panel-desktop-top", title: "Sorted by Top", frame: "desktop", height: 1200, render: () => desk({ sort: "top" }) },
  {
    id: "posts-panel-desktop-new",
    title: "Two new posts waiting (the pill shows them)",
    frame: "desktop",
    height: 1200,
    render: () => desk({ newPosts: DESKTOP_POSTS.slice(6, 8).map((post) => ({ ...post, id: `n-${post.id}`, ago: "now" })) }),
  },
  { id: "posts-panel-desktop-loading", title: "First page loading", frame: "desktop", height: 300, render: () => desk({ loading: true }) },
  {
    id: "posts-panel-desktop-empty",
    title: "No posts, no highlights",
    frame: "desktop",
    height: 300,
    render: () => desk({ posts: [], more: false, empty: "No posts yet", talk: [], calls: [] }),
  },
  { id: "posts-panel-desktop-live", title: "Live: the first coin trades every two seconds", frame: "desktop", height: 800,
    render: () => <div className={styles.desk}><LivePostsExample frame="desktop" posts={DESKTOP_POSTS} /></div> },
  // Mobile.dc.html's Posts tab: eighteen posts, then loading more.
  { id: "posts-panel-phone", title: "Posts tab (board)", frame: "phone", height: 844, render: () => phone({}) },
  { id: "posts-panel-phone-feed", title: "Signals feed: trades, a call, missing figures", frame: "phone", height: 1600,
    render: () => phone({ posts: FEED_POSTS, signals: FEED_SIGNALS, more: false }) },
  {
    id: "posts-panel-phone-new",
    title: "Three new posts waiting",
    frame: "phone",
    height: 844,
    render: () => phone({ newPosts: PHONE_POSTS.slice(3, 6).map((post) => ({ ...post, id: `n-${post.id}`, ago: "now" })) }),
  },
  { id: "posts-panel-phone-open", title: "A post open with its replies", frame: "phone", height: 844, render: () => phone({ open: "p1", draft: "Same" }) },
  { id: "posts-panel-phone-loading", title: "First page loading", frame: "phone", height: 844, render: () => phone({ loading: true }) },
  { id: "posts-panel-phone-empty", title: "Posts did not load", frame: "phone", height: 844,
    render: () => phone({ posts: [], more: false, empty: "Posts did not load" }) },
  { id: "posts-panel-phone-live", title: "Live: the first coin trades every two seconds", frame: "phone", height: 844,
    render: () => <PhoneStage><StageSection><LivePostsExample defs={false} frame="phone" posts={PHONE_POSTS} /></StageSection></PhoneStage> },
];

export default examples;
