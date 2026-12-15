import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { LevelsExample } from "./TradeLevelSettings.example.client.tsx";

const examples: KitExample[] = [
  { id: "coin-levels", title: "Traders and info guide", frame: "both", render: () => <LevelsExample /> },
  { id: "coin-levels-off", title: "Choose a group to show markers", frame: "both", render: () => <LevelsExample empty /> },
  { id: "coin-levels-sparse", title: "Trader guide with buys only", frame: "both", render: () => <LevelsExample sparse /> },
];

export default examples;
