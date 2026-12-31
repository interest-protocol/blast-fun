import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { DrawExample } from "./ChartDrawMenu.example.client.tsx";

const examples: KitExample[] = [
  { id: "coin-draw-none", title: "Draw: nothing on the coin yet", frame: "desktop", render: () => <DrawExample /> },
  { id: "coin-draw-some", title: "Draw: three drawings on the coin", frame: "desktop", render: () => <DrawExample initial={3} /> },
];

export default examples;
