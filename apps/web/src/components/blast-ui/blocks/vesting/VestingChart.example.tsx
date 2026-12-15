import { VestingChart } from "./VestingChart.tsx";
import { row } from "./example-data.ts";
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "vesting-vesting-chart", title: "Unlock curve", frame: "both", render: () => <VestingChart schedule={row} /> },
];
export default examples;
