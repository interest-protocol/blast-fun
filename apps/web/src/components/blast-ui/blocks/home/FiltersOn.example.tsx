import type { KitExample } from "../../kit/catalog/example.ts";
import { FiltersOnExample } from "./FiltersOn.example.client.tsx";

const examples: KitExample[] = [
  { id: "filters-on", title: "One filter on", frame: "both", render: () => <FiltersOnExample initialLabels={["MCap $10K–$1M"]} /> },
  { id: "filters-on-many", title: "Every filter on: they wrap", frame: "both",
    render: () => <FiltersOnExample initialLabels={["MCap $10K–$1M", "Vol 24h $5K+", "Liq $1K+", "Under 24h old", "50+ holders", "75%+ bonded", "Verified"]} /> },
];

export default examples;
