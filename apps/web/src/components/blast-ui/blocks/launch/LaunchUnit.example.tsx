import type { KitExample } from "../../kit/catalog/example.ts";
import { LaunchUnit } from "./LaunchUnit.tsx";

const examples: KitExample[] = [
  { id: "launch-unit-sui", title: "SUI drop", frame: "both", render: () => <LaunchUnit symbol="SUI" /> },
  { id: "launch-unit-usdc", title: "Quote icon", frame: "both", render: () => <LaunchUnit symbol="USDC" /> },
  { id: "launch-unit-symbol", title: "Quote with symbol", frame: "both", render: () => <LaunchUnit symbol="USDC" showSymbol /> },
  { id: "launch-unit-test", title: "Test SUI", frame: "both", render: () => <LaunchUnit symbol="TSUI" /> },
];

export default examples;
