import type { KitExample } from "../../kit/catalog/example.ts";
import { SupplyBar } from "./SupplyBar.tsx";

const examples: KitExample[] = [
  { id: "supply-bar-clean", title: "Top 10 bar: clean (15%)", frame: "both", render: () => <SupplyBar bps={1_500} state="ok" /> },
  { id: "supply-bar-mixed", title: "Top 10 bar: mixed (31%)", frame: "both", render: () => <SupplyBar bps={3_100} state="watch" /> },
  { id: "supply-bar-risky", title: "Top 10 bar: risky (65%)", frame: "both", render: () => <SupplyBar bps={6_500} state="risk" /> },
  { id: "supply-bar-sliver", title: "Top 10 bar: a share under 1% still shows", frame: "both", render: () => <SupplyBar bps={30} state="ok" /> },
  { id: "supply-bar-wider", title: "Top 10 bar with Top 25 past it (15%, 28%)", frame: "both", render: () => <SupplyBar bps={1_500} wider={2_800} state="ok" /> },
];
export default examples;
