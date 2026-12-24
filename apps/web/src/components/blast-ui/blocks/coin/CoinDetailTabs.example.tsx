import type { KitExample } from "../../kit/catalog/example.ts";
import { Example } from "./CoinDetailTabs.example.client.tsx";

const examples: KitExample[] = [
  { id: "coin-supply-tabs", title: "Graduated coin", frame: "both", render: () => <Example presale={false} /> },
  { id: "coin-presale-tabs", title: "Graduated presale with buyer allocation", frame: "both", render: () => <Example presale /> },
];

export default examples;
