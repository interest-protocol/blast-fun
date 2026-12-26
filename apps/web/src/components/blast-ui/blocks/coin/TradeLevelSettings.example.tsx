import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { LevelsExample } from "./TradeLevelSettings.example.client.tsx";

const examples: KitExample[] = [
  { id: "coin-levels", title: "Overlays: size, lines and info guide", frame: "both", render: () => <LevelsExample /> },
  { id: "coin-levels-graduated", title: "Overlays on a graduated coin with no position (ATH only)", frame: "both", render: () => <LevelsExample lines={["ath"]} /> },
  { id: "coin-levels-off", title: "Choose a group to show markers", frame: "both", render: () => <LevelsExample empty /> },
  { id: "coin-levels-sparse", title: "Overlay guide with buys only", frame: "both", render: () => <LevelsExample sparse /> },
];

export default examples;
