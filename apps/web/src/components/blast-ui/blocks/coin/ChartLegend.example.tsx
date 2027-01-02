import type { KitExample } from "../../kit/catalog/example.ts";
import type { LegendNote } from "./ChartLegend.tsx";
import type { DevEvents } from "./DevSignals.tsx";
import { LegendExample } from "./ChartLegend.example.client.tsx";

const events: DevEvents = [
  { timestamp_ms: 1797313383673, kind: "vest", digest: "A".repeat(43), schedule_id: "0x" + "1".repeat(64) },
  { timestamp_ms: 1797313000000, kind: "transfer", digest: "B".repeat(43), schedule_id: null },
];
const hidden: LegendNote = { text: "Markers under $100 hidden", short: null, under: 100 };
const since: LegendNote = { text: "Markers for trades of $100 or more since Dec 3", short: "Since Dec 3", under: 100 };
const every: LegendNote = { text: "Markers since 09:12", short: "Since 09:12", under: null };

const examples: KitExample[] = [
  { id: "coin-chart-legend", title: "Chart legend: dev vested and hidden small trades", frame: "both", render: () => <LegendExample signals={events} note={hidden} /> },
  { id: "coin-chart-legend-dev", title: "Chart legend: dev only", frame: "both", render: () => <LegendExample signals={events.slice(0, 1)} note={null} /> },
  { id: "coin-chart-legend-hidden", title: "Chart legend: hidden small trades only", frame: "both", render: () => <LegendExample signals={[]} note={hidden} /> },
  { id: "coin-chart-legend-since", title: "Chart legend: dev, and big trades from a day on", frame: "both", render: () => <LegendExample signals={events} note={since} /> },
  { id: "coin-chart-legend-all", title: "Chart legend: every size, from a time on", frame: "both", render: () => <LegendExample signals={[]} note={every} /> },
];
export default examples;
