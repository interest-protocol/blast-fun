import type { KitExample } from "./catalog/example.ts";
import { TransactionDelayExample } from "./TransactionDelayDialog.example.client.tsx";

const examples: KitExample[] = [
  {
    id: "transaction-delay",
    title: "Opt-in transaction delay",
    frame: "both",
    height: 640,
    render: () => <TransactionDelayExample action="Swap" seconds={3} />,
  },
];

export default examples;
