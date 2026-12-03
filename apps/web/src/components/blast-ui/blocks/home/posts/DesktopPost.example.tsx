import type { KitExample } from "../../../kit/catalog/example.ts";
import { DESKTOP_POSTS } from "./example-posts.ts";
import { PostCardsExample } from "./example-posts-live.tsx";
import styles from "./example-posts.module.css";

type Start = Parameters<typeof PostCardsExample>[0];

const STONE = DESKTOP_POSTS[0]!;
const KAI = DESKTOP_POSTS[2]!;

const cards = (props: Partial<Start> & Pick<Start, "posts">) => (
  <div className={styles.card}>
    <PostCardsExample frame="desktop" {...props} />
  </div>
);

const examples: KitExample[] = [
  // The board's first post: Stonecutter's buy of Stone Cut, the curve 92% filled.
  { id: "desktop-post-buy", title: "A buy, the curve nearly full (board)", frame: "desktop", height: 260, render: () => cards({ posts: [STONE] }) },
  { id: "desktop-post-call", title: "A call and its multiple (board)", frame: "desktop", height: 260, render: () => cards({ posts: [KAI] }) },
  { id: "desktop-post-team", title: "A team's news, verified (board)", frame: "desktop", height: 260, render: () => cards({ posts: [DESKTOP_POSTS[1]!] }) },
  { id: "desktop-post-sell", title: "A sell", frame: "desktop", height: 260, render: () => cards({ posts: [DESKTOP_POSTS[5]!] }) },
  { id: "desktop-post-open", title: "Open: replies, the reply field, See all (board)", frame: "desktop", height: 520, render: () => cards({ posts: [STONE], open: "d1" }) },
  { id: "desktop-post-draft", title: "Open with a draft", frame: "desktop", height: 520, render: () => cards({ posts: [STONE], open: "d1", draft: "Adding too" }) },
  { id: "desktop-post-pressed", title: "Rocketed, link copied, buying", frame: "desktop", height: 260,
    render: () => cards({ posts: [STONE], rocketed: ["d1"], shared: "d1", buying: "d1" }) },
  {
    id: "desktop-post-edges",
    title: "Edges: no coin, price only, no replies, no buy, long name",
    frame: "desktop",
    height: 700,
    render: () => cards({
      posts: [
        { ...DESKTOP_POSTS[6]!, id: "e1", coin: null, quickBuy: null },
        { ...STONE, id: "e2", replies: null, coin: { ...STONE.coin!, marketCap: null, price: "$0.0000482", curve: null, spark: null } },
        { ...KAI, id: "e3", author: { ...KAI.author, name: "A trader whose name runs well past the line" },
          coin: { ...KAI.coin!, name: "A coin name that runs well past its well" }, quickBuy: null },
      ],
    }),
  },
];

export default examples;
