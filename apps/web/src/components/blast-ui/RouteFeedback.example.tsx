import type { KitExample } from "./kit/catalog/example.ts";
import { OpeningPage } from "./RouteFeedback.tsx";

const examples: KitExample[] = [
  { id: "opening-coin", title: "Opening a coin from Home", frame: "both", render: () => <OpeningPage symbol="MOON" /> },
];

export default examples;
