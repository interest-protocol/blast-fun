import type { KitExample } from "../../kit/catalog/example.ts";
import type { ReactNode } from "react";
import type { DevEvents } from "./DevSignals.tsx";
import { ChartLegend } from "./ChartLegend.tsx";
import styles from "./ChartLegend.module.css";

const events: DevEvents = [
  { timestamp_ms: 1797313383673, kind: "vest", digest: "A".repeat(43), schedule_id: "0x" + "1".repeat(64) },
  { timestamp_ms: 1797313000000, kind: "transfer", digest: "B".repeat(43), schedule_id: null },
];
const hidden = { text: "141 trades under $10 hidden", count: 141 };
const noop = () => {};

/** The legend lies over a plot; here a 160 px stand-in, so its foot and the price axis' gap show. */
function Plot({ children }: Readonly<{ children: ReactNode }>) {
  return <div className={styles.examplePlot}>{children}</div>;
}

const examples: KitExample[] = [
  { id: "coin-chart-legend", title: "Chart legend: dev vested and hidden small trades", frame: "both", render: () => <Plot><ChartLegend signals={events} hidden={hidden} onShowAll={noop} foot={152} axis={64} /></Plot> },
  { id: "coin-chart-legend-dev", title: "Chart legend: dev only", frame: "both", render: () => <Plot><ChartLegend signals={events.slice(0, 1)} hidden={null} onShowAll={noop} foot={152} axis={64} /></Plot> },
  { id: "coin-chart-legend-hidden", title: "Chart legend: hidden small trades only", frame: "both", render: () => <Plot><ChartLegend signals={[]} hidden={hidden} onShowAll={noop} foot={152} axis={64} /></Plot> },
];
export default examples;
