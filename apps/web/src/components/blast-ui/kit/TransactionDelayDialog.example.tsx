import type { KitExample } from "./catalog/example.ts";
import { TransactionDelayDialog } from "./TransactionDelayDialog.tsx";

const examples: KitExample[] = [
  {
    id: "transaction-delay",
    title: "Opt-in transaction delay",
    frame: "both",
    height: 640,
    render: () => <TransactionDelayDialog action="Swap" seconds={3} onCancel={() => undefined} />,
  },
];

export default examples;
