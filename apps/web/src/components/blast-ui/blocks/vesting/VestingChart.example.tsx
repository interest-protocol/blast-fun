import { ChartSlot, VestingChart } from "./VestingChart.tsx";
import { row } from "./example-data.ts";
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "vesting-vesting-chart", title: "Unlock curve", frame: "both", render: () => <VestingChart schedule={row} /> },
  {
    id: "vesting-weekly-releases",
    title: "Weekly releases",
    frame: "both",
    render: () => <ChartSlot
      schedule={{ ...row, terms: { kind: "linear", start_ms: "1795996800000", period_ms: "604800000", cliff_ms: "0", periods: "9" } }}
      now={1797292800000n}
    />,
  },
  {
    id: "vesting-daily-cliff",
    title: "Daily releases after a 30-day cliff",
    frame: "both",
    render: () => <ChartSlot
      schedule={{ ...row, released: "0", total: "50000000000000", terms: { kind: "linear", start_ms: "1795455000074", period_ms: "86400000", cliff_ms: "2592000000", periods: "180" } }}
      now={1797292800000n}
    />,
  },
];
export default examples;
