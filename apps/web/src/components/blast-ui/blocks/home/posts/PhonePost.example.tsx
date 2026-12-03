import type { KitExample } from "../../../kit/catalog/example.ts";
import { PhoneStage, StageSection } from "../phone/example-phone-stage.tsx";
import { PHONE_POSTS } from "./example-posts.ts";
import { PostCardsExample } from "./example-posts-live.tsx";

type Start = Parameters<typeof PostCardsExample>[0];

const cards = (props: Partial<Start> & Pick<Start, "posts">) => (
  <PhoneStage>
    <StageSection>
      <PostCardsExample frame="phone" {...props} />
    </StageSection>
  </PhoneStage>
);

const STONE = PHONE_POSTS[0]!;

const examples: KitExample[] = [
  // The board's first posts: Stonecutter, the Stone Cut team, kai's call.
  { id: "phone-post", title: "Posts (board)", frame: "phone", height: 844, render: () => cards({ posts: PHONE_POSTS.slice(0, 3) }) },
  { id: "phone-post-open", title: "Open: replies, the reply field, See all (board)", frame: "phone", height: 844, render: () => cards({ posts: [STONE], open: "p1" }) },
  { id: "phone-post-draft", title: "Open with a draft", frame: "phone", height: 844, render: () => cards({ posts: [STONE], open: "p1", draft: "Adding too" }) },
  { id: "phone-post-pressed", title: "Rocketed, link copied, buying", frame: "phone", height: 844,
    render: () => cards({ posts: [STONE], rocketed: ["p1"], shared: "p1", buying: "p1" }) },
  {
    id: "phone-post-edges",
    title: "Edges: no coin, price only, no replies, no buy, long text",
    frame: "phone",
    height: 844,
    render: () => cards({
      posts: [
        { ...STONE, id: "e1", coin: null, quickBuy: null },
        { ...STONE, id: "e2", replies: null, coin: { ...STONE.coin!, marketCap: null, price: "$0.0000482" } },
        { ...STONE, id: "e3", author: { ...STONE.author, name: "A trader whose name runs well past the line" },
          text: "A long post that keeps going: the team shipped again, the curve keeps filling, and the holders keep holding through every dip." },
      ],
    }),
  },
];

export default examples;
