import type { KitExample } from "../../kit/catalog/example.ts";
import { DevSignals, type DevEvents } from "./DevSignals.tsx";

const events: DevEvents = [
  { timestamp_ms: 1797313383673, kind: "vest", digest: "A".repeat(43), schedule_id: "0x" + "1".repeat(64) },
  { timestamp_ms: 1797313000000, kind: "transfer", digest: "B".repeat(43), schedule_id: null },
];
const examples: KitExample[] = [
  { id: "coin-dev-vested", title: "Dev vested", frame: "both", render: () => <DevSignals events={events} /> },
  { id: "coin-dev-vested-single", title: "Dev vested once (opens the schedule)", frame: "both", render: () => <DevSignals events={events.slice(0, 1)} /> },
  { id: "coin-dev-transferred", title: "Dev transferred", frame: "both", render: () => <DevSignals events={events.slice(1)} /> },
];
export default examples;
