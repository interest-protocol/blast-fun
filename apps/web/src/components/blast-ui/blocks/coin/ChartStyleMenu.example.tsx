import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { StyleExample } from "./ChartStyleMenu.example.client.tsx";

const examples: KitExample[] = [
  { id: "coin-chart-style-candles", title: "Chart style: candles (history default)", frame: "desktop", render: () => <StyleExample /> },
  { id: "coin-chart-style-area", title: "Chart style: area", frame: "desktop", render: () => <StyleExample initial="area" /> },
];

export default examples;
