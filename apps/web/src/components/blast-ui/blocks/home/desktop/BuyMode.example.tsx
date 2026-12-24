import type { KitExample } from "../../../kit/catalog/example.ts";
import { BuyModeExample, BuyModeNotes, BuyModeParts } from "./BuyMode.example.client.tsx";

const examples: KitExample[] = [
  { id: "buy-mode-rows", title: "Blast mode on a lane", frame: "desktop", height: 560, render: () => <BuyModeExample as="rows" /> },
  { id: "buy-mode-cards", title: "Blast mode on cards", frame: "desktop", height: 760, render: () => <BuyModeExample as="cards" /> },
  { id: "buy-mode-table", title: "Blast mode on the Trending table", frame: "desktop", height: 640, render: () => <BuyModeExample as="table" /> },
  { id: "buy-mode-notes", title: "Blast mode, what a coin answers when nothing is sent", frame: "desktop", height: 760, render: () => <BuyModeNotes /> },
  { id: "buy-mode-parts", title: "Blast mode, a trade on a coin's picture and under its name", frame: "desktop", height: 320, render: () => <BuyModeParts /> },
];

export default examples;
