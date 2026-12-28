import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { PictureExample } from "./ChartStyleMenu.example.client.tsx";

const examples: KitExample[] = [
  { id: "coin-chart-picture", title: "Save picture: download or copy the chart", frame: "desktop", render: () => <PictureExample /> },
];

export default examples;
