import { DetailChart } from "#web/components/vesting/DetailChart.tsx";
import { VestingChart } from "./VestingChart.tsx";
import { row } from "./example-data.ts";
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "vesting-vesting-chart", title: "Unlock curve", frame: "both", render: () => <VestingChart schedule={row} /> },
  {
    id: "vesting-weekly-releases",
    title: "Weekly releases",
    frame: "both",
    render: () => <DetailChart
      schedule={{ ...row, terms: { kind: "linear", start_ms: "1795996800000", period_ms: "604800000", cliff_ms: "0", periods: "9" } }}
      now={1797292800000n}
    />,
  },
];
export default examples;
