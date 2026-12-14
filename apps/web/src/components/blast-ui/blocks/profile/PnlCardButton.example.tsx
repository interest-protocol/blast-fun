import { ExampleButton } from "./PnlCardButton.example.client.tsx";
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "card-account", title: "Account card", frame: "both", render: () => <ExampleButton /> },
  { id: "card-coin", title: "Coin card", frame: "both", render: () => <ExampleButton coin /> },
];

export default examples;
