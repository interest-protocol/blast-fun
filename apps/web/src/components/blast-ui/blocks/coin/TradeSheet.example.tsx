import type { KitExample } from "../../kit/catalog/example.ts";
import { Example } from "./TradeSheet.example.client.tsx";

const examples: KitExample[] = [
  { id: "coin-trade-sheet", title: "Phone trade sheet", frame: "both", render: () => <Example /> },
];

export default examples;
