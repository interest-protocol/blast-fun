import type { KitExample } from "./kit/catalog/example.ts";
import { PendingPanel } from "./PendingPanel.tsx";

const examples: KitExample[] = [
  { id: "pending-plain", title: "Plain", frame: "both", render: () => (<PendingPanel label="Trades"  />) },
  { id: "pending-framed", title: "Framed", frame: "both", render: () => (<PendingPanel label="Trades" framed />) },
];

export default examples;
