import type { KitExample } from "../../kit/catalog/example.ts";
import { ProfileRecord } from "./ProfileBoard.tsx";
import { RecordChart } from "./RecordChart.tsx";

const START = Date.UTC(2026, 11, 15);
const card = (daily: readonly (string | null)[]) => <ProfileRecord amount="+$42.10" label="PnL" tone="up" aside={<RecordChart daily={daily} start={START} />} />;

const examples: KitExample[] = [
  { id: "record-chart-week", title: "A week that ends up", frame: "both", height: 220, render: () => card(["0", "-8.10", "-14.40", "3.20", "18.00", "12.50", "28.00", "42.10"]) },
  { id: "record-chart-loss", title: "A week that ends down", frame: "both", height: 220, render: () => card(["0", "4", "-6", "-18", "-12", "-40"]) },
  { id: "record-chart-gap", title: "A day without a value leaves a gap", frame: "both", height: 220, render: () => card(["0", "12", null, "20", "31", "42.10"]) },
  { id: "record-chart-flat", title: "No change", frame: "both", height: 220, render: () => card(["0", "0", "0", "0"]) },
];

export default examples;
