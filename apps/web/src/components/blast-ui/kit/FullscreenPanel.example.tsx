import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { PanelExample } from "./FullscreenPanel.example.client.tsx";

const examples: KitExample[] = [
  { id: "coin-fullscreen", title: "Expand and restore focus", frame: "both", render: () => <PanelExample /> },
];

export default examples;
