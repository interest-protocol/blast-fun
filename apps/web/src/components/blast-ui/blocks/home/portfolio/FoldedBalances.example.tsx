import type { KitExample } from "../../../kit/catalog/example.ts";
import { FoldedBalancesExample } from "./FoldedBalances.example.client.tsx";

const examples: KitExample[] = [
  { id: "small-balances", title: "Coins worth less than 10 cents", frame: "both", render: () => <FoldedBalancesExample /> },
  { id: "small-balances-open", title: "Open", frame: "both", render: () => <FoldedBalancesExample open /> },
];

export default examples;
