import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { CoinLoading } from "./CoinLoading.tsx";

const examples: KitExample[] = [
  { id: "coin-opening", title: "Opening coin", frame: "both", render: () => <CoinLoading /> },
];

export default examples;
