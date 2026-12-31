import type { KitExample } from "../../../kit/catalog/example.ts";
import { PostBuyExample } from "./PostBuy.example.client.tsx";

const examples: KitExample[] = [
  { id: "post-buy-desktop", title: "A thesis's buy (desktop)", frame: "desktop", render: () => <PostBuyExample frame="desktop" /> },
  { id: "post-buy-phone", title: "A thesis's buy (phone)", frame: "phone", render: () => <PostBuyExample frame="phone" /> },
  { id: "post-buy-busy", title: "A thesis's buy at work", frame: "desktop", render: () => <PostBuyExample busy frame="desktop" /> },
];

export default examples;
