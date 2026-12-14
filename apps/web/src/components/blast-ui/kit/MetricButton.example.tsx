import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { MetricExample } from "./MetricButton.example.client.tsx";

const examples: KitExample[] = [
  { id: "coin-metric", title: "Selected range", frame: "both", render: () => <MetricExample /> },
];

export default examples;
