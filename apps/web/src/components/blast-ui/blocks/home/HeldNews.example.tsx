import type { KitExample } from "../../kit/catalog/example.ts";
import { HeldNewsExample } from "./HeldNews.example.client.tsx";

const examples: KitExample[] = [
  { id: "held-news-coins", title: "New coins wait", frame: "both", render: () => <HeldNewsExample waiting={[1, 2, 3]} /> },
  { id: "held-news-order", title: "A new order waits", frame: "both", render: () => <HeldNewsExample waiting={[]} /> },
];

export default examples;
