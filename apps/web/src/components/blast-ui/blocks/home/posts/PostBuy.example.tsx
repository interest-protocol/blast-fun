import type { KitExample } from "../../../kit/catalog/example.ts";
import { FEED_POSTS } from "./example-posts.ts";
import { PostBuyExample } from "./PostBuy.example.client.tsx";

const POST = FEED_POSTS[0]!;

const examples: KitExample[] = [
  { id: "post-buy-desktop", title: "A thesis's buy (desktop)", frame: "desktop", render: () => <PostBuyExample frame="desktop" post={POST} /> },
  { id: "post-buy-phone", title: "A thesis's buy (phone)", frame: "phone", render: () => <PostBuyExample frame="phone" post={POST} /> },
];

export default examples;
