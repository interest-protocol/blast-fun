import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { LevelsExample } from "./TradeLevelSettings.example.client.tsx";

const examples: KitExample[] = [
  { id: "coin-levels", title: "Smart Money and Top Traders", frame: "both", render: () => <LevelsExample /> },
  { id: "coin-levels-sparse", title: "Buy average only", frame: "both", render: () => <LevelsExample sparse /> },
];

export default examples;
