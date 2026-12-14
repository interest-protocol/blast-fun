import type { KitExample } from "./kit/catalog/example.ts";
import { PriceUpdate } from "./LiveFigureCue.example.client.tsx";

const examples: KitExample[] = [
  { id: "live-figure-cue", title: "Tap to advance the live price", frame: "both", height: 80, render: () => <PriceUpdate /> },
];
export default examples;
