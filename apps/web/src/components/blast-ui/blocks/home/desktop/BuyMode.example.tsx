import type { KitExample } from "../../../kit/catalog/example.ts";
import { BuyModeExample, BuyModeNotes } from "./BuyMode.example.client.tsx";

const examples: KitExample[] = [
  { id: "buy-mode-rows", title: "Buy mode on a lane", frame: "desktop", height: 560, render: () => <BuyModeExample as="rows" /> },
  { id: "buy-mode-cards", title: "Buy mode on cards", frame: "desktop", height: 760, render: () => <BuyModeExample as="cards" /> },
  { id: "buy-mode-table", title: "Buy mode on the Trending table", frame: "desktop", height: 640, render: () => <BuyModeExample as="table" /> },
  { id: "buy-mode-notes", title: "Buy mode, what a coin answers when nothing is sent", frame: "desktop", height: 760, render: () => <BuyModeNotes /> },
];

export default examples;
