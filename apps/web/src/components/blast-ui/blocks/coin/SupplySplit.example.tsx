import type { KitExample } from "../../kit/catalog/example.ts";
import { SupplyKey, SupplySplit } from "./SupplySplit.tsx";

const examples: KitExample[] = [
  { id: "supply-split-groups", title: "Supply: five groups, services, other top holders and the rest", frame: "both", render: () => <SupplySplit parts={[
    { percent: 4.3, tone: "1" }, { percent: 2.9, tone: "2" }, { percent: 1.7, tone: "3" }, { percent: 1.1, tone: "4" }, { percent: 2.6, tone: "rest" },
    { percent: 6, tone: "service" }, { percent: 31, tone: "other" }, { percent: 50.4, tone: "none" },
  ]} /> },
  { id: "supply-split-sliver", title: "Supply: a group too small to measure still shows", frame: "both", render: () => <SupplySplit parts={[{ percent: .01, tone: "1" }, { percent: 99.99, tone: "none" }]} /> },
  { id: "supply-key", title: "Supply key: all groups together, and services", frame: "both", render: () => <><SupplyKey tones={["1", "2", "3", "4"]} /><SupplyKey tones={["service"]} /></> },
];
export default examples;
