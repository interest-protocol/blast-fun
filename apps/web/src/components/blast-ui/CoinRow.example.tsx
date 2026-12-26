import { ExampleCoinRows } from "./CoinRow.example.client.tsx";
import type { KitExample } from "./kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "coin-row", title: "One coin, one row: mark, ticker, copy and figures", frame: "both", height: 440, render: () => <ExampleCoinRows /> },
  { id: "coin-row-inset", title: "A few rows inside a panel that names them", frame: "both", height: 260, render: () => <ExampleCoinRows inset /> },
];

export default examples;
