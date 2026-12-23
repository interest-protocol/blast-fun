import type { KitExample } from "./kit/catalog/example.ts";
import { ProgressBar } from "./ProgressBar.tsx";

const examples: KitExample[] = [
  { id: "progress-0", title: "0 percent", frame: "both", render: () => (<ProgressBar label="Bonding" pct={0} />) },
  { id: "progress-5", title: "5 percent", frame: "both", render: () => (<ProgressBar label="Bonding" pct={5} />) },
  { id: "progress-50", title: "50 percent", frame: "both", render: () => (<ProgressBar label="Bonding" pct={50} />) },
  { id: "progress-99", title: "99 percent", frame: "both", render: () => (<ProgressBar label="Bonding" pct={99} />) },
  { id: "progress-100", title: "100 percent", frame: "both", render: () => (<ProgressBar label="Bonding" pct={100} />) },
];

export default examples;
