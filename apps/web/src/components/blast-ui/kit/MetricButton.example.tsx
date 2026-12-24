import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { CompactMetricExample, MetricExample } from "./MetricButton.example.client.tsx";

const examples: KitExample[] = [
  { id: "coin-metric", title: "Selected range", frame: "both", render: () => <MetricExample /> },
  { id: "coin-metric-compact", title: "Slim row under a chart", frame: "both", render: () => <CompactMetricExample /> },
];

export default examples;
