import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { ChecksLoading, CoinLoading, CoinScreenBoundary, TradeLoading } from "./CoinLoading.tsx";

const examples: KitExample[] = [
  { id: "coin-opening", title: "Opening coin", frame: "both", render: () => <CoinScreenBoundary fallback={null}><CoinLoading /></CoinScreenBoundary> },
  { id: "coin-trade-opening", title: "Opening the trade ticket", frame: "both", render: () => <TradeLoading /> },
  { id: "coin-checks-opening", title: "Checks on their way", frame: "both", render: () => <ChecksLoading /> },
];

export default examples;
