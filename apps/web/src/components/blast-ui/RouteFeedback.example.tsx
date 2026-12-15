import type { KitExample } from "./kit/catalog/example.ts";
import { OpeningPage } from "./RouteFeedback.tsx";

const examples: KitExample[] = [
  { id: "opening-coin", title: "Opening a coin from Home", frame: "both", render: () => <OpeningPage symbol="MOON" coin={{ name: "Moonshot", priceUsd: "0.0001234", marketCap: "$123.4K" }} /> },
  { id: "opening-unpriced-coin", title: "Opening a new coin without prices", frame: "both", render: () => <OpeningPage symbol="FRESH" coin={{ name: "Fresh Launch", priceUsd: null, marketCap: null }} /> },
  { id: "opening-symbol", title: "Opening a coin by ticker", frame: "both", render: () => <OpeningPage symbol="MOON" /> },
];

export default examples;
