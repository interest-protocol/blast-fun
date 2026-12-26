import type { KitExample } from "./kit/catalog/example.ts";
import { OpeningPage } from "./RouteFeedback.tsx";

const examples: KitExample[] = [
  { id: "opening-coin", title: "Opening a coin from Home", frame: "both", render: () => <OpeningPage symbol="MOON" /> },
  { id: "opening-unpriced-coin", title: "Opening a new coin without prices", frame: "both", render: () => <OpeningPage symbol="FRESH" /> },
  { id: "opening-symbol", title: "Opening a coin by ticker", frame: "both", render: () => <OpeningPage symbol="QSUI" /> },
  { id: "opening-page", title: "Opening another page", frame: "both", render: () => <OpeningPage /> },
];

export default examples;
