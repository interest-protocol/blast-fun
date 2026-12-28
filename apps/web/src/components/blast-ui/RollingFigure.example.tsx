import type { KitExample } from "./kit/catalog/example.ts";
import { RollingTotalUpdate, RollingUpdate } from "./RollingFigure.example.client.tsx";

const examples: KitExample[] = [
  { id: "rolling-cap", title: "Market cap, across a unit", frame: "both", height: 80, render: () => <RollingUpdate figures={[["$998.4K", 998_400], ["$1.01M", 1_010_000], ["$1.24M", 1_240_000]]} /> },
  { id: "rolling-price", title: "Tiny price", frame: "both", height: 80, render: () => <RollingUpdate figures={[["$0.0₅265", 0.00000265], ["$0.0₅271", 0.00000271], ["$0.0₅259", 0.00000259]]} /> },
  { id: "rolling-total", title: "Wallet total", frame: "both", height: 80, render: () => <RollingTotalUpdate totals={["$1,248.30", "$1,251.92", "$1,239.05"]} /> },
];
export default examples;
