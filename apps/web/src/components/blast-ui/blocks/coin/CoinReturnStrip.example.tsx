import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { RangeExample } from "./CoinReturnStrip.example.client.tsx";

const examples: KitExample[] = [
  { id: "coin-returns", title: "Weekly and launch returns", frame: "both", render: () => <RangeExample /> },
  { id: "coin-sparse", title: "Missing history", frame: "both", render: () => <RangeExample sparse /> },
];

export default examples;
