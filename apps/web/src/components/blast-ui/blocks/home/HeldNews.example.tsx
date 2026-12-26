import type { KitExample } from "../../kit/catalog/example.ts";
import { HeldNews } from "./HeldNews.tsx";

const show = () => {};

const examples: KitExample[] = [
  { id: "held-news-coins", title: "New coins wait", frame: "both", render: () => <HeldNews news={{ waiting: [1, 2, 3], show }} /> },
  { id: "held-news-order", title: "A new order waits", frame: "both", render: () => <HeldNews news={{ waiting: [], show }} /> },
];

export default examples;
