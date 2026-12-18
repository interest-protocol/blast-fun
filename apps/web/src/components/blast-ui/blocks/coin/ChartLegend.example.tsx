import type { KitExample } from "../../kit/catalog/example.ts";
import type { DevEvents } from "./DevSignals.tsx";
import { LegendExample } from "./ChartLegend.example.client.tsx";

const events: DevEvents = [
  { timestamp_ms: 1797313383673, kind: "vest", digest: "A".repeat(43), schedule_id: "0x" + "1".repeat(64) },
  { timestamp_ms: 1797313000000, kind: "transfer", digest: "B".repeat(43), schedule_id: null },
];
const hidden = { text: "141 trades under $10 hidden", count: 141 };

const examples: KitExample[] = [
  { id: "coin-chart-legend", title: "Chart legend: dev vested and hidden small trades", frame: "both", render: () => <LegendExample signals={events} hidden={hidden} /> },
  { id: "coin-chart-legend-dev", title: "Chart legend: dev only", frame: "both", render: () => <LegendExample signals={events.slice(0, 1)} hidden={null} /> },
  { id: "coin-chart-legend-hidden", title: "Chart legend: hidden small trades only", frame: "both", render: () => <LegendExample signals={[]} hidden={hidden} /> },
];
export default examples;
