import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { RangeExample } from "./CoinReturnStrip.example.client.tsx";

const examples: KitExample[] = [
  { id: "coin-returns", title: "Every period", frame: "both", render: () => <RangeExample /> },
  { id: "coin-sparse", title: "Eight hours old, one missing price", frame: "both", render: () => <RangeExample young /> },
];

export default examples;
