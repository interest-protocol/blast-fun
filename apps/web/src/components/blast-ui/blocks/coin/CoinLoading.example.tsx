import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { CoinLoading, CoinScreenBoundary } from "./CoinLoading.tsx";

const examples: KitExample[] = [
  { id: "coin-opening", title: "Opening coin", frame: "both", render: () => <CoinScreenBoundary fallback={null}><CoinLoading /></CoinScreenBoundary> },
];

export default examples;
